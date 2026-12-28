//! Renaming a note and restoring it from the trash both reach the store as a new title.
//! The `org-path` field travels with the note, so it stays in its folder.

use std::fs;
use std::path::{Component, Path, PathBuf};

use super::store::{derive_fields, is_denote_id, is_side_file, wants_org_file};
use super::{is_org_path, EXTENSION};
use crate::app_core::{AppResult, WikiFormat, WikiStore};
use crate::TwFields;

/// An Org note's file, relative to `tiddlers/`.
pub(crate) const PATH_FIELD: &str = "org-path";
/// The old title, sent along with the save of a renamed note. Never stored.
pub(crate) const RENAMED_FROM: &str = "org-renamed-from";

/// A denote file name with a new title part; its identifier and keywords stay. Other names
/// stay as they are, so that `file:` links to them still work.
fn retitled(path: &Path, title: &str) -> PathBuf {
    let stem = path.file_stem().and_then(|stem| stem.to_str());
    let Some((id, rest)) = stem.and_then(|stem| stem.split_once("--")) else {
        return path.to_path_buf();
    };
    let slug = title
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    if !is_denote_id(id) || slug.is_empty() {
        return path.to_path_buf();
    }
    let slug: String = slug.chars().take(60).collect();
    let keywords = rest.find("__").map_or("", |at| &rest[at..]);
    path.with_file_name(format!("{id}--{slug}{keywords}.{EXTENSION}"))
}

impl WikiStore {
    pub(super) fn org_relative(&self, path: &Path) -> Option<String> {
        let parts: Vec<_> = path
            .strip_prefix(&self.tiddlers_dir)
            .ok()?
            .iter()
            .map(|part| part.to_string_lossy())
            .collect();
        Some(parts.join("/"))
    }

    /// The file an `org-path` names. Notes are untrusted, so it must stay inside `tiddlers/`.
    fn org_home(&self, relative: &str) -> Option<PathBuf> {
        let relative = Path::new(relative);
        let inside = relative.components().all(|part| {
            matches!(part, Component::Normal(name) if !name.to_string_lossy().starts_with('.'))
        });
        let path = self.tiddlers_dir.join(relative);
        (inside && is_org_path(&path) && !is_side_file(&path)).then_some(path)
    }

    /// `path`, or a free name next to it when another file or note has it.
    fn free_org_path(&self, path: PathBuf) -> PathBuf {
        if !self.fs.exists(&path) && self.tiddlers.values().all(|stored| stored.path != path) {
            return path;
        }
        let stem = path.file_stem().unwrap_or_default().to_string_lossy();
        let dir = path.parent().unwrap_or(&self.tiddlers_dir);
        self.allocate_path_in(dir, &stem, EXTENSION)
    }

    /// Where a renamed or restored Org note goes, and the fields its text now states, so that
    /// only what differs is patched.
    pub(crate) fn claim_org_path(
        &mut self,
        title: &str,
        fields: &mut TwFields,
    ) -> AppResult<Option<(PathBuf, TwFields)>> {
        // Only the window knows a rename: a restore or an import can look just like one.
        let renamed_from = fields.remove(RENAMED_FROM);
        if self.format != WikiFormat::Native
            || self.tiddlers.contains_key(title)
            || !wants_org_file(title, fields)
        {
            return Ok(None);
        }
        let renamed = renamed_from.and_then(|old| {
            let stored = self.tiddlers.get(&old)?;
            is_org_path(&stored.path).then(|| (old, stored.path.clone(), stored.fields.clone()))
        });
        let Some((old, source, before)) = renamed else {
            // Restored from the trash.
            let Some(home) = fields.get(PATH_FIELD).and_then(|path| self.org_home(path)) else {
                return Ok(None);
            };
            let path = self.free_org_path(home);
            if let Some(dir) = path.parent() {
                fs::create_dir_all(dir).map_err(|error| error.to_string())?;
            }
            let text = fields.get("text").map_or("", String::as_str);
            let before = derive_fields(&path, text);
            return Ok(Some((path, before)));
        };
        // TiddlyWiki stamps a rename with these. They are not the user's edit.
        for name in ["creator", "modifier"] {
            match before.get(name) {
                Some(value) => fields.insert(name.into(), value.clone()),
                None => fields.remove(name),
            };
        }
        let mut path = retitled(&source, title);
        if path != source {
            path = self.free_org_path(path);
            fs::rename(&source, &path).map_err(|error| error.to_string())?;
            if let Some(stamp) = self.org_stamps.remove(&source) {
                self.org_stamps.insert(path.clone(), stamp);
            }
            if let Some(sent) = self.org_sent.remove(&source) {
                self.org_sent.insert(path.clone(), sent);
            }
        }
        // The old title is deleted next. That must leave the file alone, yet still be recorded
        // for sync and history, so the old title stays, with no file.
        if let Some(stored) = self.tiddlers.get_mut(&old) {
            stored.path = PathBuf::new();
        }
        Ok(Some((path, before)))
    }
}
