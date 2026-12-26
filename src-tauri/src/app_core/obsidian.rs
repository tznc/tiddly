//! Obsidian vault compatibility: markdown + YAML frontmatter I/O, vault
//! detection, attachment (image/PDF) handling, and title<->path mapping for
//! vault-backed `WikiStore`s.
//!
//! `serde_yaml` is archived upstream (no new releases), but the frontmatter
//! handled here is always a shallow map of scalars/lists, so the risk is
//! low; `serde_norway` is a maintained drop-in fork if this ever needs to
//! move off it.

use std::{
    collections::HashSet,
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
    time::SystemTime,
};

use base64::{engine::general_purpose::STANDARD, Engine as _};
use chrono::{DateTime, Utc};
use serde_yaml::{Mapping, Value};

use super::{
    vfs::{created, write_atomic},
    AppResult,
};
use crate::TwFields;

const OBSIDIAN_MARKER_DIR: &str = ".obsidian";

/// Tiddler fields that are TW-internal bookkeeping and must never leak into
/// a note's visible YAML frontmatter block. `title` is the exception when the
/// path cannot give it back.
const BOOKKEEPING_FIELDS: [&str; 7] = [
    "title", "text", "bag", "revision", "type", "created", "modified",
];

/// A folder is treated as an Obsidian vault iff it has a `.obsidian/`
/// config directory — deterministic, no content sniffing, no false
/// positives on arbitrary markdown folders.
pub(crate) fn is_vault(root_dir: &Path) -> bool {
    root_dir.join(OBSIDIAN_MARKER_DIR).is_dir()
}

pub(crate) fn is_state_title(title: &str) -> bool {
    title.starts_with("$:/")
}

pub(crate) fn is_binary_type(type_: &str) -> bool {
    type_.starts_with("image/") || type_ == "application/pdf"
}

pub(crate) fn is_attachment_extension(ext: &str) -> Option<&'static str> {
    match ext.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "svg" => Some("image/svg+xml"),
        "webp" => Some("image/webp"),
        "pdf" => Some("application/pdf"),
        _ => None,
    }
}

fn format_tw_timestamp(time: SystemTime) -> String {
    let datetime: DateTime<Utc> = time.into();
    datetime.format("%Y%m%d%H%M%S%3f").to_string()
}

// ---------- Title <-> path mapping ----------

/// Filename-safe form of a title for a brand-new note (adapts the existing
/// `.tid` sanitizer — same illegal-char/reserved-name/truncation rules).
pub(crate) fn sanitize_note_filename(title: &str) -> String {
    super::sanitize_title_for_path(title)
}

/// Whether `path` has the name `allocate_md_path` gives `title`, so the front matter of that
/// file may hold the title: a file renamed outside the app takes its new name instead.
pub(crate) fn is_file_name_of(path: &Path, title: &str) -> bool {
    let Some(stem) = path.file_stem().and_then(|stem| stem.to_str()) else {
        return false;
    };
    stem.strip_prefix(&sanitize_note_filename(title))
        .is_some_and(|suffix| {
            suffix.is_empty()
                || suffix
                    .strip_prefix('_')
                    .is_some_and(|n| n.parse::<u32>().is_ok())
        })
}

/// Title for a note/attachment already on disk: basename by default (so
/// `[[Note Name]]` links in bodies resolve directly against tiddler
/// titles), folder-qualified as `"<parent>/<basename>"` on collision with an
/// already-claimed title.
pub(crate) fn title_from_path(
    vault_root: &Path,
    path: &Path,
    existing_titles: &HashSet<String>,
) -> String {
    let basename = path
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or("Untitled")
        .to_string();
    if !existing_titles.contains(&basename) {
        return basename;
    }

    let parent_name = path
        .parent()
        .and_then(|parent| parent.strip_prefix(vault_root).ok())
        .and_then(|rel| rel.file_name())
        .and_then(|name| name.to_str());
    if let Some(parent_name) = parent_name {
        let qualified = format!("{parent_name}/{basename}");
        if !existing_titles.contains(&qualified) {
            return qualified;
        }
    }

    // Extremely rare: even the folder-qualified title collides. Fall back
    // to the full vault-relative path (still extension-stripped).
    path.strip_prefix(vault_root)
        .ok()
        .map(|rel| rel.with_extension(""))
        .and_then(|rel| rel.to_str().map(str::to_string))
        .unwrap_or(basename)
}

/// Path for a brand-new note created in-app: lands at the vault root
/// (mirrors Obsidian's own "new note" default location), with numeric
/// suffix collision handling identical to the native `.tid` allocator.
pub(crate) fn allocate_md_path(
    vault_root: &Path,
    title: &str,
    in_use: &HashSet<PathBuf>,
) -> PathBuf {
    let base_name = sanitize_note_filename(title);
    let mut counter = 0_u32;
    loop {
        let suffix = if counter == 0 {
            String::new()
        } else {
            format!("_{counter}")
        };
        let candidate = vault_root.join(format!("{base_name}{suffix}.md"));
        if !candidate.exists() && !in_use.contains(&candidate) {
            return candidate;
        }
        counter += 1;
    }
}

// ---------- Frontmatter (.md notes) ----------

pub(crate) fn read_md_file(path: &Path) -> AppResult<TwFields> {
    let contents = fs::read_to_string(path).map_err(|error| error.to_string())?;
    let normalized = contents.replace("\r\n", "\n");
    let (frontmatter, body) = split_frontmatter(&normalized);

    let mut fields: TwFields = TwFields::new();
    if let Some(raw_yaml) = frontmatter {
        if let Ok(Value::Mapping(map)) = serde_yaml::from_str::<Value>(raw_yaml) {
            for (key, value) in map {
                let Value::String(key) = key else { continue };
                if key == "tags" {
                    if let Some(tags_field) = yaml_tags_to_tw_tags(&value) {
                        fields.insert("tags".to_string(), tags_field);
                    }
                    continue;
                }
                fields.insert(key, yaml_scalar_to_string(&value));
            }
        }
    }

    let metadata = fs::metadata(path).ok();
    if let Some(created) = created(path) {
        fields
            .entry("created".to_string())
            .or_insert_with(|| format_tw_timestamp(created));
    }
    if let Some(modified) = metadata.as_ref().and_then(|meta| meta.modified().ok()) {
        fields
            .entry("modified".to_string())
            .or_insert_with(|| format_tw_timestamp(modified));
    }

    fields.insert("text".to_string(), body.to_string());
    Ok(fields)
}

/// Saves a note. The front matter on disk stays as it is, except for the properties that changed.
pub(crate) fn write_md_file(path: &Path, fields: &TwFields) -> AppResult<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let disk = match fs::read_to_string(path) {
        Ok(contents) => contents,
        Err(error) if error.kind() == ErrorKind::NotFound => String::new(),
        Err(error) => return Err(error.to_string()),
    };

    // A title is kept only when the path cannot give it back (`Tree/Card 1`, `Trip: Japan`).
    let keeps_title =
        |name: &str, value: &str| name == "title" && !path.with_extension("").ends_with(value);
    let mut wanted = Mapping::new();
    for (name, value) in fields {
        if !keeps_title(name, value) && BOOKKEEPING_FIELDS.contains(&name.as_str()) {
            continue;
        }
        if value.is_empty() {
            continue;
        }
        let value = if name == "tags" {
            tw_tags_field_to_yaml(value)
        } else {
            Some(Value::String(value.clone()))
        };
        if let Some(value) = value {
            wanted.insert(Value::String(name.clone()), value);
        }
    }

    let normalized = disk.replace("\r\n", "\n");
    let (block, old) = match split_frontmatter(&normalized).0 {
        Some(yaml) => {
            let lines = yaml.matches('\n').count() + 3;
            let length = disk.split_inclusive('\n').take(lines).map(str::len).sum();
            (&disk[..length], Some((yaml, parse_mapping(yaml))))
        }
        None => ("", None),
    };
    let block = match old {
        Some((yaml, Some(old))) => {
            let title = fields.get("title").filter(|t| keeps_title("title", t));
            let changes = property_changes(&old, fields, title.is_some(), wanted);
            if changes.is_empty() {
                block.to_string()
            } else {
                let eol = if block.contains("\r\n") { "\r\n" } else { "\n" };
                let yaml = edit_frontmatter(yaml, old, &changes)?;
                if yaml.trim().is_empty() {
                    String::new()
                } else {
                    format!("---\n{yaml}---\n").replace('\n', eol)
                }
            }
        }
        // No front matter, or one that does not parse: that one stays, below any new one.
        _ if wanted.is_empty() => block.to_string(),
        _ => format!("---\n{}---\n{block}", to_yaml(wanted)?),
    };

    let body = fields.get("text").map(String::as_str).unwrap_or_default();
    let gap = if block.is_empty() || block.ends_with('\n') || body.is_empty() {
        ""
    } else {
        "\n"
    };
    let output = format!("{block}{gap}{body}");
    write_atomic(path, output.as_bytes()).map_err(|error| error.to_string())
}

/// One property to write: its new value (`None` removes it), and whether the old lines must stay
/// as a comment because the app never showed what they held.
type Change = (Value, Option<Value>, bool);

fn property_changes(
    old: &Mapping,
    fields: &TwFields,
    keeps_title: bool,
    mut wanted: Mapping,
) -> Vec<Change> {
    let mut changes = Vec::new();
    for (key, was) in old {
        let new = wanted.shift_remove(key);
        let Some(name) = key.as_str() else { continue };
        let incoming = fields.get(name);
        if name == "title" {
            // A title that only Obsidian uses is never removed.
            if keeps_title && incoming.is_some_and(|title| *title != yaml_scalar_to_string(was)) {
                changes.push((key.clone(), new, false));
            }
        } else if BOOKKEEPING_FIELDS.contains(&name) {
            continue;
        } else if name == "tags" {
            let tags = |field: Option<&String>| field.map(|f| parse_tw_tags_field(f));
            let shown = yaml_tags_to_tw_tags(was);
            if tags(shown.as_ref()) != tags(incoming).filter(|tags| !tags.is_empty()) {
                changes.push((key.clone(), new, shown.is_none() && !was.is_null()));
            }
        } else {
            let shown = yaml_scalar_to_string(was);
            match incoming {
                Some(value) if *value == shown => {}
                Some(value) => changes.push((key.clone(), Some(retype(was, value)), false)),
                None if shown.is_empty() => {}
                None => changes.push((key.clone(), None, false)),
            }
        }
    }
    changes.extend(wanted.into_iter().map(|(k, v)| (k, Some(v), false)));
    changes
}

/// A number, boolean, list or mapping stays one when the new text still reads as one.
fn retype(was: &Value, text: &str) -> Value {
    match (was, serde_yaml::from_str::<Value>(text)) {
        (Value::Number(_), Ok(new @ Value::Number(_)))
        | (Value::Bool(_), Ok(new @ Value::Bool(_)))
            if yaml_scalar_to_string(&new) == text =>
        {
            new
        }
        (Value::Sequence(_), Ok(new @ Value::Sequence(_)))
        | (Value::Mapping(_), Ok(new @ Value::Mapping(_))) => new,
        _ => Value::String(text.to_string()),
    }
}

fn parse_mapping(yaml: &str) -> Option<Mapping> {
    match serde_yaml::from_str::<Value>(yaml) {
        Ok(Value::Mapping(map)) => Some(map),
        Ok(Value::Null) => Some(Mapping::new()),
        _ => None,
    }
}

fn to_yaml(mapping: Mapping) -> AppResult<String> {
    serde_yaml::to_string(&mapping).map_err(|error| error.to_string())
}

/// Rewrites the lines of the changed properties only. Where that does not give the expected
/// properties (`{a: 1}` on one line, say), the old text stays as a comment above new YAML.
fn edit_frontmatter(yaml: &str, old: Mapping, changes: &[Change]) -> AppResult<String> {
    let lines: Vec<&str> = yaml.lines().collect();
    let is_gap = |line: &str| line.trim().is_empty() || line.starts_with('#');
    let starts_entry =
        |line: &str| !is_gap(line) && !line.starts_with(|c: char| c.is_whitespace() || c == '-');
    let commented =
        |lines: &[&str]| -> String { lines.iter().map(|line| format!("# {line}\n")).collect() };

    let mut expected = old;
    let mut pending: Vec<&Change> = changes.iter().collect();
    let mut output = String::new();
    let mut start = 0;
    while start < lines.len() {
        let next = (start + 1..lines.len())
            .find(|&i| starts_entry(lines[i]))
            .unwrap_or(lines.len());
        let mut end = next;
        while end > start + 1 && is_gap(lines[end - 1]) {
            end -= 1;
        }
        let entry = &lines[start..end];
        let change = parse_mapping(&entry.join("\n"))
            .filter(|map| map.len() == 1)
            .and_then(|map| pending.iter().position(|(key, ..)| map.contains_key(key)));
        match change.map(|i| pending.remove(i)) {
            Some((key, new, keep)) => {
                if *keep || entry.iter().any(|line| line.contains('#')) {
                    output += &commented(entry);
                }
                if let Some(new) = new {
                    output += &to_yaml(Mapping::from_iter([(key.clone(), new.clone())]))?;
                }
            }
            None => entry.iter().for_each(|line| output += &format!("{line}\n")),
        }
        lines[end..next]
            .iter()
            .for_each(|line| output += &format!("{line}\n"));
        start = next;
    }
    for (key, new, _) in pending {
        if let Some(new) = new {
            output += &to_yaml(Mapping::from_iter([(key.clone(), new.clone())]))?;
        }
    }

    for (key, new, _) in changes {
        match new {
            Some(new) => expected.insert(key.clone(), new.clone()),
            None => expected.shift_remove(key),
        };
    }
    if parse_mapping(&output).as_ref() == Some(&expected) {
        return Ok(output);
    }
    Ok(commented(&lines) + &to_yaml(expected)?)
}

fn split_frontmatter(normalized: &str) -> (Option<&str>, &str) {
    let Some(after_marker) = normalized.strip_prefix("---\n") else {
        return (None, normalized);
    };
    if let Some(end) = after_marker.find("\n---\n") {
        return (Some(&after_marker[..end]), &after_marker[end + 5..]);
    }
    if let Some(stripped) = after_marker.strip_suffix("\n---") {
        return (Some(stripped), "");
    }
    (None, normalized)
}

fn yaml_scalar_to_string(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => b.to_string(),
        Value::Null => String::new(),
        other => serde_yaml::to_string(other)
            .unwrap_or_default()
            .trim()
            .to_string(),
    }
}

fn yaml_tags_to_tw_tags(value: &Value) -> Option<String> {
    let raw_tags: Vec<String> = match value {
        Value::Sequence(items) => items
            .iter()
            .map(yaml_scalar_to_string)
            .filter(|s| !s.is_empty())
            .collect(),
        Value::Number(n) => vec![n.to_string()],
        Value::String(s) => s
            .split(|c: char| c == ',' || c.is_whitespace())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .collect(),
        _ => return None,
    };
    if raw_tags.is_empty() {
        return None;
    }
    Some(tw_tags_field_from_list(&raw_tags))
}

fn tw_tags_field_from_list(tags: &[String]) -> String {
    tags.iter()
        .map(|tag| {
            if tag.chars().any(char::is_whitespace) {
                format!("[[{tag}]]")
            } else {
                tag.clone()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn tw_tags_field_to_yaml(field: &str) -> Option<Value> {
    let tags = parse_tw_tags_field(field);
    if tags.is_empty() {
        return None;
    }
    Some(Value::Sequence(
        tags.into_iter().map(Value::String).collect(),
    ))
}

/// Parses TW's space-separated tags field, honoring `[[tag with spaces]]`
/// bracket groups (unlike `graph.rs`'s simpler `parse_tag_list`, which only
/// needs a best-effort scan for link indexing).
pub(super) fn parse_tw_tags_field(field: &str) -> Vec<String> {
    let mut tags = Vec::new();
    let mut rest = field;
    loop {
        rest = rest.trim_start();
        if rest.is_empty() {
            break;
        }
        if let Some(after_open) = rest.strip_prefix("[[") {
            if let Some(end) = after_open.find("]]") {
                let tag = after_open[..end].trim();
                if !tag.is_empty() {
                    tags.push(tag.to_string());
                }
                rest = &after_open[end + 2..];
                continue;
            }
        }
        let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
        let (tag, remainder) = rest.split_at(end);
        if !tag.is_empty() {
            tags.push(tag.to_string());
        }
        rest = remainder;
    }
    tags
}

// ---------- Attachments (images, PDFs) ----------

pub(crate) fn read_attachment_file(path: &Path, mime: &str) -> AppResult<TwFields> {
    let bytes = fs::read(path).map_err(|error| error.to_string())?;
    let mut fields = TwFields::new();
    fields.insert("type".to_string(), mime.to_string());
    fields.insert("text".to_string(), STANDARD.encode(bytes));

    let metadata = fs::metadata(path).ok();
    if let Some(created) = created(path) {
        fields.insert("created".to_string(), format_tw_timestamp(created));
    }
    if let Some(modified) = metadata.as_ref().and_then(|meta| meta.modified().ok()) {
        fields.insert("modified".to_string(), format_tw_timestamp(modified));
    }
    Ok(fields)
}

pub(crate) fn write_attachment_file(path: &Path, fields: &TwFields) -> AppResult<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let encoded = fields.get("text").cloned().unwrap_or_default();
    let bytes = STANDARD
        .decode(encoded.as_bytes())
        .map_err(|error| error.to_string())?;
    write_atomic(path, &bytes).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fields<const N: usize>(pairs: [(&str, &str); N]) -> TwFields {
        pairs
            .into_iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    #[test]
    fn is_vault_requires_obsidian_dir() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!is_vault(dir.path()));
        fs::create_dir_all(dir.path().join(".obsidian")).unwrap();
        assert!(is_vault(dir.path()));
    }

    #[test]
    fn frontmatter_round_trip_preserves_custom_fields_and_title() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Note.md");
        fs::write(
            &path,
            "---\ntitle: Ignored Cosmetic Title\ntags: [alpha, beta gamma]\nstatus: draft\n---\nHello [[World]].",
        )
        .unwrap();

        let read = read_md_file(&path).unwrap();
        assert_eq!(read.get("status").map(String::as_str), Some("draft"));
        // `reload_vault` decides whether it names the tiddler.
        assert_eq!(
            read.get("title").map(String::as_str),
            Some("Ignored Cosmetic Title")
        );
        assert_eq!(
            read.get("text").map(String::as_str),
            Some("Hello [[World]].")
        );
        assert_eq!(
            read.get("tags").map(String::as_str),
            Some("alpha [[beta gamma]]")
        );

        // Now simulate save_tiddler stamping title/type/etc. before write-back.
        let mut to_write = read.clone();
        to_write.insert("title".to_string(), "Note".to_string());
        to_write.insert("type".to_string(), "text/x-markdown".to_string());
        to_write.insert("revision".to_string(), "2".to_string());
        write_md_file(&path, &to_write).unwrap();

        let rewritten = fs::read_to_string(&path).unwrap();
        assert!(
            rewritten.contains("title: Ignored Cosmetic Title"),
            "the user's title stays as written"
        );
        assert!(!rewritten.contains("revision:"));
        assert!(rewritten.contains("status: draft"));
        assert!(rewritten.ends_with("Hello [[World]]."));

        let reread = read_md_file(&path).unwrap();
        assert_eq!(reread.get("status").map(String::as_str), Some("draft"));
        assert_eq!(
            reread.get("tags").map(String::as_str),
            Some("alpha [[beta gamma]]")
        );
    }

    #[test]
    fn frontmatter_tags_string_form_is_supported() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Note.md");
        fs::write(&path, "---\ntags: alpha, beta\n---\nBody text.").unwrap();
        let read = read_md_file(&path).unwrap();
        assert_eq!(read.get("tags").map(String::as_str), Some("alpha beta"));
    }

    #[test]
    fn note_without_frontmatter_stays_frontmatter_free() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Plain.md");
        fs::write(&path, "Just a plain note.").unwrap();

        let read = read_md_file(&path).unwrap();
        assert_eq!(
            read.get("text").map(String::as_str),
            Some("Just a plain note.")
        );

        let mut to_write = fields([
            ("title", "Plain"),
            ("text", "Just a plain note."),
            ("type", "text/x-markdown"),
        ]);
        to_write.remove("title");
        to_write.insert("title".to_string(), "Plain".to_string());
        write_md_file(&path, &to_write).unwrap();

        let rewritten = fs::read_to_string(&path).unwrap();
        assert_eq!(rewritten, "Just a plain note.");
    }

    #[test]
    fn title_from_path_disambiguates_on_collision() {
        let dir = tempfile::tempdir().unwrap();
        let work = dir.path().join("Work").join("Ideas.md");
        let personal = dir.path().join("Personal").join("Ideas.md");

        let mut existing = HashSet::new();
        let first = title_from_path(dir.path(), &work, &existing);
        assert_eq!(first, "Ideas");
        existing.insert(first);

        let second = title_from_path(dir.path(), &personal, &existing);
        assert_eq!(second, "Personal/Ideas");
    }

    #[test]
    fn allocate_md_path_lands_at_vault_root_with_suffix_on_collision() {
        let dir = tempfile::tempdir().unwrap();
        let first = allocate_md_path(dir.path(), "My Note", &HashSet::new());
        assert_eq!(first, dir.path().join("My Note.md"));
        fs::write(&first, "x").unwrap();

        let second = allocate_md_path(dir.path(), "My Note", &HashSet::new());
        assert_eq!(second, dir.path().join("My Note_1.md"));
    }

    #[test]
    fn attachment_round_trips_bytes_identically() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("pixel.png");
        let original_bytes = vec![0u8, 1, 2, 3, 255, 254, 253];
        fs::write(&path, &original_bytes).unwrap();

        let read = read_attachment_file(&path, "image/png").unwrap();
        assert_eq!(read.get("type").map(String::as_str), Some("image/png"));

        let out_path = dir.path().join("pixel_out.png");
        write_attachment_file(&out_path, &read).unwrap();
        let round_tripped = fs::read(&out_path).unwrap();
        assert_eq!(round_tripped, original_bytes);
    }

    #[test]
    fn mime_table_and_binary_type_checks() {
        assert_eq!(is_attachment_extension("PNG"), Some("image/png"));
        assert_eq!(is_attachment_extension("jpeg"), Some("image/jpeg"));
        assert_eq!(is_attachment_extension("pdf"), Some("application/pdf"));
        assert_eq!(is_attachment_extension("canvas"), None);
        assert!(is_binary_type("image/png"));
        assert!(is_binary_type("application/pdf"));
        assert!(!is_binary_type("text/x-markdown"));
    }

    #[test]
    fn is_state_title_matches_dollar_colon_prefix() {
        assert!(is_state_title("$:/StoryList"));
        assert!(!is_state_title("GettingStarted"));
    }
}
