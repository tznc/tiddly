//! AnkiConnect v1 client: review cards that stay in the user's Anki collection.
//!
//! AnkiConnect serves JSON-RPC 2.0 at `http://127.0.0.1:8765/api/v1` while Anki runs.
//! `TIDDLY_ANKICONNECT_URL` overrides the base URL (tests point it at a fake server).
//! The server is local and plain HTTP, so a small `std::net` client is enough.
//!
//! `scheduling.getQueue` only covers Anki's current deck, so a deck's due cards come from
//! `decks.getCounts` (which applies the deck's daily limits) plus `cards.search`.

use std::{
    io::{Read, Write},
    net::TcpStream,
    time::Duration,
};

use serde::Serialize;
use serde_json::{json, Value};

use crate::AppResult;

const DEFAULT_URL: &str = "http://127.0.0.1:8765";
const URL_ENV: &str = "TIDDLY_ANKICONNECT_URL";
const TIMEOUT: Duration = Duration::from_secs(10);

pub(crate) fn base_url() -> String {
    std::env::var(URL_ENV).unwrap_or_else(|_| DEFAULT_URL.to_string())
}

/// Calls one AnkiConnect v1 method and returns its `result`.
pub(crate) fn call(base: &str, method: &str, params: Value) -> AppResult<Value> {
    let authority = base
        .strip_prefix("http://")
        .ok_or_else(|| format!("AnkiConnect URL must start with http://: {base}"))?
        .trim_end_matches('/');
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params }).to_string();
    let request = format!(
        "POST /api/v1 HTTP/1.1\r\nHost: {authority}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let mut stream = TcpStream::connect(authority)
        .map_err(|_| format!("Anki is not running (no AnkiConnect at {base})"))?;
    stream
        .set_read_timeout(Some(TIMEOUT))
        .map_err(|error| error.to_string())?;
    stream
        .write_all(request.as_bytes())
        .map_err(|error| error.to_string())?;
    let mut raw = Vec::new();
    stream
        .read_to_end(&mut raw)
        .map_err(|error| error.to_string())?;

    let split = raw
        .windows(4)
        .position(|window| window == b"\r\n\r\n")
        .ok_or("AnkiConnect sent an invalid HTTP response")?;
    let head = String::from_utf8_lossy(&raw[..split]).to_ascii_lowercase();
    let mut payload = raw[split + 4..].to_vec();
    if head.contains("transfer-encoding: chunked") {
        payload = dechunk(&payload)?;
    }
    let reply: Value = serde_json::from_slice(&payload)
        .map_err(|error| format!("AnkiConnect reply is not JSON: {error}"))?;
    if let Some(error) = reply.get("error").filter(|error| !error.is_null()) {
        let message = error
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("unknown error");
        return Err(format!("AnkiConnect {method} failed: {message}"));
    }
    Ok(reply.get("result").cloned().unwrap_or(Value::Null))
}

pub(crate) fn dechunk(mut data: &[u8]) -> AppResult<Vec<u8>> {
    let mut out = Vec::new();
    loop {
        let line_end = data
            .windows(2)
            .position(|w| w == b"\r\n")
            .ok_or("bad chunked body")?;
        let size_text = String::from_utf8_lossy(&data[..line_end]);
        let size = usize::from_str_radix(size_text.split(';').next().unwrap_or("").trim(), 16)
            .map_err(|_| "bad chunk size")?;
        data = &data[line_end + 2..];
        if size == 0 {
            return Ok(out);
        }
        out.extend_from_slice(data.get(..size).ok_or("truncated chunk")?);
        data = data.get(size + 2..).unwrap_or_default();
    }
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AnkiStatus {
    pub connected: bool,
    pub profile: Option<String>,
    pub error: Option<String>,
}

pub(crate) fn status(base: &str) -> AnkiStatus {
    match call(base, "profiles.getActive", json!({})) {
        Ok(profile) => AnkiStatus {
            connected: true,
            profile: profile
                .get("name")
                .and_then(Value::as_str)
                .map(str::to_string),
            error: None,
        },
        Err(error) => AnkiStatus {
            connected: false,
            profile: None,
            error: Some(error),
        },
    }
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AnkiDeck {
    pub id: String,
    pub name: String,
    pub new: u64,
    pub learning: u64,
    pub review: u64,
}

/// Normal (not filtered) decks with their due counts; decks Anki hides are left out.
pub(crate) fn decks(base: &str) -> AppResult<Vec<AnkiDeck>> {
    let list = call(base, "decks.list", json!({}))?;
    let mut decks = Vec::new();
    for deck in list.as_array().into_iter().flatten() {
        if deck.get("kind").and_then(Value::as_str) == Some("filtered") {
            continue;
        }
        let name = deck
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        // Anki has no counts for a hidden deck (an empty Default deck), so skip it.
        let Ok(counts) = call(base, "decks.getCounts", json!({ "deck": { "name": name } })) else {
            continue;
        };
        let count = |key: &str| counts.get(key).and_then(Value::as_u64).unwrap_or(0);
        decks.push(AnkiDeck {
            id: id_string(deck.get("id")),
            name,
            new: count("new"),
            learning: count("learning"),
            review: count("review"),
        });
    }
    Ok(decks)
}

fn id_string(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(text)) => text.clone(),
        Some(other) => other.to_string(),
        None => String::new(),
    }
}

fn search(base: &str, query: &str) -> AppResult<Vec<String>> {
    let result = call(base, "cards.search", json!({ "query": query }))?;
    Ok(result
        .get("ids")
        .and_then(Value::as_array)
        .map(|ids| ids.iter().map(|id| id_string(Some(id))).collect())
        .unwrap_or_default())
}

/// Ids of the deck's due cards: learning and review cards due now, then new cards up to the
/// deck's new-card count for today.
pub(crate) fn due_card_ids(base: &str, deck: &str) -> AppResult<Vec<String>> {
    let quoted = format!("\"deck:{}\"", deck.replace('"', "\\\""));
    let counts = call(base, "decks.getCounts", json!({ "deck": { "name": deck } }))?;
    let new_limit = counts.get("new").and_then(Value::as_u64).unwrap_or(0) as usize;
    let mut ids = search(base, &format!("{quoted} is:due -is:suspended -is:buried"))?;
    ids.extend(
        search(base, &format!("{quoted} is:new -is:suspended -is:buried"))?
            .into_iter()
            .take(new_limit),
    );
    Ok(ids)
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AnkiAnswerOption {
    pub rating: String,
    pub label: String,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AnkiCard {
    pub id: String,
    pub question_html: String,
    pub answer_html: String,
    pub css: String,
    pub state_token: String,
    pub answers: Vec<AnkiAnswerOption>,
}

/// A card's rendered sides, with the scheduler's predictions and the state token to answer it.
pub(crate) fn card(base: &str, id: &str) -> AppResult<AnkiCard> {
    let rendered = call(base, "cards.render", json!({ "id": id }))?;
    let prediction = call(base, "scheduling.predict", json!({ "cardId": id }))?;
    let text = |value: &Value, key: &str| {
        value
            .get(key)
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string()
    };
    Ok(AnkiCard {
        id: id.to_string(),
        question_html: text(&rendered, "questionHtml"),
        answer_html: text(&rendered, "answerHtml"),
        css: text(&rendered, "css"),
        state_token: text(&prediction, "stateToken"),
        answers: prediction
            .get("answers")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .map(|answer| AnkiAnswerOption {
                rating: text(answer, "rating"),
                label: text(answer, "label"),
            })
            .collect(),
    })
}

/// Records a review in Anki. `rating` is again, hard, good or easy.
pub(crate) fn answer(
    base: &str,
    id: &str,
    rating: &str,
    state_token: &str,
    elapsed_ms: u64,
) -> AppResult<()> {
    call(
        base,
        "scheduling.answer",
        json!({ "cardId": id, "rating": rating, "stateToken": state_token, "elapsedMs": elapsed_ms }),
    )
    .map(|_| ())
}

/// A media file from the collection as a `data:` URL, for card images.
pub(crate) fn media_data_url(base: &str, filename: &str) -> AppResult<String> {
    let media = call(base, "media.get", json!({ "filename": filename }))?;
    let data = media
        .get("data")
        .and_then(Value::as_str)
        .unwrap_or_default();
    Ok(format!("data:{};base64,{data}", mime_for(filename)))
}

fn mime_for(filename: &str) -> &'static str {
    match filename
        .rsplit('.')
        .next()
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("svg") => "image/svg+xml",
        Some("webp") => "image/webp",
        Some("mp3") => "audio/mpeg",
        Some("ogg") => "audio/ogg",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{net::TcpListener, sync::mpsc, thread};

    /// Serves one canned JSON-RPC result per request, in order, and reports each request body.
    fn fake_anki(results: Vec<Value>) -> (String, mpsc::Receiver<Value>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let (sender, receiver) = mpsc::channel();
        thread::spawn(move || {
            for result in results {
                let (mut stream, _) = listener.accept().unwrap();
                let mut raw = Vec::new();
                let mut buf = [0u8; 4096];
                loop {
                    let n = stream.read(&mut buf).unwrap();
                    raw.extend_from_slice(&buf[..n]);
                    let text = String::from_utf8_lossy(&raw).to_string();
                    if let Some((head, body)) = text.split_once("\r\n\r\n") {
                        let length: usize = head
                            .lines()
                            .find_map(|line| {
                                line.to_ascii_lowercase()
                                    .strip_prefix("content-length: ")
                                    .map(str::to_string)
                            })
                            .unwrap()
                            .parse()
                            .unwrap();
                        if body.len() >= length {
                            let _ = sender.send(serde_json::from_str(body).unwrap());
                            break;
                        }
                    }
                }
                let reply = if result.get("error").is_some() {
                    result
                } else {
                    json!({ "jsonrpc": "2.0", "id": 1, "result": result })
                };
                let body = reply.to_string();
                let chunked = format!("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n{:x}\r\n{body}\r\n0\r\n\r\n", body.len());
                stream.write_all(chunked.as_bytes()).unwrap();
            }
        });
        (base, receiver)
    }

    #[test]
    fn status_reports_the_active_profile() {
        let (base, requests) = fake_anki(vec![json!({ "name": "User 1" })]);
        assert_eq!(
            status(&base),
            AnkiStatus {
                connected: true,
                profile: Some("User 1".into()),
                error: None
            }
        );
        assert_eq!(requests.recv().unwrap()["method"], "profiles.getActive");
    }

    #[test]
    fn status_is_disconnected_when_anki_is_closed() {
        let port = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let status = status(&format!("http://127.0.0.1:{port}"));
        assert!(!status.connected);
        assert!(status.error.unwrap().contains("Anki is not running"));
    }

    #[test]
    fn rpc_errors_become_messages() {
        let (base, _) = fake_anki(vec![
            json!({ "jsonrpc": "2.0", "id": 1, "error": { "code": -32001, "message": "stale token" } }),
        ]);
        assert_eq!(
            answer(&base, "1", "good", "t", 0).unwrap_err(),
            "AnkiConnect scheduling.answer failed: stale token"
        );
    }

    #[test]
    fn decks_skip_filtered_decks_and_carry_counts() {
        let (base, _) = fake_anki(vec![
            json!([{ "id": "1", "name": "Spanish", "kind": "normal", "presetId": null }, { "id": "2", "name": "Cram", "kind": "filtered", "presetId": null }]),
            json!({ "deckId": "1", "new": 5, "learning": 1, "review": 2, "total": 30 }),
        ]);
        assert_eq!(
            decks(&base).unwrap(),
            vec![AnkiDeck {
                id: "1".into(),
                name: "Spanish".into(),
                new: 5,
                learning: 1,
                review: 2
            }]
        );
    }

    #[test]
    fn due_cards_are_due_cards_then_new_cards_up_to_the_limit() {
        let (base, requests) = fake_anki(vec![
            json!({ "deckId": "1", "new": 1, "learning": 0, "review": 1, "total": 9 }),
            json!({ "ids": ["10"], "nextCursor": null }),
            json!({ "ids": ["20", "21"], "nextCursor": null }),
        ]);
        assert_eq!(due_card_ids(&base, "Spanish").unwrap(), vec!["10", "20"]);
        requests.recv().unwrap();
        assert_eq!(
            requests.recv().unwrap()["params"]["query"],
            "\"deck:Spanish\" is:due -is:suspended -is:buried"
        );
    }

    #[test]
    fn card_combines_render_and_prediction() {
        let (base, _) = fake_anki(vec![
            json!({ "cardId": "10", "questionHtml": "perro", "answerHtml": "perro<hr id=answer>dog", "css": ".card{}" }),
            json!({ "cardId": "10", "source": "scheduler", "stateToken": "tok", "answers": [{ "rating": "again", "label": "1m", "interval": { "value": 60, "unit": "seconds" } }] }),
        ]);
        let card = card(&base, "10").unwrap();
        assert_eq!(card.answer_html, "perro<hr id=answer>dog");
        assert_eq!(card.state_token, "tok");
        assert_eq!(
            card.answers,
            vec![AnkiAnswerOption {
                rating: "again".into(),
                label: "1m".into()
            }]
        );
    }

    #[test]
    fn answer_sends_the_state_token() {
        let (base, requests) = fake_anki(vec![
            json!({ "cardId": "10", "reviewId": "99", "scheduling": {} }),
        ]);
        answer(&base, "10", "good", "tok", 1500).unwrap();
        assert_eq!(
            requests.recv().unwrap()["params"],
            json!({ "cardId": "10", "rating": "good", "stateToken": "tok", "elapsedMs": 1500 })
        );
    }

    #[test]
    fn media_is_a_data_url() {
        let (base, _) = fake_anki(vec![json!({ "filename": "a.png", "data": "AAAA" })]);
        assert_eq!(
            media_data_url(&base, "a.png").unwrap(),
            "data:image/png;base64,AAAA"
        );
    }

    /// Needs Anki seeded by e2e/anki/real-anki.sh; run with
    /// `TIDDLY_ANKICONNECT_URL=http://127.0.0.1:8765 cargo test --lib real_anki -- --ignored`.
    #[test]
    #[ignore]
    fn real_anki_round_trip() {
        let base = base_url();
        assert!(status(&base).connected);
        let deck = decks(&base)
            .unwrap()
            .into_iter()
            .find(|deck| deck.name == "tiddly-e2e::Basic")
            .unwrap();
        let ids = due_card_ids(&base, &deck.name).unwrap();
        assert_eq!(ids.len() as u64, deck.new + deck.learning + deck.review);
        let card = card(&base, &ids[0]).unwrap();
        assert!(!card.question_html.is_empty());
        assert_eq!(
            card.answers
                .iter()
                .map(|a| a.rating.as_str())
                .collect::<Vec<_>>(),
            ["again", "hard", "good", "easy"]
        );
        answer(&base, &card.id, "good", &card.state_token, 1000).unwrap();
        assert!(!due_card_ids(&base, &deck.name).unwrap().contains(&card.id) || deck.new > 0);
        assert!(media_data_url(&base, "tiddly-e2e.png")
            .unwrap()
            .starts_with("data:image/png;base64,"));
    }
}
