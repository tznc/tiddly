use rusqlite::Connection;
use serde_json::{json, Value};
use uuid::Uuid;

use super::change::{Change, Op};
use super::local::{init_schema, link_wiki, merge_remote, record_delete, record_save, Merge};
use super::{store, trash};
use crate::TwFields;

const ROOT: &str = "/wiki";

/// One device: its sync state and its Trash.
struct Device {
    conn: Connection,
    trash: TwFields,
}

impl Device {
    fn new() -> Self {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        link_wiki(&conn, ROOT, Uuid::from_u128(7), &[], 10).unwrap();
        Self {
            conn,
            trash: TwFields::new(),
        }
    }

    fn write(&mut self, text: String, wall_ms: u64) {
        let mut next = self.trash.clone();
        next.insert("title".into(), trash::TITLE.into());
        next.insert("type".into(), "application/json".into());
        next.insert("text".into(), text);
        let old = Some(&self.trash).filter(|fields| !fields.is_empty());
        record_save(&self.conn, ROOT, trash::TITLE, old, &next, wall_ms).unwrap();
        self.trash = next;
    }

    fn items(&self) -> Value {
        serde_json::from_str::<Value>(&self.trash["text"]).unwrap()["items"].clone()
    }

    fn edit(&mut self, wall_ms: u64, edit: impl FnOnce(&mut Value)) {
        let mut items = match self.trash.contains_key("text") {
            true => self.items(),
            false => json!({}),
        };
        edit(&mut items);
        self.write(json!({ "version": 1, "items": items }).to_string(), wall_ms);
    }

    fn put(&mut self, title: &str, text: &str, wall_ms: u64) {
        self.edit(wall_ms, |items| items[title] = entry(title, text, wall_ms));
    }

    fn remove(&mut self, key: &str, wall_ms: u64) {
        self.edit(wall_ms, |items| {
            items.as_object_mut().unwrap().remove(key);
        });
    }

    fn sent(&self) -> Vec<Change> {
        let changes = store::outbox(&self.conn, ROOT, 100).unwrap();
        store::ack(&self.conn, ROOT, i64::MAX).unwrap();
        changes.into_iter().map(|(_, change)| change).collect()
    }

    fn receive(&mut self, changes: &[Change]) {
        for change in changes {
            let current = Some(&self.trash).filter(|fields| !fields.is_empty());
            match merge_remote(&self.conn, ROOT, change, current).unwrap() {
                Merge::Write(fields) => self.trash = fields,
                Merge::Delete => self.trash = TwFields::new(),
                Merge::Unchanged => {}
            }
        }
    }

    /// The texts of the trashed notes, sorted.
    fn texts(&self) -> Vec<String> {
        let items = self.items();
        let mut texts: Vec<String> = items
            .as_object()
            .unwrap()
            .values()
            .map(|entry| entry["fields"]["text"].as_str().unwrap().to_string())
            .collect();
        texts.sort();
        texts
    }
}

fn entry(title: &str, text: &str, wall_ms: u64) -> Value {
    json!({ "fields": { "title": title, "text": text }, "trashedAt": format!("t{wall_ms}") })
}

/// The change as an app version that does not know the entries sends it.
fn from_older_version(changes: Vec<Change>) -> Vec<Change> {
    changes
        .into_iter()
        .map(|mut change| {
            if let Op::Put { entries, .. } = &mut change.op {
                entries.clear();
            }
            change
        })
        .collect()
}

/// Two devices that both hold one trashed note.
fn pair() -> (Device, Device) {
    let (mut a, mut b) = (Device::new(), Device::new());
    a.put("Base", "base", 10);
    b.receive(&a.sent());
    assert_eq!(b.texts(), ["base"]);
    (a, b)
}

#[test]
fn notes_trashed_on_two_offline_devices_all_stay() {
    let (mut a, mut b) = pair();
    a.put("From A", "a", 20);
    b.put("From B", "b", 21);
    let (from_a, from_b) = (a.sent(), b.sent());
    a.receive(&from_b);
    b.receive(&from_a);
    assert_eq!(a.texts(), ["a", "b", "base"]);
    assert_eq!(a.items(), b.items());
}

#[test]
fn a_note_deleted_forever_on_one_device_does_not_come_back() {
    let (mut a, mut b) = pair();
    a.remove("Base", 20);
    b.put("From B", "b", 21);
    let (from_a, from_b) = (a.sent(), b.sent());
    a.receive(&from_b);
    b.receive(&from_a);
    assert_eq!(a.texts(), ["b"]);
    assert_eq!(a.items(), b.items());
}

#[test]
fn two_notes_of_one_title_both_stay_and_each_can_be_deleted() {
    let (mut a, mut b) = pair();
    a.put("Same", "a", 20);
    b.put("Same", "b", 21);
    let (from_a, from_b) = (a.sent(), b.sent());
    a.receive(&from_b);
    b.receive(&from_a);
    assert_eq!(a.texts(), ["a", "b", "base"]);
    assert_eq!(b.texts(), a.texts());
    assert_eq!(a.items()["Same (from trash)"]["fields"]["text"], "b");

    a.remove("Same (from trash)", 30);
    b.receive(&a.sent());
    assert_eq!(b.texts(), ["a", "base"]);
}

#[test]
fn a_change_from_an_older_version_replaces_only_what_did_not_change_after_it() {
    let (mut a, mut old) = pair();
    old.put("From old", "old", 20);
    a.put("From A", "a", 21);
    let from_old = from_older_version(old.sent());
    a.receive(&from_old);
    assert_eq!(a.texts(), ["a", "base", "old"]);

    old.remove("Base", 30);
    let from_old = from_older_version(old.sent());
    a.receive(&from_old);
    assert_eq!(a.texts(), ["old"], "the older version never saw A's note");
}

#[test]
fn changes_give_the_same_trash_in_any_order() {
    let (mut a, mut old) = pair();
    a.put("From A", "a", 20);
    old.put("From old", "old", 21);
    a.put("Later", "later", 22);
    let from_a = a.sent();
    let from_old = from_older_version(old.sent());
    let read = |changes: &[&Change]| {
        let mut device = Device::new();
        for change in changes {
            device.receive(std::slice::from_ref(*change));
        }
        device.texts()
    };
    let expected = ["base", "later", "old"];
    assert_eq!(read(&[&from_a[0], &from_old[0], &from_a[1]]), expected);
    assert_eq!(read(&[&from_a[1], &from_old[0], &from_a[0]]), expected);
    assert_eq!(read(&[&from_old[0], &from_a[1], &from_a[0]]), expected);
}

#[test]
fn a_damaged_trash_reaches_no_other_device_and_its_replacement_deletes_nothing() {
    let (mut a, mut b) = pair();
    a.write("{\"version\":1,\"items\":{".into(), 20);
    b.receive(&a.sent());
    assert_eq!(b.texts(), ["base"]);

    b.put("From B", "b", 21);
    a.receive(&b.sent());
    assert_eq!(a.trash["text"], "{\"version\":1,\"items\":{");

    a.write(
        json!({ "version": 1, "items": { "New": entry("New", "new", 30) } }).to_string(),
        30,
    );
    b.receive(&a.sent());
    assert_eq!(b.texts(), ["b", "base", "new"]);
}

#[test]
fn a_very_large_change_sends_only_the_text() {
    let (mut a, mut b) = pair();
    a.put("Scan", &"x".repeat(5 * 1024 * 1024), 20);
    let sent = a.sent();
    assert!(matches!(&sent[0].op, Op::Put { entries, .. } if entries.is_empty()));
    b.receive(&sent);
    assert_eq!(a.items(), b.items());
}

#[test]
fn deleting_the_trash_keeps_what_was_trashed_after_it() {
    let (mut a, mut b) = pair();
    record_delete(&a.conn, ROOT, trash::TITLE, &a.trash, 20).unwrap();
    a.trash = TwFields::new();
    b.put("From B", "b", 21);
    b.receive(&a.sent());
    assert_eq!(b.texts(), ["b"]);
}
