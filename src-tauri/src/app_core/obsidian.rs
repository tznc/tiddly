//! Obsidian vault compatibility: markdown + YAML frontmatter I/O, vault
//! detection, attachment (image/PDF) handling, and title<->path mapping for
//! vault-backed `WikiStore`s.
//!
//! `serde_yaml` is archived upstream (no new releases), but the frontmatter
//! handled here is always a shallow map of scalars/lists, so the risk is
//! low; `serde_norway` is a maintained drop-in fork if this ever needs to
//! move off it.

use std::{
    collections::{HashMap, HashSet},
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
    time::SystemTime,
};

use base64::{engine::general_purpose::STANDARD, Engine as _};
use chrono::{DateTime, Local, NaiveDate, NaiveDateTime, TimeZone, Utc};
use serde_yaml::{Mapping, Value};

use super::{
    line_breaks, meta_path, parse_tid_content,
    vfs::{created, write_atomic},
    AppResult,
};
use crate::TwFields;

const OBSIDIAN_MARKER_DIR: &str = ".obsidian";
const SVG: &str = "image/svg+xml";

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
        "svg" => Some(SVG),
        "webp" => Some("image/webp"),
        "pdf" => Some("application/pdf"),
        _ => None,
    }
}

fn format_tw_timestamp(time: SystemTime) -> String {
    let datetime: DateTime<Utc> = time.into();
    datetime.format("%Y%m%d%H%M%S%3f").to_string()
}

/// Gives a note the dates its properties state, in TiddlyWiki's form, else those of its file.
pub(super) fn set_dates(fields: &mut TwFields, path: &Path) {
    let modified = fs::metadata(path).and_then(|meta| meta.modified()).ok();
    for (name, of_file) in [("created", created(path)), ("modified", modified)] {
        let stated = fields.get(name).and_then(|text| read_date(text.trim()));
        if let Some(date) = stated.or_else(|| of_file.map(format_tw_timestamp)) {
            fields.insert(name.to_string(), date);
        }
    }
}

/// A TiddlyWiki date as it is, or an ISO one. Without a time zone it is in the local one.
fn read_date(text: &str) -> Option<String> {
    if text.len() >= 8 && text.bytes().all(|byte| byte.is_ascii_digit()) {
        return Some(text.to_string());
    }
    let zoned = || {
        DateTime::parse_from_rfc3339(text)
            .or_else(|_| DateTime::parse_from_str(text, "%Y-%m-%d %H:%M:%S %z"))
            .ok()
    };
    let local = || {
        let spaced = text.replacen('T', " ", 1);
        ["%Y-%m-%d %H:%M:%S%.f", "%Y-%m-%d %H:%M"]
            .iter()
            .find_map(|format| NaiveDateTime::parse_from_str(&spaced, format).ok())
            .or_else(|| text.parse::<NaiveDate>().ok()?.and_hms_opt(0, 0, 0))
            .and_then(|time| Local.from_local_datetime(&time).earliest())
    };
    let date = zoned()
        .map(|date| date.to_utc())
        .or_else(|| local().map(|date| date.to_utc()))?;
    Some(format_tw_timestamp(date.into()))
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
    taken: &dyn Fn(&Path) -> bool,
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
        if !taken(&candidate) {
            return candidate;
        }
        counter += 1;
    }
}

// ---------- Frontmatter (.md notes) ----------

pub(crate) fn read_md_file(
    path: &Path,
    heads: &mut HashMap<PathBuf, String>,
) -> AppResult<TwFields> {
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
                let text = field_text(&key, &value);
                fields.insert(key, text);
            }
        }
    }

    set_dates(&mut fields, path);

    let head = &normalized[..normalized.len() - body.len()];
    heads.insert(path.to_path_buf(), head.to_string());
    fields.insert("text".to_string(), body.to_string());
    Ok(fields)
}

/// Saves `head`, the front matter the store last read or wrote, edited, then the body as sent.
pub(crate) fn write_md_file(path: &Path, fields: &TwFields, head: &mut String) -> AppResult<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    // A title is kept only when the path cannot give it back (`Tree/Card 1`, `Trip: Japan`).
    let keeps_title =
        |name: &str, value: &str| name == "title" && !path.with_extension("").ends_with(value);
    let mut mapping = Mapping::new();
    for (name, value) in fields {
        if !keeps_title(name, value) && BOOKKEEPING_FIELDS.contains(&name.as_str()) {
            continue;
        }
        if value.is_empty() {
            continue;
        }
        if name == "tags" {
            if let Some(tags_value) = tw_tags_field_to_yaml(value) {
                mapping.insert(Value::String("tags".to_string()), tags_value);
            }
            continue;
        }
        mapping.insert(Value::String(name.clone()), Value::String(value.clone()));
    }

    let body = fields.get("text").cloned().unwrap_or_default();
    let block = match split_frontmatter(head).0 {
        Some(yaml) => {
            let old = parse_mapping(yaml).unwrap_or_default();
            let changes = property_changes(&old, fields, mapping);
            if changes.is_empty() {
                head.clone()
            } else {
                match edit_frontmatter(yaml, old, &changes)? {
                    yaml if yaml.trim().is_empty() => String::new(),
                    yaml => format!("---\n{yaml}---\n"),
                }
            }
        }
        None if mapping.is_empty() => String::new(),
        None => format!("---\n{}---\n", to_yaml(&mapping)?),
    };

    let gap = if block.is_empty() || block.ends_with('\n') || body.is_empty() {
        ""
    } else {
        "\n"
    };
    write_like(path, format!("{block}{gap}{body}"))?;
    *head = block;
    Ok(())
}

/// Writes `text` with the line endings the file has now.
pub(super) fn write_like(path: &Path, mut text: String) -> AppResult<()> {
    if fs::read_to_string(path).is_ok_and(|disk| disk.contains("\r\n")) {
        text = text.replace("\r\n", "\n").replace('\n', "\r\n");
    }
    write_atomic(path, text.as_bytes()).map_err(|error| error.to_string())
}

/// A key, its new value (`None` removes it), and whether to keep old lines the app never showed.
type Change = (Value, Option<Value>, bool);

fn property_changes(old: &Mapping, fields: &TwFields, mut wanted: Mapping) -> Vec<Change> {
    let mut changes = Vec::new();
    for (key, was) in old {
        let new = wanted.shift_remove(key);
        let Some(name) = key.as_str() else { continue };
        let incoming = fields.get(name);
        if name == "title" {
            // A title that only Obsidian uses is never removed.
            if new.is_some() && incoming != Some(&yaml_scalar_to_string(was)) {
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
            let shown = field_text(name, was);
            let same = |v: &str| v == shown || name == "list" && titles(v) == titles(&shown);
            match incoming {
                Some(value) if same(value) => {}
                Some(value) if name == "list" && was.is_sequence() => {
                    let items = titles(value).into_iter().map(Value::String).collect();
                    changes.push((key.clone(), Some(Value::Sequence(items)), false));
                }
                Some(value) => changes.push((key.clone(), Some(retype(was, value)), false)),
                None if shown.is_empty() => {}
                None => changes.push((key.clone(), None, false)),
            }
        }
    }
    changes.extend(wanted.into_iter().map(|(k, v)| (k, Some(v), false)));
    changes
}

/// A number, boolean, list or mapping stays one only when the text is how one reads.
fn retype(was: &Value, text: &str) -> Value {
    match serde_yaml::from_str::<Value>(text) {
        Ok(new)
            if std::mem::discriminant(&new) == std::mem::discriminant(was)
                && yaml_scalar_to_string(&new) == text =>
        {
            new
        }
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

/// YAML that does not read back as `mapping` is never written: the save fails instead.
fn to_yaml(mapping: &Mapping) -> AppResult<String> {
    let yaml = serde_yaml::to_string(mapping).map_err(|error| error.to_string())?;
    if parse_mapping(&yaml).as_ref() == Some(mapping) {
        Ok(yaml)
    } else {
        Err("Cannot write these properties as YAML; the file is unchanged.".to_string())
    }
}

/// The comments in one entry: each `#` that YAML reads as one, unlike one in a value or URL.
fn comments<'a>(entry: &[&'a str]) -> Vec<&'a str> {
    let value = parse_mapping(&entry.join("\n"));
    let comment = |(index, line): (usize, &&'a str)| {
        let (at, _) = line.match_indices('#').find(|&(at, _)| {
            let mut cut = entry.to_vec();
            cut[index] = &line[..at];
            parse_mapping(&cut.join("\n")) == value
        })?;
        Some(&line[at..])
    };
    entry.iter().enumerate().filter_map(comment).collect()
}

/// Rewrites the changed lines only; if that fails (`{a: 1}`), comments out the old block instead.
fn edit_frontmatter(yaml: &str, old: Mapping, changes: &[Change]) -> AppResult<String> {
    let lines: Vec<&str> = yaml.lines().collect();
    let is_gap = |line: &str| line.trim().is_empty() || line.starts_with('#');
    let starts_entry = |line: &str| {
        let item = line == "-" || line.starts_with("- ");
        !is_gap(line) && !line.starts_with(char::is_whitespace) && !item
    };
    // Inside a comment, a character that YAML takes for a line break would end it.
    let one_line = |text: &str| text.replace(['\r', '\u{85}', '\u{2028}', '\u{2029}'], " ");
    let commented = |lines: &[&str]| -> String {
        lines
            .iter()
            .map(|line| format!("# {}\n", one_line(line)))
            .collect()
    };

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
        let mut kept = start;
        let change = parse_mapping(&entry.join("\n"))
            .filter(|map| map.len() == 1)
            .and_then(|map| pending.iter().position(|(key, ..)| map.contains_key(key)));
        if let Some((key, new, keep)) = change.map(|i| pending.remove(i)) {
            if *keep {
                output += &commented(entry);
            } else {
                for comment in comments(entry) {
                    output += &format!("{}\n", one_line(comment));
                }
            }
            if let Some(new) = new {
                output += &to_yaml(&Mapping::from_iter([(key.clone(), new.clone())]))?;
            }
            kept = end;
        }
        lines[kept..next]
            .iter()
            .for_each(|line| output += &format!("{line}\n"));
        start = next;
    }
    for (key, new, _) in pending {
        if let Some(new) = new {
            output += &to_yaml(&Mapping::from_iter([(key.clone(), new.clone())]))?;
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
    Ok(commented(&lines) + &to_yaml(&expected)?)
}

/// Only a mapping or nothing is front matter; other blocks stay in the body, where no save drops them.
/// The YAML keeps its last newline, which is part of a block scalar's value.
fn split_frontmatter(normalized: &str) -> (Option<&str>, &str) {
    let Some(after_marker) = normalized.strip_prefix("---\n") else {
        return (None, normalized);
    };
    let (yaml, body) = match after_marker.find("\n---\n") {
        Some(end) => (Some(&after_marker[..=end]), &after_marker[end + 5..]),
        None => (after_marker.strip_suffix("---"), ""),
    };
    match yaml {
        Some(text) if text.ends_with('\n') && parse_mapping(text).is_some() => (yaml, body),
        _ => (None, normalized),
    }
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

/// The field a property loads as. TiddlyWiki reads `list` as titles, so a YAML list loads as such.
fn field_text(key: &str, value: &Value) -> String {
    match value {
        Value::Sequence(_) if key == "list" => yaml_tags_to_tw_tags(value).unwrap_or_default(),
        _ => yaml_scalar_to_string(value),
    }
}

/// The titles TiddlyWiki reads from a `list` field: it drops repeats and may rewrite the text.
pub(super) fn titles(field: &str) -> Vec<String> {
    let mut titles = parse_tw_tags_field(field);
    let mut seen = HashSet::new();
    titles.retain(|title| seen.insert(title.clone()));
    titles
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

pub(crate) fn tw_tags_field_from_list(tags: &[String]) -> String {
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
pub(crate) fn parse_tw_tags_field(field: &str) -> Vec<String> {
    let mut tags = Vec::new();
    let mut rest = field;
    loop {
        rest = rest.trim_start();
        if rest.is_empty() {
            break;
        }
        if let Some(after_open) = rest.strip_prefix("[[") {
            // As in TiddlyWiki, only `]]` before a space or the end closes a tag, so `x [y]` can be one.
            let closes = |at: usize| {
                let next = after_open[at + 2..].chars().next();
                next.is_none_or(char::is_whitespace)
            };
            let mut ends = (0..after_open.len()).filter(|&at| after_open[at..].starts_with("]]"));
            if let Some(end) = ends.find(|&at| closes(at)) {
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

/// The file name for a new attachment, in two parts: the title, without the extension if it ends
/// in the right one, and the extension. None for a type that is not read back from its own file.
pub(super) fn attachment_name<'a>(title: &'a str, type_: &str) -> Option<(&'a str, &'a str)> {
    let fits = |extension: &str| is_attachment_extension(extension) == Some(type_);
    match title.rsplit_once('.') {
        Some((name, extension)) if !name.is_empty() && fits(extension) => Some((name, extension)),
        _ => ["png", "jpg", "gif", "svg", "webp", "pdf"]
            .into_iter()
            .find(|extension| fits(extension))
            .map(|extension| (title, extension)),
    }
}

/// Whether the app gave `path` its name for `title`. A file renamed outside the app takes its
/// new name instead.
fn is_attachment_of(path: &Path, title: &str) -> bool {
    path.extension()
        .and_then(|extension| is_attachment_extension(extension.to_str()?))
        .and_then(|type_| attachment_name(title, type_))
        .is_some_and(|(name, _)| is_file_name_of(path, name))
}

/// The title that `.meta` states for an attachment, unless another tiddler has it.
pub(super) fn stated_title(
    fields: &TwFields,
    path: &Path,
    taken: &HashSet<String>,
) -> Option<String> {
    let title = fields.get("title")?;
    let usable = !taken.contains(title) && !is_state_title(title) && is_attachment_of(path, title);
    usable.then(|| title.clone())
}

pub(crate) fn read_attachment_file(path: &Path, mime: &str) -> AppResult<TwFields> {
    let bytes = fs::read(path).map_err(|error| error.to_string())?;
    let mut fields = TwFields::new();
    fields.insert("type".to_string(), mime.to_string());
    // TiddlyWiki keeps SVG as text.
    let text = match String::from_utf8(bytes) {
        Ok(svg) if mime == SVG => svg,
        Ok(text) => STANDARD.encode(text),
        Err(error) => STANDARD.encode(error.into_bytes()),
    };
    fields.insert("text".to_string(), text);

    let metadata = fs::metadata(path).ok();
    if let Some(created) = created(path) {
        fields.insert("created".to_string(), format_tw_timestamp(created));
    }
    if let Some(modified) = metadata.as_ref().and_then(|meta| meta.modified().ok()) {
        fields.insert("modified".to_string(), format_tw_timestamp(modified));
    }
    fields.extend(
        read_meta(path)?
            .into_iter()
            .filter(|(name, _)| is_own(name) || name == "title"),
    );
    Ok(fields)
}

/// Whether an attachment's own file cannot give this field back, as with `tags`.
fn is_own(name: &str) -> bool {
    !BOOKKEEPING_FIELDS.contains(&name)
}

fn read_meta(path: &Path) -> AppResult<TwFields> {
    let meta = meta_path(path);
    match fs::read_to_string(&meta) {
        Ok(text) => {
            let mut fields = parse_tid_content(&text);
            fields.remove("text");
            Ok(fields)
        }
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(TwFields::new()),
        Err(error) => Err(format!("{}: {error}", meta.display())),
    }
}

/// Saves the fields an image or PDF cannot hold beside it, in `<file>.meta`, as for a drawing.
/// A file without such fields gets none.
fn write_meta(path: &Path, fields: &TwFields) -> AppResult<()> {
    let old = read_meta(path)?;
    let mut new = old.clone();
    new.retain(|name, value| !is_own(name) && !(name == "title" && is_attachment_of(path, value)));
    if let Some(title) = fields.get("title") {
        let is_file_stem = path.file_stem().is_some_and(|stem| stem == title.as_str());
        if !is_file_stem && is_attachment_of(path, title) {
            new.insert("title".to_string(), title.clone());
        }
    }
    let own = fields
        .iter()
        .filter(|(name, value)| is_own(name) && !value.is_empty());
    new.extend(own.map(|(name, value)| (name.clone(), value.clone())));
    if new == old {
        return Ok(());
    }
    let meta = meta_path(path);
    if new.is_empty() {
        return fs::remove_file(&meta).map_err(|error| error.to_string());
    }
    let lines: String = line_breaks::fold(&new, &[])
        .iter()
        .map(|(name, value)| format!("{name}: {value}\n"))
        .collect();
    write_atomic(&meta, lines.as_bytes()).map_err(|error| error.to_string())
}

pub(crate) fn write_attachment_file(path: &Path, fields: &TwFields) -> AppResult<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let encoded = fields.get("text").cloned().unwrap_or_default();
    let bytes = match STANDARD.decode(encoded.as_bytes()) {
        Ok(bytes) => bytes,
        Err(_) if fields.get("type").is_some_and(|type_| type_ == SVG) => encoded.into_bytes(),
        Err(error) => return Err(error.to_string()),
    };
    write_meta(path, fields)?;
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
    fn frontmatter_round_trip_preserves_custom_fields_and_drops_title() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Note.md");
        fs::write(
            &path,
            "---\ntitle: Ignored Cosmetic Title\ntags: [alpha, beta gamma]\nstatus: draft\n---\nHello [[World]].",
        )
        .unwrap();

        let read = read_md_file(&path, &mut Default::default()).unwrap();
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
        write_md_file(&path, &to_write, &mut String::new()).unwrap();

        let rewritten = fs::read_to_string(&path).unwrap();
        assert!(
            !rewritten.contains("title:"),
            "bookkeeping title must never be re-emitted"
        );
        assert!(!rewritten.contains("revision:"));
        assert!(rewritten.contains("status: draft"));
        assert!(rewritten.ends_with("Hello [[World]]."));

        let reread = read_md_file(&path, &mut Default::default()).unwrap();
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
        let read = read_md_file(&path, &mut Default::default()).unwrap();
        assert_eq!(read.get("tags").map(String::as_str), Some("alpha beta"));
    }

    #[test]
    fn note_without_frontmatter_stays_frontmatter_free() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Plain.md");
        fs::write(&path, "Just a plain note.").unwrap();

        let read = read_md_file(&path, &mut Default::default()).unwrap();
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
        write_md_file(&path, &to_write, &mut String::new()).unwrap();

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
        let first = allocate_md_path(dir.path(), "My Note", &Path::exists);
        assert_eq!(first, dir.path().join("My Note.md"));
        fs::write(&first, "x").unwrap();

        let second = allocate_md_path(dir.path(), "My Note", &Path::exists);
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
