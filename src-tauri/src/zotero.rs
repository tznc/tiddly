//! Zotero on this computer: the local API (Zotero 7+, `localhost:23119/api/`) and the
//! Better BibTeX endpoints on the same port (`/better-bibtex/json-rpc`, `/better-bibtex/cayw`).
//!
//! Everything is optional: tiddly-cite works from library files when Zotero is closed.
//! `TIDDLY_ZOTERO_URL` overrides the base URL (tests point it at a fake server).

use std::{
    io::{ErrorKind, Read, Write},
    net::{TcpStream, ToSocketAddrs},
    time::Duration,
};

use serde::Serialize;
use serde_json::{json, Value};

use crate::AppResult;

const DEFAULT_URL: &str = "http://127.0.0.1:23119";
const URL_ENV: &str = "TIDDLY_ZOTERO_URL";
const TIMEOUT: Duration = Duration::from_secs(10);
/// Connecting, and the status probes, answer at once when Zotero is well.
const SHORT_TIMEOUT: Duration = Duration::from_secs(2);
/// CAYW waits while the person picks references in Zotero's own dialog.
const PICK_TIMEOUT: Duration = Duration::from_secs(300);

pub(crate) fn base_url() -> String {
    std::env::var(URL_ENV).unwrap_or_else(|_| DEFAULT_URL.to_string())
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ZoteroStatus {
    /// Zotero answers on its local API ("Allow other applications…" is on).
    pub local_api: bool,
    /// Better BibTeX answers (search and the Zotero picker work).
    pub better_bibtex: bool,
    pub error: Option<String>,
}

/// One HTTP exchange with Zotero: returns the status code and the body.
fn request(
    base: &str,
    method: &str,
    path: &str,
    body: Option<&str>,
    timeout: Duration,
) -> AppResult<(u16, String)> {
    let authority = base
        .strip_prefix("http://")
        .ok_or_else(|| format!("Zotero URL must start with http://: {base}"))?
        .trim_end_matches('/');
    let body = body.unwrap_or_default();
    let request = format!(
        "{method} {path} HTTP/1.1\r\nHost: {authority}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let mut stream = authority
        .to_socket_addrs()
        .ok()
        .and_then(|mut addresses| {
            addresses.find_map(|address| TcpStream::connect_timeout(&address, SHORT_TIMEOUT).ok())
        })
        .ok_or_else(|| format!("Zotero is not running (nothing at {base})"))?;
    stream
        .set_read_timeout(Some(timeout))
        .map_err(|error| error.to_string())?;
    stream
        .write_all(request.as_bytes())
        .map_err(|error| error.to_string())?;
    let mut raw = Vec::new();
    stream
        .read_to_end(&mut raw)
        .map_err(|error| match error.kind() {
            ErrorKind::WouldBlock | ErrorKind::TimedOut => {
                format!("Zotero did not answer (at {base})")
            }
            _ => error.to_string(),
        })?;

    let split = raw
        .windows(4)
        .position(|window| window == b"\r\n\r\n")
        .ok_or("Zotero sent an invalid HTTP response")?;
    let head = String::from_utf8_lossy(&raw[..split]).to_ascii_lowercase();
    let code = head
        .split_whitespace()
        .nth(1)
        .and_then(|code| code.parse().ok())
        .ok_or("Zotero sent no status code")?;
    let mut payload = raw[split + 4..].to_vec();
    if head.contains("transfer-encoding: chunked") {
        payload = crate::anki::dechunk(&payload)?;
    }
    Ok((code, String::from_utf8_lossy(&payload).into_owned()))
}

pub(crate) fn status(base: &str) -> ZoteroStatus {
    let local = request(
        base,
        "GET",
        "/api/users/0/items?limit=1",
        None,
        SHORT_TIMEOUT,
    );
    if let Err(error) = local {
        return ZoteroStatus {
            local_api: false,
            better_bibtex: false,
            error: Some(error),
        };
    }
    let local_api = matches!(local, Ok((200, _)));
    let probe = request(
        base,
        "GET",
        "/better-bibtex/cayw?probe=true",
        None,
        SHORT_TIMEOUT,
    );
    let better_bibtex = matches!(&probe, Ok((200, body)) if body.trim() == "ready");
    let error = match (local_api, better_bibtex) {
        (true, true) => None,
        (true, false) if probe.is_err() => Some(
            "Better BibTeX did not answer, so search and the Zotero picker are off".into(),
        ),
        (false, _) => Some(
            "Zotero's local API is off: turn on \"Allow other applications on this computer to communicate with Zotero\" in Zotero's Advanced settings".into(),
        ),
        (true, false) => Some("Better BibTeX is not installed in Zotero, so search and the Zotero picker are off".into()),
    };
    ZoteroStatus {
        local_api,
        better_bibtex,
        error,
    }
}

/// Searches the Zotero library through Better BibTeX. Returns CSL-JSON items whose `id` is
/// the citation key, the same shape as `cite_library`.
/// Calls one Better BibTeX JSON-RPC method. The outer error means Zotero or Better BibTeX could
/// not be reached; the inner one is the method's own error message.
fn rpc(base: &str, method: &str, params: Value) -> AppResult<Result<Value, String>> {
    let body = json!({ "jsonrpc": "2.0", "id": 1, "method": method, "params": params }).to_string();
    let (code, reply) = request(
        base,
        "POST",
        "/better-bibtex/json-rpc",
        Some(&body),
        TIMEOUT,
    )?;
    if code != 200 {
        return Err(format!(
            "Better BibTeX is not available in Zotero (HTTP {code})"
        ));
    }
    let reply: Value = serde_json::from_str(&reply)
        .map_err(|error| format!("Better BibTeX reply is not JSON: {error}"))?;
    if let Some(error) = reply.get("error").filter(|error| !error.is_null()) {
        let message = error
            .get("message")
            .and_then(Value::as_str)
            .unwrap_or("unknown error");
        return Ok(Err(format!("Better BibTeX {method} failed: {message}")));
    }
    Ok(Ok(reply.get("result").cloned().unwrap_or(Value::Null)))
}

pub(crate) fn search(base: &str, query: &str) -> AppResult<Vec<Value>> {
    let result = rpc(base, "item.search", json!([query]))??;
    let items = result.as_array().cloned().unwrap_or_default();
    Ok(items
        .into_iter()
        .filter_map(|mut item| {
            let key = ["citekey", "citation-key", "citationKey"]
                .iter()
                .find_map(|field| item.get(*field).and_then(Value::as_str))?
                .to_owned();
            let zotero_key = item["id"]
                .as_str()
                .and_then(|uri| uri.rsplit('/').next())
                .map(str::to_owned);
            item["id"] = Value::String(key);
            if let Some(zotero_key) = zotero_key {
                item["zoteroKey"] = Value::String(zotero_key);
            }
            Some(item)
        })
        .collect())
}

/// Opens Zotero's "cite as you write" picker and returns Pandoc citation text, e.g. `[@a; @b]`.
/// Returns an empty string when the person cancels.
pub(crate) fn pick(base: &str) -> AppResult<String> {
    let (code, text) = request(
        base,
        "GET",
        "/better-bibtex/cayw?format=pandoc&brackets=1",
        None,
        PICK_TIMEOUT,
    )?;
    if code != 200 {
        return Err(format!(
            "The Zotero picker needs Better BibTeX (HTTP {code})"
        ));
    }
    Ok(text.trim().to_owned())
}

/// CSL-JSON items for citation keys, from Better BibTeX's "Better CSL JSON" export.
/// Keys that Better BibTeX cannot find are left out. The second list holds the keys whose export
/// failed for any other reason, so nothing is known about them.
pub(crate) fn export(base: &str, keys: &[String]) -> AppResult<(Vec<Value>, Vec<String>)> {
    let export_some = |keys: &[String]| -> AppResult<Result<Vec<Value>, String>> {
        Ok(
            match rpc(base, "item.export", json!([keys, "Better CSL JSON"]))? {
                Ok(text) => crate::cite::parse_library(
                    text.as_str().unwrap_or("[]"),
                    crate::cite::BibFormat::CslJson,
                ),
                Err(message) => Err(message),
            },
        )
    };
    let (mut items, mut failed) = (Vec::new(), Vec::new());
    if keys.is_empty() {
        return Ok((items, failed));
    }
    let mut replies = vec![(keys, export_some(keys)?)];
    // One unknown key fails the whole export, so fall back to one key at a time.
    if keys.len() > 1 && replies[0].1.is_err() {
        replies.clear();
        for key in keys.chunks(1) {
            replies.push((key, export_some(key)?));
        }
    }
    for (asked, reply) in replies {
        match reply {
            Ok(found) => items.extend(found),
            Err(message) if !message.contains("not found") => failed.extend_from_slice(asked),
            Err(_) => {}
        }
    }
    Ok((items, failed))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{net::TcpListener, sync::mpsc, thread};

    /// Serves one canned `(status, body)` per request, in order, and reports each request
    /// as `METHOD /path` plus its body.
    fn fake_zotero(
        replies: Vec<(u16, &'static str)>,
    ) -> (String, mpsc::Receiver<(String, String)>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let (sender, receiver) = mpsc::channel();
        thread::spawn(move || {
            for (code, reply) in replies {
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
                            .map(|value| value.parse().unwrap())
                            .unwrap_or(0);
                        if body.len() >= length {
                            let line = head
                                .lines()
                                .next()
                                .unwrap()
                                .rsplit_once(' ')
                                .unwrap()
                                .0
                                .to_string();
                            let _ = sender.send((line, body.to_string()));
                            break;
                        }
                    }
                }
                let response = format!(
                    "HTTP/1.1 {code} X\r\nContent-Length: {}\r\n\r\n{reply}",
                    reply.len()
                );
                stream.write_all(response.as_bytes()).unwrap();
            }
        });
        (base, receiver)
    }

    fn closed_port() -> String {
        let port = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        format!("http://127.0.0.1:{port}")
    }

    #[test]
    fn status_probes_the_local_api_and_better_bibtex() {
        let (base, requests) = fake_zotero(vec![(200, "[]"), (200, "ready")]);
        assert_eq!(
            status(&base),
            ZoteroStatus {
                local_api: true,
                better_bibtex: true,
                error: None
            }
        );
        assert_eq!(requests.recv().unwrap().0, "GET /api/users/0/items?limit=1");
        assert_eq!(
            requests.recv().unwrap().0,
            "GET /better-bibtex/cayw?probe=true"
        );
    }

    #[test]
    fn status_explains_a_disabled_local_api() {
        let (base, _) = fake_zotero(vec![
            (403, "Request not allowed"),
            (404, "No endpoint found"),
        ]);
        let status = status(&base);
        assert!(!status.local_api && !status.better_bibtex);
        assert!(status.error.unwrap().contains("Allow other applications"));
    }

    #[test]
    fn status_says_when_zotero_is_closed() {
        let status = status(&closed_port());
        assert!(!status.local_api && !status.better_bibtex);
        assert!(status.error.unwrap().contains("Zotero is not running"));
    }

    #[test]
    fn status_gives_up_quickly_on_a_hung_zotero() {
        // Connections are accepted by the system, and nothing ever answers.
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let start = std::time::Instant::now();
        let status = status(&base);
        assert!(start.elapsed() < Duration::from_secs(5), "{status:?}");
        assert!(status.error.unwrap().contains("did not answer"));
    }

    #[test]
    fn status_does_not_call_a_slow_better_bibtex_missing() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        thread::spawn(move || {
            let (mut local, _) = listener.accept().unwrap();
            assert!(local.read(&mut [0; 4096]).unwrap() > 0);
            local
                .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n[]")
                .unwrap();
            drop(local);
            // The probe is accepted, and nothing answers it before the client gives up.
            let (mut probe, _) = listener.accept().unwrap();
            let _ = probe.read_to_end(&mut Vec::new());
        });
        let status = status(&base);
        assert!(status.local_api && !status.better_bibtex);
        let error = status.error.unwrap();
        assert!(error.contains("Better BibTeX did not answer"), "{error}");
    }

    #[test]
    fn search_calls_better_bibtex_and_keys_items_by_citekey() {
        let reply = r#"{"jsonrpc":"2.0","id":1,"result":[
            {"id":"http://zotero.org/users/local/x/items/ABCD1234","citekey":"smith2024","type":"article-journal","title":"Spaced"},
            {"id":"http://zotero.org/users/local/x/items/EFGH5678","citation-key":"lee2020","type":"book","title":"Writing"},
            {"id":"http://zotero.org/users/local/x/items/NOKEY","type":"book","title":"No key"}]}"#;
        let (base, requests) = fake_zotero(vec![(200, reply)]);
        let items = search(&base, "spaced").unwrap();
        let (line, body) = requests.recv().unwrap();
        assert_eq!(line, "POST /better-bibtex/json-rpc");
        let body: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(body["method"], "item.search");
        assert_eq!(body["params"], json!(["spaced"]));
        assert_eq!(
            items.len(),
            2,
            "items without a citation key cannot be cited"
        );
        assert_eq!(items[0]["id"], "smith2024");
        assert_eq!(items[0]["zoteroKey"], "ABCD1234");
        assert_eq!(items[1]["id"], "lee2020");
    }

    #[test]
    fn search_reports_rpc_errors() {
        let (base, _) = fake_zotero(vec![(
            200,
            r#"{"jsonrpc":"2.0","id":1,"error":{"code":-32601,"message":"no such method"}}"#,
        )]);
        assert_eq!(
            search(&base, "x").unwrap_err(),
            "Better BibTeX item.search failed: no such method"
        );
    }

    #[test]
    fn pick_returns_pandoc_citations() {
        let (base, requests) = fake_zotero(vec![(200, "[@smith2024; @lee2020, p. 12]")]);
        assert_eq!(pick(&base).unwrap(), "[@smith2024; @lee2020, p. 12]");
        assert_eq!(
            requests.recv().unwrap().0,
            "GET /better-bibtex/cayw?format=pandoc&brackets=1"
        );
    }

    #[test]
    fn pick_needs_better_bibtex() {
        let (base, _) = fake_zotero(vec![(404, "No endpoint found")]);
        assert!(pick(&base).unwrap_err().contains("Better BibTeX"));
        assert!(pick(&closed_port())
            .unwrap_err()
            .contains("Zotero is not running"));
    }

    fn rpc_result(text: &str) -> String {
        json!({ "jsonrpc": "2.0", "id": 1, "result": text }).to_string()
    }

    #[test]
    fn export_returns_csl_items_keyed_by_citekey() {
        let reply = rpc_result(r#"[{"id":"smith2024","type":"article-journal","title":"Spaced"}]"#);
        let (base, requests) = fake_zotero(vec![(200, Box::leak(reply.into_boxed_str()))]);
        let (items, _) = export(&base, &["smith2024".to_string()]).unwrap();
        assert_eq!(items[0]["id"], "smith2024");
        assert_eq!(items[0]["title"], "Spaced");
        let (line, body) = requests.recv().unwrap();
        assert_eq!(line, "POST /better-bibtex/json-rpc");
        let body: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(body["method"], "item.export");
        assert_eq!(body["params"], json!([["smith2024"], "Better CSL JSON"]));
    }

    #[test]
    fn export_skips_keys_better_bibtex_cannot_find() {
        let error =
            r#"{"jsonrpc":"2.0","id":1,"error":{"code":-32603,"message":"nope not found"}}"#;
        let found = Box::leak(rpc_result(r#"[{"id":"lee2020","type":"book"}]"#).into_boxed_str());
        let (base, _) = fake_zotero(vec![(200, error), (200, found), (200, error)]);
        let (items, _) = export(&base, &["lee2020".to_string(), "nope".to_string()]).unwrap();
        let ids: Vec<&str> = items
            .iter()
            .filter_map(|item| item["id"].as_str())
            .collect();
        assert_eq!(ids, vec!["lee2020"]);
    }

    #[test]
    fn only_a_key_better_bibtex_did_not_find_is_not_asked_again() {
        let error = |message: &str| -> &'static str {
            let reply = json!({ "jsonrpc": "2.0", "id": 1, "error": { "message": message } });
            Box::leak(reply.to_string().into_boxed_str())
        };
        let found = Box::leak(rpc_result(r#"[{"id":"busy","type":"book"}]"#).into_boxed_str());
        let (base, requests) = fake_zotero(vec![
            (200, error("friend not found")),
            (200, error("friend not found")),
            (200, error("database is locked")),
            (200, found),
        ]);
        let cache = std::sync::Mutex::default();
        let paths = [crate::cite_sources::ZOTERO_SOURCE.to_string()];
        let ask = |keys: &[&str]| {
            let keys: Vec<String> = keys.iter().map(|key| key.to_string()).collect();
            crate::cite_sources::references(&cache, &paths, &keys, &[], |missing| {
                export(&base, missing)
            })
            .unwrap()
        };
        assert!(ask(&["friend", "busy"]).items.is_empty());
        assert_eq!(ask(&["friend", "busy"]).items.len(), 1);
        let last: Value = serde_json::from_str(&requests.try_iter().last().unwrap().1).unwrap();
        assert_eq!(last["params"][0], json!(["busy"]));
    }

    #[test]
    fn export_of_no_keys_asks_nothing() {
        assert_eq!(export(&closed_port(), &[]).unwrap(), (vec![], vec![]));
    }

    #[test]
    fn export_says_when_zotero_is_closed() {
        assert!(export(&closed_port(), &["a".to_string()])
            .unwrap_err()
            .contains("Zotero is not running"));
    }
}
