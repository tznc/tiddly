//! A window saves the whole Trash. When the Trash changed since that window loaded it (another
//! device, another window, an edit outside the app), the save keeps those changes too.

use std::collections::VecDeque;

use super::WikiStore;
use crate::sync::trash::{self, Seen};

/// Versions a window can still hold. It loads the newest one at each sync, so a few are enough.
const VERSIONS: usize = 16;

/// The entries of each version of the Trash that a window can hold, by its revision.
pub(super) type Versions = VecDeque<(String, Seen)>;

impl WikiStore {
    /// Call before the Trash can change: a window may hold the version that goes.
    pub(super) fn remember_trash(&mut self) {
        let Some(stored) = self.tiddlers.get(trash::TITLE) else {
            return;
        };
        let revision = self.window_revision(stored);
        if self
            .trash_versions
            .iter()
            .any(|(held, _)| *held == revision)
        {
            return;
        }
        let text = stored.fields.get("text").map_or("", String::as_str);
        if let Some(seen) = trash::seen(text) {
            self.keep_version(revision, seen);
        }
    }

    /// After a merged save: the window still holds what it sent, under the revision it got back.
    pub(super) fn remember_sent_trash(&mut self, revision: &str, sent: &str) {
        if let Some(seen) = trash::seen(sent) {
            self.keep_version(revision.to_string(), seen);
        }
    }

    fn keep_version(&mut self, revision: String, seen: Seen) {
        self.trash_versions.retain(|(held, _)| *held != revision);
        self.trash_versions.push_back((revision, seen));
        if self.trash_versions.len() > VERSIONS {
            self.trash_versions.pop_front();
        }
    }

    /// `sent` with the changes that the window has not seen, or `None` when there are none.
    pub(super) fn late_trash(&self, revision: Option<&str>, sent: &str) -> Option<String> {
        let stored = self.tiddlers.get(trash::TITLE)?;
        let none = Seen::new();
        let base = match revision {
            // The window made its Trash before it loaded this one.
            None => &none,
            Some(revision) if revision == self.window_revision(stored) => return None,
            Some(revision) => {
                &self
                    .trash_versions
                    .iter()
                    .find(|(held, _)| held == revision)?
                    .1
            }
        };
        trash::rebase(sent, base, stored.fields.get("text")?)
    }
}
