//! A window that saves the Trash before it loaded the newest one.

use std::{fs, path::PathBuf};

use rusqlite::Connection;
use serde_json::{json, Value};
use tempfile::TempDir;

use super::{btree_map, WikiStore};
use crate::sync::change::{Change, Hlc, Op};
use crate::sync::trash::{Entries, TITLE};

fn text(names: &[&str]) -> String {
    let items: serde_json::Map<String, Value> = names
        .iter()
        .map(|name| (name.to_string(), entry(name)))
        .collect();
    json!({ "version": 1, "items": items }).to_string()
}

fn entry(name: &str) -> Value {
    json!({ "fields": { "title": name, "text": "body" }, "trashedAt": "2026-01-01T00:00:00.000Z" })
}

struct Wiki {
    dir: TempDir,
    store: WikiStore,
    conn: Connection,
}

impl Wiki {
    fn with(names: &[&str]) -> (Self, String) {
        let dir = tempfile::tempdir().unwrap();
        let store = WikiStore::new(dir.path().to_path_buf()).unwrap();
        let conn = Connection::open_in_memory().unwrap();
        crate::sync::local::init_schema(&conn).unwrap();
        let mut wiki = Self { dir, store, conn };
        let revision = wiki.save(None, names);
        (wiki, revision)
    }

    /// Saves as a window does that last saw `revision`, and returns the answer's revision.
    fn save(&mut self, revision: Option<&str>, names: &[&str]) -> String {
        self.save_text(revision, &text(names))
    }

    fn save_text(&mut self, revision: Option<&str>, text: &str) -> String {
        let mut fields = btree_map([("text", text), ("type", "application/json")]);
        if let Some(revision) = revision {
            fields.insert("revision".into(), revision.into());
        }
        self.store.save_tiddler(TITLE, fields).unwrap().revision
    }

    /// Another device adds `name`.
    fn pull(&mut self, name: &str) {
        let id = format!("2026-01-01T00:00:00.000Z {name}");
        let change = Change {
            title: TITLE.into(),
            hlc: Hlc {
                wall_ms: 50,
                counter: 0,
                device: uuid::Uuid::from_u128(1),
            },
            op: Op::Put {
                fields: Default::default(),
                text: None,
                asset: None,
                text_asset: None,
                entries: Entries::from([(id, Some(entry(name).to_string()))]),
            },
        };
        self.store.apply_remote_change(&self.conn, &change).unwrap();
        assert!(self.names().contains(&name.to_string()));
    }

    fn names(&self) -> Vec<String> {
        let text = self.store.get_tiddler(TITLE).unwrap()["text"].clone();
        let store: Value = serde_json::from_str(&text).unwrap();
        store["items"]
            .as_object()
            .unwrap()
            .keys()
            .cloned()
            .collect()
    }

    /// The revision the next sync gives the window.
    fn listed(&self) -> String {
        let all = self.store.get_skinny_tiddlers();
        let trash = all.into_iter().find(|fields| fields["title"] == TITLE);
        trash.unwrap()["revision"].clone()
    }
}

#[test]
fn a_late_save_keeps_the_note_that_another_device_trashed() {
    let (mut wiki, seen) = Wiki::with(&["A"]);
    wiki.pull("Remote");
    let answer = wiki.save(Some(&seen), &["A", "B"]);
    assert_eq!(wiki.names(), ["A", "B", "Remote"]);
    assert_ne!(
        answer,
        wiki.listed(),
        "the window must load the merged Trash"
    );
}

#[test]
fn a_late_save_still_removes_what_the_window_removed() {
    let (mut wiki, seen) = Wiki::with(&["A", "B"]);
    wiki.pull("Remote");
    wiki.save(Some(&seen), &["B"]);
    assert_eq!(wiki.names(), ["B", "Remote"]);
}

#[test]
fn a_window_that_saves_twice_before_it_loads_keeps_and_removes_the_right_notes() {
    let (mut wiki, seen) = Wiki::with(&["A"]);
    wiki.pull("Remote");
    let seen = wiki.save(Some(&seen), &["A", "B"]);
    wiki.save(Some(&seen), &["B"]);
    assert_eq!(wiki.names(), ["B", "Remote"]);
}

#[test]
fn two_windows_keep_each_others_changes() {
    let (mut wiki, seen) = Wiki::with(&["A", "B"]);
    wiki.save(Some(&seen), &["B", "C"]);
    wiki.save(Some(&seen), &["A", "B", "D"]);
    assert_eq!(wiki.names(), ["B", "C", "D"]);
}

#[test]
fn a_first_save_keeps_a_trash_that_came_meanwhile() {
    let (mut wiki, _) = Wiki::with(&["Remote"]);
    wiki.save(None, &["A"]);
    assert_eq!(wiki.names(), ["A", "Remote"]);
}

#[test]
fn a_late_save_keeps_an_edit_made_outside_the_app() {
    let (mut wiki, seen) = Wiki::with(&["A"]);
    let folder = wiki.dir.path().join("tiddlers");
    let holds = |path: &PathBuf| fs::read_to_string(path).is_ok_and(|text| text.contains(TITLE));
    let mut files = fs::read_dir(folder)
        .unwrap()
        .map(|file| file.unwrap().path());
    let file = files.find(holds).unwrap();
    let old = fs::read_to_string(&file).unwrap();
    fs::write(&file, old.replace(&text(&["A"]), &text(&["A", "Outside"]))).unwrap();
    wiki.store.reload_from_disk().unwrap();
    wiki.save(Some(&seen), &["A", "B"]);
    assert_eq!(wiki.names(), ["A", "B", "Outside"]);
}

#[test]
fn an_up_to_date_window_replaces_the_trash() {
    let (mut wiki, _) = Wiki::with(&["A"]);
    wiki.pull("Remote");
    let seen = wiki.listed();
    let answer = wiki.save(Some(&seen), &["A"]);
    assert_eq!(wiki.names(), ["A"]);
    assert_eq!(answer, wiki.listed());
}
