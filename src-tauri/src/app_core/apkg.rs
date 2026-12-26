//! Anki package (`.apkg`) import: each Anki note becomes a tiddler that holds its
//! flashcard in tiddly-srs syntax, tagged with its Anki deck.
//!
//! A package is a zip archive. It holds the collection as a SQLite database, named
//! `collection.anki21b` (zstd-compressed, Anki 2.1.50 and later), `collection.anki21` or
//! `collection.anki2`. A newer export also holds a stub `collection.anki2`, so the newest
//! name wins.

use std::{collections::HashMap, fs, io::Read, path::Path, sync::LazyLock};

use rusqlite::{Connection, OptionalExtension};
use sha2::{Digest, Sha256};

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
/// Field that holds a hash of the imported text, so a second import can tell if the user edited it.
const TEXT_HASH_FIELD: &str = "anki-text-hash";
const MAX_TITLE_CHARS: usize = 60;
/// What a card shows where Anki plays a sound: media files are not imported.
const SOUND_NOTE: &str = "(sound left out)";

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

/// Field HTML as lines of wikitext: block breaks become line breaks and inline HTML (bold, images)
/// is kept, since wikitext renders it. A deck comes from anywhere, so its text must not run as
/// wikitext: `&lt;`, `&gt;` and `&amp;` stay encoded, and what would start a widget, macro,
/// transclusion or code span is encoded too. `cloze` keeps the `{{c1::` openers of a cloze field.
pub(crate) fn html_lines(html: &str, cloze: bool) -> Vec<String> {
    let (mut text, pre) = take_pre(html, cloze);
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
    text = text.replace("&nbsp;", " ").replace("&quot;", "\"");
    text.lines()
        .map(|line| line.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|line| !line.is_empty())
        .map(|line| {
            pre.iter()
                .enumerate()
                .fold(neutralise(&line, cloze), |line, (index, block)| {
                    line.replace(&format!("\u{1}{index}\u{1}"), block)
                })
        })
        .collect()
}

/// Swaps each `<pre>` block for a placeholder, so the line handling leaves its spaces alone.
fn take_pre(html: &str, cloze: bool) -> (String, Vec<String>) {
    let regex = regex_lite::Regex::new(r"(?is)<pre(\s[^>]*)?>.*?</pre>").expect("valid regex");
    let mut blocks = Vec::new();
    let text = regex.replace_all(html, |found: &regex_lite::Captures| {
        blocks.push(pre_line(&found[0], cloze));
        format!("\u{1}{}\u{1}", blocks.len() - 1)
    });
    (text.into_owned(), blocks)
}

/// A `<pre>` block on one line, so it stays inside one side of a card. Its newlines become
/// `&#10;`, and what wikitext reads as formatting or a link is encoded too: code shows as written.
fn pre_line(block: &str, cloze: bool) -> String {
    let block = block
        .replace("\r\n", "\n")
        .replace("&nbsp;", " ")
        .replace("&quot;", "\"");
    let mut out = String::with_capacity(block.len());
    let mut index = 0;
    while let Some(ch) = block[index..].chars().next() {
        let rest = &block[index..];
        if let Some(tag) = tag_or_url(rest).filter(|part| part.starts_with('<')) {
            out.push_str(&neutralise(&tag.replace('\n', " "), cloze));
            index += tag.len();
            // HTML ignores a newline right after `<pre>`.
            if tag[1..].to_ascii_lowercase().starts_with("pre") && block[index..].starts_with('\n')
            {
                index += 1;
            }
            continue;
        }
        if let Some(opener) = cloze_opener(rest).filter(|_| cloze) {
            out.push_str(opener);
            index += opener.len();
            continue;
        }
        let previous = block[..index].chars().next_back();
        index += ch.len_utf8();
        let next = &block[index..];
        let own = match ch {
            // `"""` is wikitext's hard line breaks. Every `"` goes, because cloze halves can join.
            // The Citations preview reads `@key`, and takes a following `&#10;` or `</pre` with it.
            '\n' | '~' | '"' => true,
            // A web address or a system title would become a link.
            ':' => next.starts_with('/'),
            // Bold, italic, underline, superscript, subscript, style and dashes come in pairs.
            '\'' | '/' | '_' | '^' | ',' | '-' => previous == Some(ch) || next.starts_with(ch),
            _ => false,
        };
        // In a `<pre>` block every `<` that starts no tag goes.
        let encode = own || (ch != '<' && runs(ch, previous, next, cloze));
        if ch == '<' {
            out.push_str("&lt;");
        } else if encode {
            out.push_str(&format!("&#{:02};", u32::from(ch)));
        } else {
            out.push(ch);
        }
    }
    out
}

/// Encodes what wikitext or Markdown would run or link, as entities that show the same. Every `{`
/// goes, not only `{{`, because a card drops the cloze wrappers and could join two halves. For the
/// same reason a cloze field loses every `(`, `[`, `$` and `|`.
fn neutralise(line: &str, cloze: bool) -> String {
    let mut out = String::with_capacity(line.len());
    let mut index = 0;
    while let Some(ch) = line[index..].chars().next() {
        let rest = &line[index..];
        // Entities do not work inside a tag or a web address, so `&amp;` is decoded there.
        // The second `<` of `<<now>>` is no tag.
        if let Some(mut part) = tag_or_url(rest).filter(|_| !line[..index].ends_with('<')) {
            // A card drops the `}}` of a cloze wrapper, so no tag or address may hold one.
            if cloze && !part.starts_with('<') {
                part = part.split("}}").next().unwrap_or(part);
            }
            if !part.contains("{{") && !(cloze && (part.contains('|') || part.contains("}}"))) {
                // A lone `{` could join another once a card drops the cloze wrappers. An entity
                // would show as typed here, so it is percent encoded.
                // Markdown can split an address, which would leave `$:/` as a system link.
                let mut safe = part
                    .replace("&amp;", "&")
                    .replace('{', "%7B")
                    .replace("$:", "%24:");
                if !part.starts_with('<') {
                    // TiddlyWiki ends a link at a brace, and would read what follows.
                    safe = safe.replace('}', "%7D");
                }
                // An attribute such as `title=((x))` reads a variable. A space keeps a style such
                // as `calc((1px) * 2)` valid, and a web address needs the percent encoding.
                let open = if part.starts_with('<') { "( (" } else { "(%28" };
                while safe.contains("((") {
                    safe = safe.replace("((", open);
                }
                out.push_str(&safe.replace('`', "&#96;"));
                index += part.len();
                continue;
            }
        }
        if let Some(opener) = cloze_opener(rest).filter(|_| cloze) {
            out.push_str(opener);
            index += opener.len();
            continue;
        }
        let previous = line[..index].chars().next_back();
        index += ch.len_utf8();
        let next = &line[index..];
        let encode = runs(ch, previous, next, cloze);
        if ch == '<' && encode {
            out.push_str("&lt;")
        } else if encode {
            out.push_str(&format!("&#{};", u32::from(ch)));
        } else {
            out.push(ch);
        }
    }
    out
}

/// Whether `ch` would start something that runs or links, between `previous` and `next`.
fn runs(ch: char, previous: Option<char>, next: &str, cloze: bool) -> bool {
    match ch {
        // `<b`, `</b` and `<!--` stay: they cannot start a widget or a macro.
        '<' => {
            !next.starts_with(|c: char| c.is_ascii_alphabetic() || c == '/' || c == '!')
                || previous == Some('<')
        }
        // `\` starts a pragma or a Markdown escape, `@` a citation.
        '{' | '`' | '\\' | '@' => true,
        '|' => cloze,
        // `((` runs as a filter or a variable, `](` starts a Markdown link or image.
        '(' => cloze || matches!(previous, Some('(' | ']')),
        // A link, an image, a progress cookie or a Markdown footnote.
        '[' => {
            cloze
                || previous == Some('^')
                || ["[", "img", "ext", "/]", "%]"]
                    .iter()
                    .any(|start| next.starts_with(start))
        }
        // `$:/` links to a system tiddler, `$$$` starts a typed block.
        '$' => cloze || next.starts_with(':') || next.starts_with("$$"),
        // A Markdown link definition. `::` may separate a cloze hint.
        ':' => previous == Some(']') && !(cloze && next.starts_with(':')),
        // In a tag, `a={{c1::x}}` would read another tiddler.
        '=' => cloze && next.trim_start().starts_with("{{c"),
        _ => false,
    }
}

/// An HTML tag that TiddlyWiki reads as one, or a web address, at the start of `text`.
fn tag_or_url(text: &str) -> Option<&str> {
    if text.starts_with("http://") || text.starts_with("https://") {
        // Where TiddlyWiki ends a link too: what follows must not pass as part of the address.
        return text
            .split(|ch| is_space(ch) || "<[]\"\\|^".contains(ch))
            .next();
    }
    let end = 1 + text.strip_prefix('<')?.find(['<', '>'])?;
    // Anything else, such as `<i/x="[[y]]">`, is text to TiddlyWiki, so what it holds would run.
    static TAG: LazyLock<regex_lite::Regex> = LazyLock::new(|| {
        regex_lite::Regex::new(concat!(
            r#"^<(/[A-Za-z][A-Za-z0-9-]*\s*|[A-Za-z][A-Za-z0-9-]*"#,
            r#"(\s+[^\s\x{FEFF}"'<>/=`]+(\s*=\s*("[^"]*"|'[^']*'|[^\s\x{FEFF}"'<>/=`]+))?)*\s*/?)>$"#
        ))
        .expect("valid regex")
    });
    let part = &text[..=end];
    TAG.is_match(part).then_some(part)
}

/// The `{{c1::` at the start of `text`.
fn cloze_opener(text: &str) -> Option<&str> {
    let rest = text.strip_prefix("{{c")?;
    let after = rest.trim_start_matches(|ch: char| ch.is_ascii_digit());
    (after.len() < rest.len() && after.starts_with("::"))
        .then(|| &text[..text.len() - after.len() + 2])
}

/// Keeps `a :: b` from becoming a card that Anki does not have.
fn no_card(line: &str) -> String {
    line.replace(" :: ", " &#58;&#58; ")
}

/// Where the first `{{c1::` of `text` is.
fn find_cloze(text: &str) -> Option<usize> {
    text.match_indices("{{c")
        .map(|(at, _)| at)
        .find(|&at| cloze_opener(&text[at..]).is_some())
}

fn has_cloze(text: &str) -> bool {
    find_cloze(text).is_some()
}

/// The tiddler text for a note, with each card's srs id already in its marker, so a card keeps
/// one id across imports.
pub(crate) fn note_text(note: &AnkiNote) -> String {
    let marker = format!("<!--srs:{}-->", card_id(note.id));
    let first = note.fields.first().map(String::as_str).unwrap_or_default();
    if has_cloze(first) {
        let mut question = html_lines(first, true).join(" ");
        // An opener that nothing closes would run on into a `}}` of a later field.
        let closed = question.rfind("}}").unwrap_or(0);
        let open = question.split_off(closed).replace("{{", "&#123;&#123;");
        let mut text = format!("{question}{open} {marker}");
        for extra in note
            .fields
            .iter()
            .skip(1)
            .flat_map(|field| html_lines(field, false))
        {
            text.push_str(&format!("\n\n{}", no_card(&extra)));
        }
        return text;
    }
    let question = html_lines(first, false).join(" ");
    let answer: Vec<String> = note
        .fields
        .iter()
        .skip(1)
        .flat_map(|field| html_lines(field, false))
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
        [] => no_card(question),
        [single] if !question.contains("::") && !single.contains("::") => {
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
    let cloze = note.fields.iter().any(|field| has_cloze(field));
    if !note.ords.contains(&0) || !note.ords.contains(&1) || cloze {
        return None;
    }
    let question = html_lines(note.fields.get(1)?, false).join(" ");
    let answer = html_lines(note.fields.first()?, false);
    (!question.is_empty() && !answer.is_empty()).then_some((question, answer))
}

/// The number of cloze cards that tiddly-srs makes from a line: one per deletion number. A
/// deletion ends at the first `}}`, so one nested inside it gets no card (`CLOZE_PATTERN`).
fn cloze_cards(line: &str) -> usize {
    let mut numbers = std::collections::HashSet::new();
    let mut rest = line;
    while let Some(at) = find_cloze(rest) {
        let body = &rest[at + 3..];
        let Some((deletion, after)) = body.split_once("}}") else {
            break;
        };
        numbers.insert(
            deletion
                .split("::")
                .next()
                .and_then(|n| n.parse::<u64>().ok()),
        );
        rest = after;
    }
    numbers.len()
}

/// How many of the note's Anki cards `note_text` has no card for.
pub(crate) fn skipped_cards(note: &AnkiNote) -> usize {
    if let Some(first) = note.fields.first().filter(|first| has_cloze(first)) {
        let line = html_lines(first, true).join(" ");
        return note.ords.len().saturating_sub(cloze_cards(&line));
    }
    let has_answer = note
        .fields
        .iter()
        .skip(1)
        .any(|field| !html_lines(field, false).is_empty());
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
    let line = html_lines(first, false).join(" ");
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
    // A title is not parsed, so it shows the characters themselves. `&amp;` goes last.
    let number = regex_lite::Regex::new(r"&#([0-9]+);").expect("valid regex");
    let plain = number.replace_all(&plain, |found: &regex_lite::Captures| {
        match found[1].parse().ok().and_then(char::from_u32) {
            Some(ch) => ch.to_string(),
            None => found[0].to_string(),
        }
    });
    let plain = [("&lt;", "<"), ("&gt;", ">"), ("&amp;", "&")]
        .iter()
        .fold(plain.into_owned(), |text, (from, to)| {
            text.replace(from, to)
        });
    let plain = strip_cloze(&plain).replace(SOUND_NOTE, "");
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

/// `{{c1::text::hint}}` → `text`.
fn strip_cloze(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(start) = find_cloze(rest) {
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
            "<PRE class=\"x\">  {{c1::a&#95;&#95;b}} &lt;i &lt;&#36;b> &#39;&#39;q&#39;&#39; &#91;&#91;t]] http&#58;&#47;&#47;x/&#123;id}</PRE> <!--srs:aloyw3v28-->"
        );
        // `"""` is wikitext's hard line breaks, so a docstring's quotes would not show.
        let docstring =
            "<pre class=\"py\">\"\"\"A.\"\"\"\ns = &quot;&quot;&quot;b&quot;&quot;&quot;</pre>";
        assert_eq!(
            note_text(&note(&[docstring])),
            "<pre class=\"py\">&#34;&#34;&#34;A.&#34;&#34;&#34;&#10;s = &#34;&#34;&#34;b&#34;&#34;&#34;</pre>"
        );
        assert_eq!(note_title(&note(&["<pre>a__b\n  `c`</pre>"])), "a__b `c`");
        // The Citations preview would take `@property&#10` or `@x</pre` as a citation key.
        assert_eq!(
            note_text(&note(&["<pre>@property\ndef x(self):\n    @x</pre>"])),
            "<pre>&#64;property&#10;def x(self):&#10;    &#64;x</pre>"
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
    fn org_cookies_in_a_pre_block_stay_as_written() {
        assert_eq!(
            html_lines("<pre>a[/] b[%] [1/2] [50%]</pre>", false),
            ["<pre>a&#91;/] b&#91;%] [1/2] [50%]</pre>"]
        );
    }

    #[test]
    fn braces_next_to_a_double_colon_are_not_a_cloze() {
        let n = note(&["What does CSS ::before do with {{content}}?", "Adds it"]);
        assert_eq!(
            note_text(&n),
            "; What does CSS ::before do with &#123;&#123;content}}? <!--srs:aloyw3v28-->\n: Adds it"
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
    fn no_double_parenthesis_survives() {
        assert_eq!(
            html_lines("((( [[Secret]get[text]] ))) f(x) &#40;(( x )))", false),
            ["(&#40;&#40; &#91;[Secret]get[text]] ))) f(x) &#40;(&#40; x )))"]
        );
        assert_eq!(
            html_lines("<b title=((x)) a='((( f )))'>http://x.test/((y))", false),
            ["<b title=( (x)) a='( ( ( f )))'>http://x.test/(%28y))"]
        );
        // A card drops the cloze wrappers, so no half may keep a `(` or a wrapper in a tag.
        for field in [
            "({{c1::(x)}}",
            "{{c1::a(}}{{c2::(b}}",
            "{{c1::<b a='(}}('>}}",
        ] {
            let text = note_text(&note(&[field]));
            let card = text
                .replace("{{c1::", "")
                .replace("{{c2::", "")
                .replace("}}", "");
            assert!(!card.contains("(("), "{card}");
        }
    }

    fn line(field: &str) -> String {
        html_lines(field, false).join(" ")
    }

    #[test]
    fn links_images_cookies_and_citations_stay_text() {
        assert_eq!(
            line("[[a|Secret]] [img[x]] [ext[a|javascript:x]] [/] [%] [1/2]"),
            "&#91;[a|Secret]] &#91;img[x]] &#91;ext[a|javascript:x]] &#91;/] &#91;%] [1/2]"
        );
        assert_eq!(
            line("$:/core [@key] a$$$ $5"),
            "&#36;:/core [&#64;key] a&#36;$$ $5"
        );
    }

    #[test]
    fn no_pragma_or_markdown_link_survives() {
        assert_eq!(
            line("\\import x \\( [a](#b) ![c](d) [e]: #f ^[g]"),
            "&#92;import x &#92;( [a]&#40;#b) ![c]&#40;d) [e]&#58; #f ^&#91;g]"
        );
    }

    #[test]
    fn a_footnote_definition_before_a_second_colon_stays_text() {
        assert_eq!(line("[^1]::a"), "[^1]&#58;:a");
    }

    #[test]
    fn what_is_no_tag_or_ends_a_link_does_not_run() {
        assert_eq!(
            line("<i/t:\"[[x]]\"> <b class=\"a\" hidden>"),
            "<i/t:\"&#91;[x]]\"> <b class=\"a\" hidden>"
        );
        // A byte order mark is white space to JavaScript, but not between attributes.
        assert_eq!(line("<i a\u{feff}[[y]]>"), "<i a\u{feff}&#91;[y]]>");
        assert_eq!(
            line("http://x.test/[[y]] http://x.test/a}}@k http://x.test/$:/z"),
            "http://x.test/&#91;[y]] http://x.test/a%7D%7D@k http://x.test/%24:/z"
        );
    }

    #[test]
    fn a_cloze_wrapper_cannot_reach_out_of_its_line_or_attribute() {
        assert_eq!(
            note_text(&note(&["{{c1::a", "b}}"])),
            "&#123;&#123;c1::a <!--srs:aloyw3v28-->\n\nb}}"
        );
        assert_eq!(
            html_lines("<i a={{c1::x}}> http://x.test/}}[[y]]", true),
            ["<i a&#61;{{c1::x}}> http://x.test/}}&#91;&#91;y]]"]
        );
    }

    #[test]
    fn a_pre_block_runs_nothing_either() {
        assert_eq!(
            html_lines(
                "<pre>((( x ))) \\import [a](#b) ^[c] $$$ [d]: e</pre>",
                false
            ),
            ["<pre>(&#40;&#40; x ))) &#92;import [a]&#40;#b) ^&#91;c] &#36;$$ [d]&#58; e</pre>"]
        );
        assert_eq!(
            html_lines("<pre>(x) $x a={{c1::y}}</pre>", true),
            ["<pre>&#40;x) &#36;x a&#61;{{c1::y}}</pre>"]
        );
    }

    #[test]
    fn field_text_is_not_wikitext() {
        assert_eq!(
            note_text(&note(&[
                "&lt;$button&gt;Press&lt;/$button&gt; &amp;amp; <b>bold</b>",
                "see {{Plain note}} <<now>> <$list/> {{{[tag[x]]}}} `code`"
            ])),
            "&lt;$button&gt;Press&lt;/$button&gt; &amp;amp; <b>bold</b> :: see &#123;&#123;Plain note}} &lt;&lt;now>> &lt;$list/> &#123;&#123;&#123;[tag[x]]}}} &#96;code&#96; <!--srs:aloyw3v28-->"
        );
        assert_eq!(
            note_text(&note(&[
                "{{c1::std}} {{c}} {{contacts}}",
                "std::vector<br>a :: b"
            ])),
            "{{c1::std}} &#123;&#123;c}} &#123;&#123;contacts}} <!--srs:aloyw3v28-->\n\nstd::vector\n\na &#58;&#58; b"
        );
        assert_eq!(note_text(&note(&["a :: b"])), "a &#58;&#58; b");
        assert_eq!(
            note_title(&note(&["a &lt; b &amp;&amp; {c} `d`"])),
            "a < b && c `d`"
        );
    }

    #[test]
    fn only_a_cloze_field_keeps_braces() {
        let marker = "<!--srs:aloyw3v28-->";
        let extra = "&#123;&#123;c1::x||Plain note}}";
        assert_eq!(
            note_text(&note(&["{{c1::a}}", "{{c1::x||Plain note}}"])),
            format!("{{{{c1::a}}}} {marker}\n\n{extra}")
        );
        assert_eq!(
            note_text(&note(&["q", "{{c1::x||Plain note}}<br>b"])),
            format!("; q {marker}\n: {extra}\n: b")
        );
        // No card side can put `{{`, `||`, a widget or a macro together once the clozes are gone.
        assert_eq!(
            note_text(&note(&["{{c2::{}}{{c3::{N}}}} {{c2::<}}{{c3::$b <<}} {{c1::x|{{c2::y}}|N}}"])),
            format!("{{{{c2::&#123;}}}}{{{{c3::&#123;N}}}}}}}} {{{{c2::&lt;}}}}{{{{c3::&#36;b &lt;&lt;}}}} {{{{c1::x&#124;{{{{c2::y}}}}&#124;N}}}} {marker}")
        );
    }

    #[test]
    fn no_brace_survives_in_a_web_address_or_tag() {
        let text = note_text(&note(&[
            "{{c1::a}} {{c2::http://x.test/{}}{Plain note}} {{c2::<i =\"{}}{Plain note}}>",
        ]));
        assert_eq!(
            text,
            "{{c1::a}} {{c2::http://x.test/%7B}}&#123;Plain note}} {{c2::<i =\"&#123;}}&#123;Plain note}}> <!--srs:aloyw3v28-->"
        );
    }

    #[test]
    fn ampersands_stay_real_in_links() {
        assert_eq!(
            note_text(&note(&[
                "a &amp; https://x.test/?a=1&amp;b=2",
                "<a href=\"https://x.test/?a=1&amp;b=2\">l</a> <img src=\"i.png?x=1&amp;y=2\"> <!-- c -->"
            ])),
            "a &amp; https://x.test/?a=1&b=2 :: <a href=\"https://x.test/?a=1&b=2\">l</a> <img src=\"i.png?x=1&y=2\"> <!-- c --> <!--srs:aloyw3v28-->"
        );
    }
}
