//! `.org` files as tiddlers in a Native wiki. One file is one tiddler of type
//! `text/x-org` whose `text` is the file exactly as it is on disk. The other fields are
//! derived from the file (`#+TITLE`, `#+FILETAGS`, `#+DATE`, the top property drawer, a
//! denote file name), and a field edit becomes a patch of just the matching line.

use std::collections::{hash_map::DefaultHasher, BTreeSet};
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use chrono::{DateTime, NaiveDateTime, Utc};

use super::moves::{PATH_FIELD, RENAMED_FROM};
use super::{add_date, parse, set_file_property, set_keyword, Timestamp};
use crate::app_core::{
    line_breaks::{self, FOLDED_FIELD},
    markdown::write_atomic,
    obsidian::{parse_tw_tags_field, tw_tags_field_from_list},
    AppResult, StoredTiddler, WikiFormat, WikiStore,
};
use crate::TwFields;

pub(crate) const ORG_TYPE: &str = "text/x-org";
pub(crate) const EXTENSION: &str = "org";
const CONFLICT_MARK: &str = ".conflict-";
/// The drawer property that keeps the exact tags when `#+FILETAGS` cannot, as JSON.
const TAGS_PROPERTY: &str = "tiddly-tags";

/// Fields that come from the file or the store, never from drawer properties.
const RESERVED: &[&str] = &[
    "title",
    "text",
    "type",
    "tags",
    "created",
    "modified",
    "revision",
    "bag",
    "identifier",
    // The window stamps these on every edit; they are not part of the note.
    "creator",
    "modifier",
    PATH_FIELD,
    RENAMED_FROM,
    TAGS_PROPERTY,
];

/// Org property names cannot hold spaces, so a field name's spaces are written this way.
const SPACE: &str = "%20";

/// Hash of the file as last read or written; writes compare it, never the (coarse) mtime.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct FileStamp {
    hash: u64,
}

impl FileStamp {
    fn new(text: &str) -> Self {
        let mut hasher = DefaultHasher::new();
        text.hash(&mut hasher);
        Self {
            hash: hasher.finish(),
        }
    }

    fn changed(&self, text: &str) -> bool {
        *self != Self::new(text)
    }
}

fn mtime(path: &Path) -> Option<SystemTime> {
    fs::metadata(path).and_then(|meta| meta.modified()).ok()
}

/// Whether `path` has the name [`keep_copy`] gives a copy, `<name>.conflict-<time>[-<count>]`.
fn is_conflict_copy(path: &Path) -> bool {
    let stem = path.file_stem().and_then(|stem| stem.to_str());
    let Some((_, end)) = stem.and_then(|stem| stem.rsplit_once(CONFLICT_MARK)) else {
        return false;
    };
    let (time, count) = end.split_once('-').unwrap_or((end, "1"));
    // [`keep_copy`] writes the time in the form of a denote identifier.
    is_denote_id(time) && count.parse::<u32>().is_ok()
}

/// An `.org` file, other than a conflict copy this store wrote.
pub(crate) fn is_org_path(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case(EXTENSION))
        && !is_conflict_copy(path)
}

/// Emacs lock files (`.#name`), auto-save files (`#name#`) and backups (`name~`).
pub(crate) fn is_side_file(path: &Path) -> bool {
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or_default();
    name.starts_with(".#")
        || (name.len() > 1 && name.starts_with('#') && name.ends_with('#'))
        || name.ends_with('~')
}

/// Whether a tiddler belongs in a `.org` file: a non-system tiddler of type `text/x-org`.
pub(crate) fn wants_org_file(title: &str, fields: &TwFields) -> bool {
    !title.starts_with("$:/")
        && !fields.contains_key("plugin-type")
        // `#+TITLE` is one line, and only a `.tid` file can fold a title.
        && !fields.get("title").is_some_and(|title| title.contains(['\n', '\r']))
        && fields.get("type").map(String::as_str) == Some(ORG_TYPE)
}

fn tw_time(ts: &Timestamp) -> String {
    let (hour, minute) = ts.time.unwrap_or((0, 0));
    format!("{}{hour:02}{minute:02}00000", ts.date.format("%Y%m%d"))
}

fn tw_time_of(time: SystemTime) -> String {
    DateTime::<Utc>::from(time)
        .format("%Y%m%d%H%M%S%3f")
        .to_string()
}

/// Whether the file says when it was created, in a form Tiddly reads or not.
fn states_date(text: &str) -> bool {
    let doc = parse(text);
    doc.keyword("date").is_some()
        || doc
            .drawer
            .is_some_and(|drawer| drawer.get("created").is_some())
}

/// `text` with the `created` field as a `#+DATE` line, in UTC as [`derive_fields`] reads it.
/// Without the line `created` is the file's modification time, which every edit moves.
fn keep_created(text: String, created: Option<&String>) -> String {
    let edit = created
        .and_then(|created| NaiveDateTime::parse_from_str(created.get(..12)?, "%Y%m%d%H%M").ok())
        .and_then(|at| {
            let date = at.format("[%Y-%m-%d %a %H:%M]").to_string();
            add_date(&text, &parse(&text), &date)
        });
    match edit {
        Some(edit) => edit.apply(&text),
        None => text,
    }
}

/// Title and keywords from a denote file name, `20220610T043241--title-words__kw1_kw2`.
fn denote_name(stem: &str) -> Option<(String, Vec<String>)> {
    let (id, rest) = stem.split_once("--")?;
    if !is_denote_id(id) {
        return None;
    }
    let (title, keywords) = rest.split_once("__").unwrap_or((rest, ""));
    let keywords = keywords
        .split('_')
        .filter(|keyword| !keyword.is_empty())
        .map(String::from)
        .collect();
    Some((title.replace('-', " "), keywords))
}

/// A denote identifier, `20220610T043241`.
pub(super) fn is_denote_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    bytes.len() == 15
        && bytes[8] == b'T'
        && id.chars().filter(|c| *c != 'T').all(|c| c.is_ascii_digit())
}

/// A tag as `#+FILETAGS` can hold it.
fn org_tag(tag: &str) -> String {
    tag.replace(|c: char| c == ':' || c.is_whitespace(), "_")
}

/// The tags of all `#+FILETAGS` lines, `None` when there is no such line. The lines decide which
/// tags there are, so an outside edit wins; [`TAGS_PROPERTY`] only restores how they are spelled.
fn file_tags(doc: &super::OrgDoc) -> Option<Vec<String>> {
    let mut lines = doc
        .keywords
        .iter()
        .filter(|keyword| keyword.key.eq_ignore_ascii_case("filetags"))
        .peekable();
    lines.peek()?;
    let property = doc
        .drawer
        .as_ref()
        .and_then(|drawer| drawer.get(TAGS_PROPERTY));
    let mut exact: Vec<String> = property
        .and_then(|property| serde_json::from_str(&property.value).ok())
        .unwrap_or_default();
    let mut tags = Vec::new();
    let split = lines.flat_map(|line| line.value.split(|c: char| c == ':' || c.is_whitespace()));
    for tag in split.filter(|tag| !tag.is_empty()) {
        let tag = match exact.iter().position(|exact| org_tag(exact) == tag) {
            Some(at) => exact.remove(at),
            None => tag.to_string(),
        };
        if !tags.contains(&tag) {
            tags.push(tag);
        }
    }
    Some(tags)
}

/// Patches `text` to state `tags`: one `#+FILETAGS` line, and [`TAGS_PROPERTY`] only when that
/// line cannot hold a tag as typed.
fn set_tags(text: &str, tags: &[String], tags_in_name: bool) -> String {
    // Extra lines may stay as long as they already say these tags.
    if file_tags(&parse(text)).is_some_and(|stated| stated == tags) {
        return text.to_string();
    }
    let mut text = text.to_string();
    let extra: Vec<_> = parse(&text)
        .keywords
        .into_iter()
        .filter(|keyword| keyword.key.eq_ignore_ascii_case("filetags"))
        .skip(1)
        .collect();
    for keyword in extra.into_iter().rev() {
        text.replace_range(keyword.line, "");
    }
    let held: Vec<String> = tags.iter().map(|tag| org_tag(tag)).collect();
    let value = if tags.is_empty() {
        tags_in_name.then(String::new)
    } else {
        Some(format!(":{}:", held.join(":")))
    };
    if let Some(edit) = set_keyword(&text, &parse(&text), "FILETAGS", value.as_deref()) {
        text = edit.apply(&text);
    }
    let exact = (held != tags).then(|| serde_json::to_string(tags).expect("strings are JSON"));
    let key = TAGS_PROPERTY.to_uppercase();
    match set_file_property(&text, &parse(&text), &key, exact.as_deref()) {
        Some(edit) => edit.apply(&text),
        None => text,
    }
}

/// The tiddler fields an Org file stands for. `text` is the file unchanged.
pub(crate) fn derive_fields(path: &Path, text: &str) -> TwFields {
    let doc = parse(text);
    let stem = path
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or_default();
    let denote = denote_name(stem);
    let mut fields = TwFields::new();
    for property in doc.drawer.iter().flat_map(|drawer| &drawer.properties) {
        let name = property.key.to_lowercase().replace(SPACE, " ");
        if name == "created" {
            if let Some(ts) = Timestamp::parse(&property.value) {
                fields.insert(name, tw_time(&ts));
            }
        } else if !RESERVED.contains(&name.as_str()) {
            fields.entry(name).or_insert_with(|| property.value.clone());
        }
    }
    if let Some(ts) = doc
        .keyword("date")
        .and_then(|date| Timestamp::parse(&date.value))
    {
        fields.insert("created".into(), tw_time(&ts));
    }
    let title = doc
        .keyword("title")
        .map(|title| title.value.clone())
        .filter(|title| !title.is_empty());
    let title = title
        .or_else(|| denote.as_ref().map(|(title, _)| title.clone()))
        .unwrap_or_else(|| stem.to_string());
    let tags = file_tags(&doc)
        .or(denote.map(|(_, keywords)| keywords))
        .unwrap_or_default();
    if !tags.is_empty() {
        fields.insert("tags".into(), tw_tags_field_from_list(&tags));
    }
    let identifier = doc
        .keyword("identifier")
        .map(|id| id.value.clone())
        .filter(|id| !id.is_empty());
    let from_name = stem
        .split_once("--")
        .map(|(id, _)| id)
        .filter(|id| is_denote_id(id));
    if let Some(identifier) = identifier.or(from_name.map(String::from)) {
        fields.insert("identifier".into(), identifier);
    }
    fields.insert("title".into(), title);
    fields.insert("type".into(), ORG_TYPE.into());
    fields.insert("text".into(), text.into());
    line_breaks::unfold(&mut fields);
    fields
}

/// The patchable fields whose value differs between `fields` and `old` (all of them for a
/// new file): `title`, then `tags`, then drawer properties.
fn changed_fields(fields: &TwFields, old: Option<&TwFields>) -> Vec<String> {
    let names: BTreeSet<&String> = fields
        .keys()
        .chain(old.into_iter().flat_map(|old| old.keys()))
        .collect();
    let mut changed: Vec<String> = names
        .into_iter()
        .filter(|name| {
            matches!(name.as_str(), "title" | "tags") || !RESERVED.contains(&name.as_str())
        })
        .filter(|name| old.is_none_or(|old| old.get(*name) != fields.get(*name)))
        .cloned()
        .collect();
    changed.sort_by_key(|name| match name.as_str() {
        "title" => 0,
        "tags" => 1,
        _ => 2,
    });
    changed
}

/// Patches `text` so the file at `path` states each of the `changed` fields.
fn apply_fields(path: &Path, text: &str, fields: &TwFields, changed: &[String]) -> String {
    // Without a `#+FILETAGS` line the tags come from a denote file name, so there
    // "no tags" takes an empty line.
    let tags_in_name = path
        .file_stem()
        .and_then(|stem| denote_name(stem.to_str()?))
        .is_some_and(|(_, keywords)| !keywords.is_empty());
    let mut text = text.to_string();
    for name in changed {
        let value = fields.get(name).map(String::as_str);
        if name == "tags" {
            let tags = parse_tw_tags_field(value.unwrap_or_default());
            text = set_tags(&text, &tags, tags_in_name);
            continue;
        }
        let doc = parse(&text);
        let edit = match name.as_str() {
            "title" => set_keyword(&text, &doc, "TITLE", value),
            _ => {
                let key = name.to_uppercase().replace(' ', SPACE);
                set_file_property(&text, &doc, &key, value)
            }
        };
        if let Some(edit) = edit {
            text = edit.apply(&text);
        }
    }
    text
}

/// The folded line of `text` has to follow the fields. It is rewritten with any field change,
/// since a field can differ from the line without the line's value having changed. A new file
/// (a copy or a rename) starts from an old text, so there every folded name has changed, to
/// drop the lines that the fields no longer state.
fn refold(text: &str, fields: &TwFields, new_file: bool, changed: &mut Vec<String>) {
    let doc = parse(text);
    let line = doc
        .drawer
        .iter()
        .flat_map(|drawer| &drawer.properties)
        .find(|property| property.key.eq_ignore_ascii_case(FOLDED_FIELD))
        .and_then(|property| line_breaks::decode(&property.value));
    if line.is_some() && (new_file || !changed.is_empty()) {
        changed.push(FOLDED_FIELD.into());
    }
    if new_file {
        let incoming = fields.get(FOLDED_FIELD);
        let incoming = incoming.and_then(|value| line_breaks::decode(value));
        let names = line
            .into_iter()
            .chain(incoming)
            .flat_map(TwFields::into_keys);
        changed.extend(names.filter(|name| !RESERVED.contains(&name.as_str())));
    }
}

/// What `doc` states on the line that the field `name` is written to.
fn line_value(doc: &super::OrgDoc, name: &str) -> Option<String> {
    let property = |name| Some(doc.drawer.as_ref()?.get(name)?.value.clone());
    match name {
        "title" => doc.keyword("title").map(|keyword| keyword.value.clone()),
        "tags" => file_tags(doc).map(|tags| tw_tags_field_from_list(&tags)),
        _ => property(name),
    }
}

/// The text in `fields` was typed over `sent`, which lacks the lines that the last save patched
/// into `saved`. Patches in again each of those lines that the typing left alone.
fn restore_lines(path: &Path, fields: &TwFields, sent: &TwFields, saved: &TwFields) -> String {
    let text = |fields: &TwFields| fields.get("text").cloned().unwrap_or_default();
    let [before, after, now] = [sent, saved, fields].map(|fields| parse(&text(fields)));
    let properties: BTreeSet<String> = [&before, &after]
        .iter()
        .flat_map(|doc| doc.drawer.iter().flat_map(|drawer| &drawer.properties))
        .map(|property| property.key.to_lowercase())
        .filter(|name| !RESERVED.contains(&name.as_str()))
        .collect();
    let lost: Vec<String> = ["title".to_string(), "tags".to_string()]
        .into_iter()
        .chain(properties)
        .filter(|name| {
            let sent = line_value(&before, name);
            sent == line_value(&now, name) && sent != line_value(&after, name)
        })
        .collect();
    apply_fields(path, &text(fields), fields, &lost)
}

/// The copy that kept what the window sent, when the file had changed on disk.
#[derive(Debug, serde::Serialize)]
pub(crate) struct OrgConflict {
    /// The copy's file name; it lies next to the note's file.
    pub(crate) file: String,
    pub(crate) text: String,
}

impl WikiStore {
    /// Copies a dropped `.org` file into `tiddlers/` byte for byte. It never replaces a file or
    /// a note: the user's text decides the title, so a taken name is refused, not renamed.
    pub(crate) fn import_org(&mut self, source: &Path) -> AppResult<Vec<String>> {
        if self.format != WikiFormat::Native {
            return Err("Org files can only be imported into a Tiddly wiki folder.".into());
        }
        let name = source.file_name().ok_or("This is not a file.")?;
        let path = self.tiddlers_dir.join(name);
        if !is_org_path(&path) || is_side_file(&path) {
            return Err("Tiddly does not open Emacs lock, backup or conflict copy files.".into());
        }
        let text = fs::read_to_string(source).map_err(|error| match error.kind() {
            ErrorKind::InvalidData => "This file is not UTF-8 text.".to_string(),
            _ => error.to_string(),
        })?;
        let title = derive_fields(&path, &text)
            .remove("title")
            .unwrap_or_default();
        if title.starts_with("$:/") {
            return Err("A note title cannot start with $:/".into());
        }
        if self.tiddlers.contains_key(&title) {
            return Err(format!("A note named \"{title}\" already exists."));
        }
        let taken = || format!("A file named {} already exists.", name.to_string_lossy());
        fs::create_dir_all(&self.tiddlers_dir).map_err(|error| error.to_string())?;
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .and_then(|mut file| file.write_all(text.as_bytes()))
            .map_err(|error| match error.kind() {
                ErrorKind::AlreadyExists => taken(),
                _ => error.to_string(),
            })?;
        let fields = self.read_org_file(&path)?;
        self.stamp(&path);
        self.tiddlers
            .insert(title.clone(), StoredTiddler { fields, path });
        Ok(vec![title])
    }

    /// A window that has not taken the saved version sends the revision it sent before. What it
    /// did not change since then is stale, not an edit: replaces it in `fields` by what was saved.
    /// A text it did change gets the saved lines it cannot know, unless the file won over what
    /// it sent: then the saved text is no patch of it, and its own lines are not stale.
    pub(crate) fn drop_unedited(
        &self,
        path: &Path,
        sent: &TwFields,
        fields: &mut TwFields,
        saved: &TwFields,
    ) {
        let same = |last: &&TwFields, name: &str| last.get(name) == sent.get(name);
        let Some((last, _)) = self.org_sent.get(path).filter(|(last, took_text)| {
            same(&last, "revision") && (*took_text || same(&last, "text"))
        }) else {
            return;
        };
        let names: BTreeSet<String> = fields.keys().chain(saved.keys()).cloned().collect();
        for name in names {
            if ["title", "revision", "modified"].contains(&name.as_str()) || !same(&last, &name) {
                continue;
            }
            match saved.get(&name) {
                Some(value) => fields.insert(name, value.clone()),
                None => fields.remove(&name),
            };
        }
        // An unchanged text was replaced by the saved one above.
        if !same(&last, "text") {
            let text = restore_lines(path, fields, last, saved);
            fields.insert("text".into(), text);
        }
    }

    /// The file won over what the window last sent, and the window typed on without taking it. So
    /// its text replaces an outside edit that the user has not seen.
    pub(crate) fn replaces_unseen(&self, path: &Path, sent: &TwFields) -> bool {
        self.org_sent.get(path).is_some_and(|(last, took_text)| {
            !took_text
                && last.get("revision") == sent.get("revision")
                && last.get("text") != sent.get("text")
        })
    }

    /// Reads an Org file and remembers its stamp. Files without a date take their
    /// timestamps from the file system.
    pub(crate) fn read_org_file(&mut self, path: &Path) -> AppResult<TwFields> {
        let text = fs::read_to_string(path).map_err(|error| error.to_string())?;
        self.org_stamps
            .insert(path.to_path_buf(), FileStamp::new(&text));
        let mut fields = derive_fields(path, &text);
        if let Some(time) = mtime(path) {
            fields
                .entry("created".into())
                .or_insert_with(|| tw_time_of(time));
            fields.insert("modified".into(), tw_time_of(time));
        }
        if let Some(relative) = self.org_relative(path) {
            fields.insert(PATH_FIELD.into(), relative);
        }
        Ok(fields)
    }

    /// Saves an Org tiddler and returns the fields to keep in memory. A body edit writes the
    /// text as is; field edits patch their lines. When the file changed on disk since it was
    /// read, field patches are re-applied to the new contents, unless the same field (or the
    /// body) changed on both sides: then Tiddly's version goes to `<name>.conflict-<time>.org`
    /// and the file on disk wins. `dated` is for the user's own edits, which may add a
    /// `#+DATE` line; a synced note stays as the other device wrote it.
    pub(crate) fn write_org_tiddler(
        &mut self,
        path: &Path,
        fields: &TwFields,
        previous: Option<&TwFields>,
        dated: bool,
    ) -> AppResult<(TwFields, Option<OrgConflict>)> {
        // Tags become `#+FILETAGS`, which splits them at any white space.
        let fields = &*line_breaks::fold(fields, RESERVED);
        let previous = previous.map(|old| line_breaks::fold(old, RESERVED));
        let previous = previous.as_deref();
        let text_of = |fields: &TwFields| fields.get("text").cloned().unwrap_or_default();
        let mut changed = changed_fields(fields, previous);
        let body_edited = previous.is_none_or(|old| text_of(old) != text_of(fields));
        refold(&text_of(fields), fields, previous.is_none(), &mut changed);
        let mine = apply_fields(path, &text_of(fields), fields, &changed);

        let disk = previous.and(fs::read_to_string(path).ok());
        let stamp = self.org_stamps.get(path).cloned();
        let base = match (previous, disk) {
            (Some(old), Some(disk)) if stamp.as_ref().is_some_and(|stamp| stamp.changed(&disk)) => {
                let on_disk = derive_fields(path, &disk);
                let on_disk = line_breaks::fold(&on_disk, RESERVED);
                if body_edited
                    || changed
                        .iter()
                        .any(|name| on_disk.get(name) != old.get(name))
                {
                    let conflict = keep_copy(path, &mine)?;
                    eprintln!(
                        "[tiddly] org conflict: kept {} and wrote {}",
                        path.display(),
                        conflict.display()
                    );
                    let read = self.read_org_file(path)?;
                    let copy = OrgConflict {
                        file: conflict
                            .file_name()
                            .unwrap_or_default()
                            .to_string_lossy()
                            .into_owned(),
                        text: mine,
                    };
                    return Ok((keep_store_fields(read, fields), Some(copy)));
                }
                Some(disk)
            }
            (_, disk) => disk,
        };
        let mut text = match &base {
            Some(base) if !body_edited => apply_fields(path, base, fields, &changed),
            _ => mine,
        };
        if dated && base.as_ref() != Some(&text) && !states_date(&text) {
            let created = previous.and_then(|old| old.get("created"));
            text = keep_created(text, created.or_else(|| fields.get("created")));
        }
        if previous.map(text_of).as_deref() != Some(text.as_str()) || !path.exists() {
            write_atomic(path, &text)?;
        }
        self.org_stamps
            .insert(path.to_path_buf(), FileStamp::new(&text));
        let mut stored = derive_fields(path, &text);
        if let Some(created) = fields.get("created") {
            stored
                .entry("created".into())
                .or_insert_with(|| created.clone());
        }
        if let Some(relative) = self.org_relative(path) {
            stored.insert(PATH_FIELD.into(), relative);
        }
        Ok((keep_store_fields(stored, fields), None))
    }
}

/// Keeps the store's own bookkeeping (title, revision, who and when) from the incoming fields.
fn keep_store_fields(mut stored: TwFields, incoming: &TwFields) -> TwFields {
    for name in ["title", "revision", "modified", "creator", "modifier"] {
        if let Some(value) = incoming.get(name) {
            stored.insert(name.into(), value.clone());
        }
    }
    stored
}

/// Writes `text` beside the note as `<name>.conflict-<time>.org`, never over an earlier copy.
pub(crate) fn keep_copy(path: &Path, text: &str) -> AppResult<PathBuf> {
    let stem = path
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or("note");
    let time = Utc::now().format("%Y%m%dT%H%M%S");
    let name =
        |end: &str| path.with_file_name(format!("{stem}{CONFLICT_MARK}{time}{end}.{EXTENSION}"));
    let mut copy = name("");
    for count in 2.. {
        if !copy.exists() {
            break;
        }
        copy = name(&format!("-{count}"));
    }
    write_atomic(&copy, text)?;
    Ok(copy)
}

#[cfg(test)]
#[path = "store_tests.rs"]
mod tests;
