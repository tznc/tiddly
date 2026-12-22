//! Anki package (`.apkg`) import: each Anki note becomes a tiddler that holds its
//! flashcard in tiddly-srs syntax, tagged with its Anki deck.
//!
//! A package is a zip archive. It holds the collection as a SQLite database, named
//! `collection.anki21b` (zstd-compressed, Anki 2.1.50 and later), `collection.anki21` or
//! `collection.anki2`. A newer export also holds a stub `collection.anki2`, so the newest
//! name wins.

use std::{collections::HashMap, fs, io::Read, path::Path};

use rusqlite::{Connection, OptionalExtension};

use super::AppResult;
use crate::TwFields;

const COLLECTION_NAMES: [&str; 3] = [
    "collection.anki21b",
    "collection.anki21",
    "collection.anki2",
];
const FIELD_SEPARATOR: char = '\u{1f}';
/// Tag that every imported note gets, next to its deck tag.
pub(crate) const ANKI_TAG: &str = "Anki";
/// Field that holds the Anki note id, so a second import updates the same tiddlers.
pub(crate) const NOTE_ID_FIELD: &str = "anki-note-id";
const MAX_TITLE_CHARS: usize = 60;

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct AnkiNote {
    pub id: i64,
    pub deck: String,
    pub fields: Vec<String>,
    pub tags: Vec<String>,
}

/// Reads every note in the package at `path`.
pub(crate) fn read_notes(path: &Path) -> AppResult<Vec<AnkiNote>> {
    let file = fs::File::open(path).map_err(|error| error.to_string())?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|error| format!("Not an Anki package: {error}"))?;
    let name = COLLECTION_NAMES
        .iter()
        .find(|name| archive.by_name(name).is_ok())
        .ok_or_else(|| "Anki package has no collection".to_string())?;
    let mut bytes = Vec::new();
    archive
        .by_name(name)
        .and_then(|mut entry| entry.read_to_end(&mut bytes).map_err(Into::into))
        .map_err(|error| error.to_string())?;
    if name.ends_with("21b") {
        #[cfg(not(target_arch = "wasm32"))]
        let decoded = zstd::decode_all(bytes.as_slice());
        // zstd-sys is C; the web build decodes with pure-Rust ruzstd.
        #[cfg(target_arch = "wasm32")]
        let decoded = ruzstd::decoding::StreamingDecoder::new(bytes.as_slice())
            .map_err(|error| error.to_string())
            .and_then(|mut decoder| {
                let mut out = Vec::new();
                decoder
                    .read_to_end(&mut out)
                    .map(|_| out)
                    .map_err(|error| error.to_string())
            });
        bytes = decoded.map_err(|error| error.to_string())?;
    }

    let db_path = std::env::temp_dir().join(format!("tiddly-apkg-{}.sqlite", uuid::Uuid::new_v4()));
    fs::write(&db_path, bytes).map_err(|error| error.to_string())?;
    let notes = Connection::open(&db_path)
        .map_err(|error| error.to_string())
        .and_then(|conn| query_notes(&conn));
    let _ = fs::remove_file(&db_path);
    notes
}

fn query_notes(conn: &Connection) -> AppResult<Vec<AnkiNote>> {
    let decks = deck_names(conn)?;
    let mut statement = conn
        .prepare(
            "SELECT n.id, n.flds, n.tags, (SELECT c.did FROM cards c WHERE c.nid = n.id ORDER BY c.ord LIMIT 1) \
             FROM notes n ORDER BY n.id",
        )
        .map_err(|error| error.to_string())?;
    let notes = statement
        .query_map([], |row| {
            let flds: String = row.get(1)?;
            let tags: String = row.get(2)?;
            let did: Option<i64> = row.get(3)?;
            Ok(AnkiNote {
                id: row.get(0)?,
                deck: did
                    .and_then(|did| decks.get(&did).cloned())
                    .unwrap_or_else(|| "Default".to_string()),
                fields: flds.split(FIELD_SEPARATOR).map(str::to_string).collect(),
                tags: tags.split_whitespace().map(str::to_string).collect(),
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    Ok(notes)
}

/// Deck names by id, with `::` between levels. Schema 18 has a `decks` table (levels split by
/// 0x1f); older schemas keep a JSON map in `col.decks`.
fn deck_names(conn: &Connection) -> AppResult<HashMap<i64, String>> {
    let has_table: Option<String> = conn
        .query_row(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'decks'",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    if has_table.is_some() {
        let mut statement = conn
            .prepare("SELECT id, name FROM decks")
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map([], |row| {
                Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|error| error.to_string())?;
        return rows
            .map(|row| row.map(|(id, name)| (id, name.replace(FIELD_SEPARATOR, "::"))))
            .collect::<Result<_, _>>()
            .map_err(|error| error.to_string());
    }
    let json: String = conn
        .query_row("SELECT decks FROM col", [], |row| row.get(0))
        .map_err(|error| error.to_string())?;
    let map: HashMap<String, serde_json::Value> =
        serde_json::from_str(&json).map_err(|error| error.to_string())?;
    Ok(map
        .into_iter()
        .filter_map(|(id, deck)| Some((id.parse().ok()?, deck.get("name")?.as_str()?.to_string())))
        .collect())
}

/// Field HTML as lines of wikitext: block breaks become line breaks, entities are decoded and
/// inline HTML (bold, images) is kept, since wikitext renders it.
pub(crate) fn html_lines(html: &str) -> Vec<String> {
    let mut text = html.to_string();
    for (from, to) in [
        ("<br>", "\n"),
        ("<br/>", "\n"),
        ("<br />", "\n"),
        ("</div>", "\n"),
        ("</p>", "\n"),
    ] {
        text = text.replace(from, to);
    }
    for tag in ["<div>", "<p>"] {
        text = text.replace(tag, "");
    }
    for (from, to) in [
        ("&nbsp;", " "),
        ("&lt;", "<"),
        ("&gt;", ">"),
        ("&quot;", "\""),
        ("&amp;", "&"),
    ] {
        text = text.replace(from, to);
    }
    text.lines()
        .map(|line| line.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|line| !line.is_empty())
        .collect()
}

fn has_cloze(text: &str) -> bool {
    text.contains("{{c") && text.contains("::")
}

/// The tiddler text for a note, with the card's srs id (`a` + the note id in base 36) already
/// in its marker, so the card keeps one id across imports.
pub(crate) fn note_text(note: &AnkiNote) -> String {
    let marker = format!("<!--srs:{}-->", card_id(note.id));
    let first = note.fields.first().map(String::as_str).unwrap_or_default();
    if has_cloze(first) {
        let mut text = format!("{} {marker}", html_lines(first).join(" "));
        for extra in note
            .fields
            .iter()
            .skip(1)
            .flat_map(|field| html_lines(field))
        {
            text.push_str(&format!("\n\n{extra}"));
        }
        return text;
    }
    let question = html_lines(first).join(" ");
    let answer: Vec<String> = note
        .fields
        .iter()
        .skip(1)
        .flat_map(|field| html_lines(field))
        .collect();
    match answer.as_slice() {
        [] => question,
        [single] if !question.contains("::") && !single.contains("::") => {
            format!("{question} :: {single} {marker}")
        }
        _ => {
            let mut text = format!("; {question}");
            for line in &answer {
                text.push_str(&format!("\n: {line}"));
            }
            format!("{text} {marker}")
        }
    }
}

/// The srs id of a note's card: `a` + the note id in base 36.
pub(crate) fn card_id(note_id: i64) -> String {
    let mut value = note_id.unsigned_abs();
    let mut digits = Vec::new();
    loop {
        digits.push(std::char::from_digit((value % 36) as u32, 36).unwrap_or('0'));
        value /= 36;
        if value == 0 {
            break;
        }
    }
    digits.push('a');
    digits.iter().rev().collect()
}

/// A short title from the note's first field: its text without HTML or cloze syntax.
pub(crate) fn note_title(note: &AnkiNote) -> String {
    let line = html_lines(note.fields.first().map(String::as_str).unwrap_or_default()).join(" ");
    let mut plain = String::new();
    let mut in_tag = false;
    for ch in line.chars() {
        match ch {
            '<' => in_tag = true,
            '>' if in_tag => in_tag = false,
            _ if !in_tag => plain.push(ch),
            _ => {}
        }
    }
    let plain = strip_cloze(&plain);
    let plain = plain.replace(['[', ']', '{', '}', '|'], "");
    let plain = plain.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut title: String = plain.chars().take(MAX_TITLE_CHARS).collect();
    if plain.chars().count() > MAX_TITLE_CHARS {
        title = format!("{}…", title.trim_end());
    }
    if title.is_empty() {
        format!("Anki note {}", note.id)
    } else {
        title
    }
}

/// `{{c1::text::hint}}` → `text`.
fn strip_cloze(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(start) = rest.find("{{c") {
        out.push_str(&rest[..start]);
        let body = &rest[start + 3..];
        let Some(end) = body.find("}}") else {
            out.push_str(&rest[start..]);
            return out;
        };
        let inner = &body[..end];
        let content = inner
            .split_once("::")
            .map(|(_, value)| value)
            .unwrap_or(inner);
        out.push_str(content.split("::").next().unwrap_or_default());
        rest = &body[end + 2..];
    }
    out.push_str(rest);
    out
}

/// Tiddler fields for a note, without a title.
pub(crate) fn note_fields(note: &AnkiNote) -> TwFields {
    let mut tags = vec![
        ANKI_TAG.to_string(),
        format!("Anki/{}", note.deck.replace("::", "/")),
    ];
    tags.extend(note.tags.iter().cloned());
    let tags = tags
        .iter()
        .map(|tag| {
            if tag.contains(' ') {
                format!("[[{tag}]]")
            } else {
                tag.clone()
            }
        })
        .collect::<Vec<_>>()
        .join(" ");
    let mut fields = TwFields::new();
    fields.insert("text".to_string(), note_text(note));
    fields.insert("tags".to_string(), tags);
    fields.insert(NOTE_ID_FIELD.to_string(), note.id.to_string());
    fields
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::io::Write;

    /// Writes an `.apkg` with a legacy (`collection.anki2`) or schema 18 (`collection.anki21b`)
    /// collection. `notes` are (id, deck id, fields, tags); decks are 1 "Default" and
    /// 2 "Lang::Spanish".
    pub(crate) fn write_apkg(path: &Path, modern: bool, notes: &[(i64, i64, &[&str], &str)]) {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("c.sqlite");
        let conn = Connection::open(&db).unwrap();
        conn.execute_batch(
            "CREATE TABLE col (id integer primary key, decks text not null);
             CREATE TABLE notes (id integer primary key, mid integer, tags text, flds text);
             CREATE TABLE cards (id integer primary key, nid integer, did integer, ord integer);",
        )
        .unwrap();
        if modern {
            conn.execute_batch(
                "INSERT INTO col VALUES (1, '');
                 CREATE TABLE decks (id integer primary key, name text);
                 INSERT INTO decks VALUES (1, 'Default'), (2, 'Lang\u{1f}Spanish');",
            )
            .unwrap();
        } else {
            conn.execute(
                "INSERT INTO col VALUES (1, ?1)",
                [r#"{"1":{"name":"Default"},"2":{"name":"Lang::Spanish"}}"#],
            )
            .unwrap();
        }
        for (index, (id, did, fields, tags)) in notes.iter().enumerate() {
            conn.execute(
                "INSERT INTO notes VALUES (?1, 1, ?2, ?3)",
                rusqlite::params![id, tags, fields.join("\u{1f}")],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO cards VALUES (?1, ?2, ?3, 0)",
                rusqlite::params![index as i64 + 1, id, did],
            )
            .unwrap();
        }
        drop(conn);
        let mut bytes = fs::read(&db).unwrap();
        let mut zip = zip::ZipWriter::new(fs::File::create(path).unwrap());
        let options = zip::write::SimpleFileOptions::default();
        if modern {
            bytes = zstd::encode_all(bytes.as_slice(), 0).unwrap();
            zip.start_file("collection.anki2", options).unwrap();
            zip.write_all(b"stub").unwrap();
            zip.start_file("collection.anki21b", options).unwrap();
        } else {
            zip.start_file("collection.anki2", options).unwrap();
        }
        zip.write_all(&bytes).unwrap();
        zip.finish().unwrap();
    }

    fn note(fields: &[&str]) -> AnkiNote {
        AnkiNote {
            id: 1_700_000_000_000,
            deck: "Default".into(),
            fields: fields.iter().map(|f| f.to_string()).collect(),
            tags: vec![],
        }
    }

    #[test]
    fn reads_legacy_and_modern_packages() {
        let dir = tempfile::tempdir().unwrap();
        for modern in [false, true] {
            let path = dir.path().join(format!("deck-{modern}.apkg"));
            write_apkg(&path, modern, &[(10, 2, &["perro", "dog"], " verb noun ")]);
            let notes = read_notes(&path).unwrap();
            assert_eq!(
                notes,
                vec![AnkiNote {
                    id: 10,
                    deck: "Lang::Spanish".into(),
                    fields: vec!["perro".into(), "dog".into()],
                    tags: vec!["verb".into(), "noun".into()]
                }]
            );
        }
    }

    #[test]
    fn rejects_a_file_that_is_not_a_package() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("bad.apkg");
        fs::write(&path, "nope").unwrap();
        assert!(read_notes(&path)
            .unwrap_err()
            .contains("Not an Anki package"));
    }

    #[test]
    fn basic_note_becomes_an_inline_card_with_its_id() {
        assert_eq!(
            note_text(&note(&["Capital of <b>France</b>", "Paris&nbsp;"])),
            "Capital of <b>France</b> :: Paris <!--srs:aloyw3v28-->"
        );
        assert_eq!(card_id(1_700_000_000_000), "aloyw3v28");
    }

    #[test]
    fn multi_line_answer_becomes_a_definition_card() {
        assert_eq!(
            note_text(&note(&[
                "Primary colours",
                "red<br>yellow",
                "<div>blue</div>"
            ])),
            "; Primary colours\n: red\n: yellow\n: blue <!--srs:aloyw3v28-->"
        );
    }

    #[test]
    fn cloze_note_keeps_its_cloze_on_one_line() {
        assert_eq!(
            note_text(&note(&[
                "{{c1::Paris}} is<br>in {{c2::France::country}}",
                "Extra fact"
            ])),
            "{{c1::Paris}} is in {{c2::France::country}} <!--srs:aloyw3v28-->\n\nExtra fact"
        );
    }

    #[test]
    fn title_is_plain_text_of_the_first_field() {
        assert_eq!(
            note_title(&note(&["{{c1::Paris}} is in <b>[France]</b>"])),
            "Paris is in France"
        );
        assert_eq!(
            note_title(&note(&["<img src=\"a.png\">"])),
            "Anki note 1700000000000"
        );
        assert_eq!(
            note_title(&note(&[&"word ".repeat(20)])).chars().count(),
            60
        );
    }

    #[test]
    fn fields_tag_the_deck_and_keep_the_note_id() {
        let mut n = note(&["a", "b"]);
        n.deck = "Lang::Spanish".into();
        n.tags = vec!["verb".into()];
        let fields = note_fields(&n);
        assert_eq!(fields.get("tags").unwrap(), "Anki Anki/Lang/Spanish verb");
        assert_eq!(fields.get(NOTE_ID_FIELD).unwrap(), "1700000000000");
    }
}
