//! Anki package (`.apkg`) import: each Anki note becomes a tiddler that holds its
//! flashcard in tiddly-srs syntax, tagged with its Anki deck.
//!
//! A package is a zip archive. It holds the collection as a SQLite database, named
//! `collection.anki21b` (zstd-compressed, Anki 2.1.50 and later), `collection.anki21` or
//! `collection.anki2`. A newer export also holds a stub `collection.anki2`, so the newest
//! name wins.

use std::{collections::HashMap, fs, io::Read, path::Path};

use rusqlite::{Connection, OptionalExtension};
use sha2::{Digest, Sha256};

use super::{anki_html, AppResult};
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
/// Field that holds a hash of the imported text, so a second import can tell if the user edited it.
const TEXT_HASH_FIELD: &str = "anki-text-hash";
const MAX_TITLE_CHARS: usize = 60;
/// What a card shows where Anki plays a sound: media files are not imported.
const SOUND_NOTE: &str = "(sound left out)";
/// What a package may unpack to, so that a small file cannot fill the memory or the disk.
const LIMITS: Limits = Limits {
    bytes: 512 * 1024 * 1024,
    rows: 1_000_000,
};

struct Limits {
    /// The bytes of the unpacked collection, and of the text read from its notes.
    bytes: u64,
    /// The rows of one table.
    rows: usize,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct AnkiNote {
    pub id: i64,
    pub deck: String,
    pub fields: Vec<String>,
    pub tags: Vec<String>,
    /// The template number of each of the note's Anki cards.
    pub ords: Vec<i64>,
}

/// The number of media files in the package: its entries named by a number.
pub(crate) fn media_count(path: &Path) -> AppResult<usize> {
    let file = fs::File::open(path).map_err(|error| error.to_string())?;
    let archive = zip::ZipArchive::new(file).map_err(|error| error.to_string())?;
    let count = archive
        .file_names()
        .filter(|name| name.bytes().all(|byte| byte.is_ascii_digit()))
        .count();
    Ok(count)
}

/// Reads every note in the package at `path`.
pub(crate) fn read_notes(path: &Path) -> AppResult<Vec<AnkiNote>> {
    read_notes_within(path, &LIMITS)
}

fn too_large(what: String) -> String {
    format!("The Anki package is too large to import: {what}.")
}

fn read_capped(reader: impl Read, max: u64) -> AppResult<Vec<u8>> {
    let mut bytes = Vec::new();
    reader
        .take(max + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() as u64 > max {
        let megabytes = max / (1024 * 1024);
        return Err(too_large(format!(
            "its collection unpacks to more than {megabytes} MB"
        )));
    }
    Ok(bytes)
}

fn read_notes_within(path: &Path, limits: &Limits) -> AppResult<Vec<AnkiNote>> {
    let file = fs::File::open(path).map_err(|error| error.to_string())?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|error| format!("Not an Anki package: {error}"))?;
    let name = COLLECTION_NAMES
        .iter()
        .find(|name| archive.by_name(name).is_ok())
        .ok_or_else(|| "Anki package has no collection".to_string())?;
    let entry = archive.by_name(name).map_err(|error| error.to_string())?;
    let mut bytes = read_capped(entry, limits.bytes)?;
    if name.ends_with("21b") {
        #[cfg(not(target_arch = "wasm32"))]
        let decoder = zstd::stream::read::Decoder::new(bytes.as_slice());
        // zstd-sys is C; the web build decodes with pure-Rust ruzstd.
        #[cfg(target_arch = "wasm32")]
        let decoder = ruzstd::decoding::StreamingDecoder::new(bytes.as_slice());
        let decoder = decoder.map_err(|error| error.to_string())?;
        bytes = read_capped(decoder, limits.bytes)?;
    }

    let db_path = std::env::temp_dir().join(format!("tiddly-apkg-{}.sqlite", uuid::Uuid::new_v4()));
    fs::write(&db_path, bytes).map_err(|error| error.to_string())?;
    let notes = Connection::open(&db_path)
        .map_err(|error| error.to_string())
        .and_then(|conn| query_notes(&conn, limits));
    let _ = fs::remove_file(&db_path);
    notes
}

/// Refuses a view, a virtual table and a generated column, which can give data without end,
/// and a table with too many rows.
fn check_table(conn: &Connection, name: &str, max: usize) -> AppResult<()> {
    let real: bool = conn
        .query_row(
            "SELECT EXISTS (SELECT 1 FROM pragma_table_list WHERE schema = 'main' AND type = 'table' \
             AND name = ?1 COLLATE NOCASE) AND NOT EXISTS (SELECT 1 FROM pragma_table_xinfo(?1) WHERE hidden)",
            [name],
            |row| row.get(0),
        )
        .map_err(|error| error.to_string())?;
    if !real {
        return Err(format!("Not an Anki package: {name} is not a table"));
    }
    let rows: i64 = conn
        .query_row(
            &format!("SELECT count(*) FROM (SELECT 1 FROM {name} LIMIT ?1)"),
            [max as i64 + 1],
            |row| row.get(0),
        )
        .map_err(|error| error.to_string())?;
    if rows > max as i64 {
        return Err(too_large(format!("{name} has more than {max} rows")));
    }
    Ok(())
}

fn query_notes(conn: &Connection, limits: &Limits) -> AppResult<Vec<AnkiNote>> {
    check_table(conn, "notes", limits.rows)?;
    check_table(conn, "cards", limits.rows)?;
    let decks = deck_names(conn, limits.rows)?;
    let sound = regex_lite::Regex::new(r"\[sound:[^\]]*\]").expect("valid regex");
    let mut statement = conn
        .prepare(
            "SELECT n.id, n.flds, n.tags, (SELECT c.did FROM cards c WHERE c.nid = n.id ORDER BY c.ord LIMIT 1), \
             (SELECT group_concat(c.ord) FROM cards c WHERE c.nid = n.id) \
             FROM notes n ORDER BY n.id",
        )
        .map_err(|error| error.to_string())?;
    let notes = statement
        .query_map([], |row| {
            let flds: String = row.get(1)?;
            let tags: String = row.get(2)?;
            let did: Option<i64> = row.get(3)?;
            let ords: Option<String> = row.get(4)?;
            Ok(AnkiNote {
                id: row.get(0)?,
                deck: did
                    .and_then(|did| decks.get(&did).cloned())
                    .unwrap_or_else(|| "Default".to_string()),
                fields: flds
                    .split(FIELD_SEPARATOR)
                    .map(|field| sound.replace_all(field, SOUND_NOTE).into_owned())
                    .collect(),
                tags: tags.split_whitespace().map(str::to_string).collect(),
                ords: ords
                    .iter()
                    .flat_map(|ords| ords.split(','))
                    .filter_map(|ord| ord.parse().ok())
                    .collect(),
            })
        })
        .map_err(|error| error.to_string())?;
    // Each note holds a copy of its deck's name, so the file's size does not bound this.
    let mut size = 0;
    notes
        .map(|note| {
            let note = note.map_err(|error| error.to_string())?;
            let texts = note.fields.iter().chain(&note.tags).chain([&note.deck]);
            size += texts.map(|text| text.len() as u64).sum::<u64>();
            if size > limits.bytes {
                return Err(too_large("its notes hold too much text".to_string()));
            }
            Ok(note)
        })
        .collect()
}

/// Deck names by id, with `::` between levels. Schema 18 has a `decks` table (levels split by
/// 0x1f); older schemas keep a JSON map in `col.decks`.
fn deck_names(conn: &Connection, max: usize) -> AppResult<HashMap<i64, String>> {
    let has_table: Option<String> = conn
        .query_row(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'decks'",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    if has_table.is_some() {
        check_table(conn, "decks", max)?;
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
    check_table(conn, "col", max)?;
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

/// The tiddler text for a note, with each card's srs id already in its marker, so a card keeps
/// one id across imports.
pub(crate) fn note_text(note: &AnkiNote) -> String {
    let marker = format!("<!--srs:{}-->", card_id(note.id));
    let first = note.fields.first().map(String::as_str).unwrap_or_default();
    if let Some((question, _)) = anki_html::cloze(first) {
        let mut text = format!("{question} {marker}");
        for extra in note
            .fields
            .iter()
            .skip(1)
            .flat_map(|field| anki_html::lines(field))
        {
            text.push_str(&format!("\n\n{extra}"));
        }
        return text;
    }
    let question = anki_html::lines(first).join(" ");
    let answer: Vec<String> = note
        .fields
        .iter()
        .skip(1)
        .flat_map(|field| anki_html::lines(field))
        .collect();
    let mut text = card_text(&question, &answer, &marker);
    if let Some((question, answer)) = reverse_card(note) {
        // `r` instead of `a`: the reverse card has its own schedule.
        let marker = format!("<!--srs:r{}-->", &card_id(note.id)[1..]);
        text.push_str(&format!("\n\n{}", card_text(&question, &answer, &marker)));
    }
    text
}

fn card_text(question: &str, answer: &[String], marker: &str) -> String {
    match answer {
        [] => question.to_string(),
        // Nothing asks, such as a front that is only an image: no card.
        _ if question.is_empty() => answer.join("\n\n"),
        // A literal `::` is encoded, so only the one written here makes a card.
        [single] => {
            format!("{question} :: {single} {marker}")
        }
        _ => {
            let mut text = format!("; {question} {marker}");
            for line in answer {
                text.push_str(&format!("\n: {line}"));
            }
            text
        }
    }
}

/// The question and answer of the second card of an Anki "Basic (and reversed card)" note, or
/// its "optional reversed" kind: the second field asks, the first answers.
fn reverse_card(note: &AnkiNote) -> Option<(String, Vec<String>)> {
    let cloze = note
        .fields
        .iter()
        .any(|field| anki_html::cloze(field).is_some());
    if !note.ords.contains(&0) || !note.ords.contains(&1) || cloze {
        return None;
    }
    let question = anki_html::lines(note.fields.get(1)?).join(" ");
    let answer = anki_html::lines(note.fields.first()?);
    (!question.is_empty() && !answer.is_empty()).then_some((question, answer))
}

/// How many of the note's Anki cards `note_text` has no card for.
pub(crate) fn skipped_cards(note: &AnkiNote) -> usize {
    if let Some((_, made)) = note
        .fields
        .first()
        .and_then(|first| anki_html::cloze(first))
    {
        return note.ords.len().saturating_sub(made);
    }
    let has_answer = note
        .fields
        .iter()
        .skip(1)
        .any(|field| !anki_html::lines(field).is_empty());
    let made = usize::from(has_answer) + usize::from(reverse_card(note).is_some());
    note.ords.len().saturating_sub(made)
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
    let first = note.fields.first().map(String::as_str).unwrap_or_default();
    let plain = anki_html::plain(first).replace(SOUND_NOTE, "");
    clean_title(&plain, note.id)
}

/// What `note_title` keeps of a note's plain text.
pub(crate) fn clean_title(plain: &str, note_id: i64) -> String {
    let plain = plain.replace(['[', ']', '{', '}', '|'], "");
    let mut plain = squash_spaces(&plain);
    plain.retain(|ch| !ch.is_control());
    // `$:/` titles are system tiddlers: they can replace the app's own UI.
    let mut plain = plain.as_str();
    while let Some(rest) = plain.strip_prefix("$:/") {
        plain = rest.trim_start();
    }
    let mut title: String = plain.chars().take(MAX_TITLE_CHARS).collect();
    if plain.chars().count() > MAX_TITLE_CHARS {
        title = format!("{}…", title.trim_end());
    }
    if title.is_empty() {
        format!("Anki note {note_id}")
    } else {
        title
    }
}

/// Rust's white space plus U+FEFF, so all that Rust or JavaScript's `\s` splits on.
fn is_space(ch: char) -> bool {
    ch.is_whitespace() || ch == '\u{feff}'
}

fn squash_spaces(text: &str) -> String {
    let words = text.split(is_space).filter(|word| !word.is_empty());
    words.collect::<Vec<_>>().join(" ")
}

fn tags_field(tags: &[String]) -> String {
    tags.iter()
        .map(|tag| {
            if tag.contains(is_space) {
                format!("[[{tag}]]")
            } else {
                tag.clone()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// A tags field split as TiddlyWiki does (`$tw.utils.parseStringArray`): on JavaScript's `\s`
/// without U+00A0, with `[[ ]]` around a tag that holds a space.
fn tw_tags(field: &str) -> Vec<String> {
    let space = |ch: char| is_space(ch) && ch != '\u{a0}' && ch != '\u{85}';
    let mut tags = Vec::new();
    let mut rest = field.trim_start_matches(space);
    while !rest.is_empty() {
        let bracketed = rest.strip_prefix("[[").and_then(|inner| {
            let (end, _) = inner.char_indices().find(|&(at, _)| {
                let after = inner[at..].strip_prefix("]]");
                after.is_some_and(|after| after.is_empty() || after.starts_with(space))
            })?;
            let tag = &inner[..end];
            (!tag.contains(['\n', '\r', '\u{2028}', '\u{2029}'])).then(|| (tag, &inner[end + 2..]))
        });
        let (tag, after) =
            bracketed.unwrap_or_else(|| rest.split_at(rest.find(space).unwrap_or(rest.len())));
        if !tag.is_empty() {
            tags.push(tag.to_string());
        }
        rest = after.trim_start_matches(space);
    }
    tags
}

/// A hash of the text without its srs markers, line endings and trailing spaces: a review may
/// change those, and that is no edit.
fn text_hash(text: &str) -> String {
    let marker = regex_lite::Regex::new(r"\s*<!--srs:[0-9a-z]+-->").expect("valid regex");
    let text = marker.replace_all(text, "");
    let lines: Vec<&str> = text.lines().map(str::trim_end).collect();
    format!("{:x}", Sha256::digest(lines.join("\n").trim_end()))
}

/// Updates the fields of a second import with what the stored note must keep: text the user
/// edited, the id in the first line's srs marker (its schedule), all tags and other fields.
/// True if it kept the user's text, so the note's cards were not written.
pub(crate) fn merge_stored(fields: &mut TwFields, note_id: i64, stored: &TwFields) -> bool {
    let old = stored.get("text").map(String::as_str).unwrap_or_default();
    let new = fields.get("text").cloned().unwrap_or_default();
    let old_hash = text_hash(old);
    // A note imported before the hash was stored counts as edited, unless it matches the deck.
    let edited = old_hash != text_hash(&new) && stored.get(TEXT_HASH_FIELD) != Some(&old_hash);
    if edited {
        fields.insert("text".to_string(), old.to_string());
        fields.remove(TEXT_HASH_FIELD);
    } else if let Some(id) = old.lines().next().and_then(|line| {
        line.split_once("<!--srs:")?
            .1
            .split_once("-->")
            .map(|(id, _)| id)
    }) {
        let imported = format!("<!--srs:{}-->", card_id(note_id));
        let kept = format!("<!--srs:{id}-->");
        fields.insert("text".to_string(), new.replacen(&imported, &kept, 1));
    }
    let mut tags = tw_tags(stored.get("tags").map(String::as_str).unwrap_or_default());
    for tag in tw_tags(fields.get("tags").map(String::as_str).unwrap_or_default()) {
        if !tags.contains(&tag) {
            tags.push(tag);
        }
    }
    fields.insert("tags".to_string(), tags_field(&tags));
    for (name, value) in stored {
        fields.entry(name.clone()).or_insert_with(|| value.clone());
    }
    edited
}

/// A tags field without the tags that TiddlyWiki reads as system tags.
pub(crate) fn without_system_tags(field: &str) -> String {
    let mut tags = tw_tags(field);
    tags.retain(|tag| !tag.starts_with("$:/"));
    tags_field(&tags)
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
        // No newline can add a field to the .tid file, and no `[[` or `]]` can start a new tag.
        .map(|tag| {
            let mut tag = tag.clone();
            while tag.contains("[[") || tag.contains("]]") {
                tag = tag.replace("[[", "").replace("]]", "");
            }
            squash_spaces(&tag)
        })
        .filter(|tag| !tag.is_empty())
        .collect::<Vec<_>>();
    // Checked on what TiddlyWiki will read: an import makes no system tag.
    let tags = without_system_tags(&tags_field(&tags));
    let mut fields = TwFields::new();
    let text = note_text(note);
    fields.insert(TEXT_HASH_FIELD.to_string(), text_hash(&text));
    fields.insert("text".to_string(), text);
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
        write_package(path, modern, notes, &[], 0);
    }

    /// `write_apkg` with more cards, as (note id, card ord), and `media` media files.
    pub(crate) fn write_package(
        path: &Path,
        modern: bool,
        notes: &[(i64, i64, &[&str], &str)],
        more_cards: &[(i64, i64)],
        media: usize,
    ) {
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
        for (nid, ord) in more_cards {
            conn.execute(
                "INSERT INTO cards (nid, did, ord) VALUES (?1, 1, ?2)",
                [nid, ord],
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
        for index in 0..media {
            zip.start_file(index.to_string(), options).unwrap();
        }
        zip.finish().unwrap();
    }

    fn note(fields: &[&str]) -> AnkiNote {
        AnkiNote {
            id: 1_700_000_000_000,
            deck: "Default".into(),
            fields: fields.iter().map(|f| f.to_string()).collect(),
            tags: vec![],
            ords: vec![0],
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
                    tags: vec!["verb".into(), "noun".into()],
                    ords: vec![0]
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

    fn write_collection(path: &Path, sql: &str) {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("c.sqlite");
        Connection::open(&db).unwrap().execute_batch(sql).unwrap();
        let mut zip = zip::ZipWriter::new(fs::File::create(path).unwrap());
        zip.start_file("collection.anki2", zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.write_all(&fs::read(&db).unwrap()).unwrap();
        zip.finish().unwrap();
    }

    #[test]
    fn refuses_notes_that_are_not_a_real_table() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("deck.apkg");
        for notes in [
            "CREATE VIEW notes AS SELECT 1 AS id, 'a' AS flds, '' AS tags",
            "CREATE VIRTUAL TABLE notes USING fts5(id, flds, tags)",
            "CREATE TABLE notes (id integer, tags text, flds AS (zeroblob(1000000000)))",
        ] {
            write_collection(
                &path,
                &format!(
                    "CREATE TABLE col (decks text); INSERT INTO col VALUES ('{{}}');
                     CREATE TABLE cards (nid integer, did integer, ord integer); {notes};"
                ),
            );
            let error = read_notes(&path).unwrap_err();
            assert!(error.contains("notes is not a table"), "{error}");
        }
    }

    #[test]
    fn refuses_a_package_that_unpacks_to_too_much() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("deck.apkg");
        let long = "a".repeat(100_000);
        let notes: &[(i64, i64, &[&str], &str)] = &[(10, 2, &[&long], ""), (11, 1, &["b"], "")];
        for modern in [false, true] {
            write_apkg(&path, modern, notes);
            let read = |bytes, rows| read_notes_within(&path, &Limits { bytes, rows });
            assert!(read(1_000_000, 2).is_ok());
            let error = read(50_000, 2).unwrap_err();
            assert!(error.contains("collection unpacks to more than"), "{error}");
            let error = read(1_000_000, 1).unwrap_err();
            assert!(error.contains("has more than 1 rows"), "{error}");
        }
        write_collection(
            &path,
            "CREATE TABLE col (decks text);
             INSERT INTO col VALUES (json_object('1', json_object('name', hex(zeroblob(10000)))));
             CREATE TABLE cards (nid integer, did integer, ord integer);
             CREATE TABLE notes (id integer, tags text, flds text);
             WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100)
             INSERT INTO notes SELECT i, '', 'a' FROM n;
             INSERT INTO cards SELECT id, 1, 0 FROM notes;",
        );
        let limits = Limits {
            bytes: 1_000_000,
            rows: 100,
        };
        let error = read_notes_within(&path, &limits).unwrap_err();
        assert!(error.contains("too much text"), "{error}");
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
            "; Primary colours <!--srs:aloyw3v28-->\n: red\n: yellow\n: blue"
        );
    }

    #[test]
    fn code_in_pre_keeps_its_lines_and_indentation() {
        let code = "<pre><code>def f(a):\n    if a:\n\n        return a // 2\r\n</code></pre>";
        assert_eq!(
            note_text(&note(&["Halve", code])),
            "Halve :: <pre><code>def f(a):&#10;    if a:&#10;&#10;        return a &#47;&#47; 2&#10;</code></pre> <!--srs:aloyw3v28-->"
        );
        assert_eq!(
            note_text(&note(&["<PRE class=\"x\">\n  {{c1::a__b}} &lt;i <$b> ''q'' [[t]] http://x/{id}</PRE>"])),
            "<pre>  {{c1::a&#95;&#95;b}} &lt;i &lt;&#36;b&gt; &#39;&#39;q&#39;&#39; &#91;&#91;t&#93;&#93; http&#58;&#47;&#47;x&#47;&#123;id&#125;</pre> <!--srs:aloyw3v28-->"
        );
        // `"""` is wikitext's hard line breaks, so a docstring's quotes would not show.
        let docstring =
            "<pre class=\"py\">\"\"\"A.\"\"\"\ns = &quot;&quot;&quot;b&quot;&quot;&quot;</pre>";
        assert_eq!(
            note_text(&note(&[docstring])),
            "<pre>&#34;&#34;&#34;A.&#34;&#34;&#34;&#10;s = &#34;&#34;&#34;b&#34;&#34;&#34;</pre>"
        );
        assert_eq!(note_title(&note(&["<pre>a__b\n  `c`</pre>"])), "a__b `c`");
        // The Citations preview would take `@property&#10` or `@x</pre` as a citation key.
        assert_eq!(
            note_text(&note(&["<pre>@property\ndef x(self):\n    @x</pre>"])),
            "<pre>&#64;property&#10;def x(self):&#10;    &#64;x</pre>"
        );
    }

    #[test]
    fn a_pre_block_in_an_attribute_or_with_a_placeholder_adds_nothing() {
        let attribute = "<a title=\"<pre x=\"\"></pre> [Open](#$:/ControlPanel)\">a</a>";
        assert!(!note_text(&note(&[attribute])).contains("[Open]"));
        // Once a marker for a `<pre>` block, which a few hundred bytes could nest to fill memory.
        let marker = "\u{1}1\u{1}";
        assert_eq!(
            note_text(&note(&[&format!(
                "<pre>{marker}{marker}</pre><pre>x</pre>"
            )])),
            "<pre>11</pre><pre>x</pre>"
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

    #[test]
    fn titles_and_tags_cannot_reach_system_tiddlers() {
        for first in [
            "$:/core/ui/PageTemplate",
            "$:/ $:/core/ui/PageTemplate",
            "[$:/]core/ui/PageTemplate",
        ] {
            assert_eq!(note_title(&note(&[first])), "core/ui/PageTemplate");
        }
        let mut n = note(&["a", "b"]);
        n.deck = "x]] $:/tags/Stylesheet\ntitle: $:/core".into();
        n.tags = vec![
            "$:/tags/Stylesheet".into(),
            "[[$:/tags/ViewTemplate]]".into(),
            "a[1]".into(),
        ];
        assert_eq!(
            note_fields(&n).get("tags").unwrap(),
            "Anki [[Anki/x $:/tags/Stylesheet title: $:/core]] a[1]"
        );
    }

    #[test]
    fn a_byte_order_mark_does_not_split_off_a_system_tag() {
        let mut n = note(&["\u{feff}$:/core/ui/PageTemplate", "b"]);
        n.deck = "x\u{feff}$:/tags/Stylesheet".into();
        n.tags = vec![
            "y\u{feff}$:/tags/ViewTemplate".into(),
            "\u{feff}$:/tags/Macro".into(),
            "[[ $:/tags/Macro".into(),
        ];
        assert_eq!(note_title(&n), "core/ui/PageTemplate");
        assert_eq!(
            note_fields(&n).get("tags").unwrap(),
            "Anki [[Anki/x $:/tags/Stylesheet]] [[y $:/tags/ViewTemplate]]"
        );
    }

    #[test]
    fn tags_are_read_as_tiddlywiki_reads_them() {
        assert_eq!(
            tw_tags("a\u{feff}b [[c d]] e\u{a0}f [[g]]h]] [[]]"),
            ["a", "b", "c d", "e\u{a0}f", "g]]h"]
        );
    }

    #[test]
    fn a_second_import_keeps_the_users_tags_as_tiddlywiki_reads_them() {
        let mut stored = note_fields(&note(&["a", "b"]));
        stored.insert(
            "tags".into(),
            "x\u{a0}$:/tags/Stylesheet $:/tags/Macro".into(),
        );
        let mut fields = note_fields(&note(&["a", "b"]));
        merge_stored(&mut fields, 1234567890123, &stored);
        assert_eq!(
            tw_tags(fields.get("tags").unwrap())[..2],
            ["x\u{a0}$:/tags/Stylesheet", "$:/tags/Macro"]
        );
    }

    #[test]
    fn a_tilde_fence_stays_text() {
        let text = note_text(&note(&["~~~&quot;/>{{$:/core/ui/PageTemplate}}"]));
        assert!(!text.contains('~') && !text.contains('{'), "{text}");
    }

    #[test]
    fn braces_next_to_a_double_colon_are_not_a_cloze() {
        let n = note(&["What does CSS ::before do with {{content}}?", "Adds it"]);
        assert_eq!(
            note_text(&n),
            "What does CSS &#58;&#58;before do with &#123;&#123;content&#125;&#125;&#63; :: Adds it <!--srs:aloyw3v28-->"
        );
        assert_eq!(note_title(&n), "What does CSS ::before do with content?");
    }

    #[test]
    fn a_nested_cloze_counts_the_one_card_the_parser_makes() {
        let mut n = note(&["{{c1::a {{c2::b}} c}}"]);
        n.ords = vec![0, 1];
        assert_eq!(skipped_cards(&n), 1);
        n.fields = vec!["{{c1::a}} {{c2::b::hint}} {{c1::d}}".into()];
        assert_eq!(skipped_cards(&n), 0);
    }

    #[test]
    fn a_field_cannot_add_elements_of_its_own() {
        assert_eq!(
            note_text(&note(&[
                "<meta http-equiv=refresh content=0><base href=//x.test><style>p{}</style><iframe src=x></iframe>q",
                "<a title=\"<pre x=\"\"></pre> [Open](#$:/ControlPanel)\">a</a>"
            ])),
            "q :: &#91;Open&#93;&#40;&#35;&#36;&#58;/ControlPanel)&#34;&gt;a <!--srs:aloyw3v28-->"
        );
    }

    #[test]
    fn a_web_link_keeps_its_address_as_text() {
        let link = "<a href=\"https://x.test/?a=1&amp;b=2\">here</a> <a href=javascript:x>no</a>";
        assert_eq!(
            anki_html::lines(link),
            ["here (https&#58;&#47;&#47;x.test/?a=1&amp;b=2) no"]
        );
        assert_eq!(
            anki_html::lines("<a href=\"http://x.test\">http://x.test</a>"),
            ["http&#58;&#47;&#47;x.test"]
        );
        assert_eq!(
            note_title(&note(&["<a href=\"https://x.test\">here</a>"])),
            "here"
        );
        assert_eq!(
            anki_html::lines("<a href=\"http://x.test/&#10;! a&#1;b\">c</a>"),
            ["c (http&#58;&#47;&#47;x.test/ ! ab)"]
        );
    }

    #[test]
    fn a_cloze_wrapper_is_the_only_braces_written() {
        let cloze = |field| anki_html::cloze(field).unwrap();
        assert_eq!(
            cloze("{{c1::a {{c2::b::h}} c}}"),
            ("{{c1::a b c}}".into(), 1)
        );
        assert_eq!(
            cloze("{{c1::({{c2::x}}}} ({{c3::(}} {{c4::y::1/2 %}}"),
            (
                "{{c1::&#40;x}} &#40;{{c3::&#40;}} {{c4::y::1&#47;2 &#37;}}".into(),
                3
            )
        );
        assert_eq!(
            cloze("{{c1::a}} {{c2::b").0,
            "{{c1::a}} &#123;&#123;c2&#58;&#58;b"
        );
        assert!(anki_html::cloze("{{c1::a").is_none() && anki_html::cloze("{{c}}").is_none());
        assert_eq!(
            note_text(&note(&["{{c1::a}}", "{{c1::x||Plain note}}<br>b"])),
            "{{c1::a}} <!--srs:aloyw3v28-->\n\n&#123;&#123;c1&#58;&#58;x&#124;&#124;Plain note&#125;&#125;\n\nb"
        );
        assert_eq!(note_title(&note(&["{{c1::Paris::city}} {{c}}"])), "Paris c");
    }

    #[test]
    fn a_front_that_shows_nothing_makes_no_card() {
        assert_eq!(note_text(&note(&["<img src=a.png>", "Paris"])), "Paris");
    }
}
