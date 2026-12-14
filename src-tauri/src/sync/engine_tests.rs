use std::cell::RefCell;
use std::collections::BTreeMap;

use rusqlite::Connection;
use uuid::Uuid;

use super::change::Change;
use super::crypto::WikiKey;
use super::engine::*;
use super::local::{self, Merge};
use super::store;
use crate::TwFields;

const ROOT: &str = "/wiki";
const WIKI: Uuid = Uuid::from_u128(42);

/// In-memory stand-in for the server: assigns sync ids in push order.
#[derive(Default)]
struct FakeRemote {
    rows: RefCell<Vec<RemoteRow>>,
    reject: RefCell<Option<SyncError>>,
}

impl Remote for FakeRemote {
    fn push(
        &self,
        _wiki: Uuid,
        _device: Uuid,
        key_version: i32,
        batch: &[(Vec<u8>, Vec<u8>)],
    ) -> Result<(), SyncError> {
        if let Some(error) = self.reject.borrow_mut().take() {
            return Err(error);
        }
        let mut rows = self.rows.borrow_mut();
        for (tiddler_key, payload) in batch {
            let sync_id = rows.len() as i64 + 1;
            rows.push(RemoteRow {
                sync_id,
                tiddler_key: tiddler_key.clone(),
                key_version,
                payload: payload.clone(),
            });
        }
        Ok(())
    }

    fn pull(&self, _wiki: Uuid, after: i64, limit: usize) -> Result<Vec<RemoteRow>, SyncError> {
        Ok(self
            .rows
            .borrow()
            .iter()
            .filter(|r| r.sync_id > after)
            .take(limit)
            .cloned()
            .collect())
    }
}

struct Device {
    conn: Connection,
    disk: BTreeMap<String, TwFields>,
}

impl Device {
    fn new() -> Self {
        let conn = Connection::open_in_memory().unwrap();
        local::init_schema(&conn).unwrap();
        local::link_wiki(&conn, ROOT, WIKI, &[], 1).unwrap();
        Self {
            conn,
            disk: BTreeMap::new(),
        }
    }

    fn save(&mut self, title: &str, text: &str, wall_ms: u64) {
        let new: TwFields = [
            ("title".to_string(), title.to_string()),
            ("text".to_string(), text.to_string()),
        ]
        .into();
        local::record_save(&self.conn, ROOT, title, self.disk.get(title), &new, wall_ms).unwrap();
        self.disk.insert(title.into(), new);
    }

    fn delete(&mut self, title: &str, wall_ms: u64) {
        local::record_delete(&self.conn, ROOT, title, wall_ms).unwrap();
        self.disk.remove(title);
    }

    fn sync(&mut self, remote: &FakeRemote, key: &WikiCrypto) -> Result<SyncReport, SyncError> {
        let Self { conn, disk } = self;
        sync_wiki(conn, ROOT, remote, key, 2, &mut |change: &Change| {
            match local::merge_remote(conn, ROOT, change, disk.get(&change.title))? {
                Merge::Unchanged => {}
                Merge::Write(fields) => {
                    disk.insert(change.title.clone(), fields);
                }
                Merge::Delete => {
                    disk.remove(&change.title);
                }
            }
            Ok(())
        })
    }

    fn text(&self, title: &str) -> Option<&str> {
        self.disk.get(title).map(|f| f["text"].as_str())
    }
}

fn wiki_key() -> WikiCrypto {
    WikiCrypto {
        wiki_id: WIKI,
        key: WikiKey::generate(),
        key_version: 1,
    }
}

#[test]
fn two_devices_converge_through_the_remote() {
    let remote = FakeRemote::default();
    let key = wiki_key();
    let (mut a, mut b) = (Device::new(), Device::new());

    a.save("Note", "from a", 10);
    a.save("Other", "x", 11);
    b.save("Note", "from b, later", 20);

    let report = a.sync(&remote, &key).unwrap();
    assert_eq!((report.pushed, report.pulled), (2, 2));
    b.sync(&remote, &key).unwrap();
    a.sync(&remote, &key).unwrap();

    for device in [&a, &b] {
        assert_eq!(device.text("Note"), Some("from b, later"));
        assert_eq!(device.text("Other"), Some("x"));
    }
    assert!(store::outbox(&a.conn, ROOT, 10).unwrap().is_empty());
    assert_eq!(store::cursor(&a.conn, ROOT).unwrap(), 3);
}

#[test]
fn deletes_propagate() {
    let remote = FakeRemote::default();
    let key = wiki_key();
    let (mut a, mut b) = (Device::new(), Device::new());
    a.save("Note", "hi", 10);
    a.sync(&remote, &key).unwrap();
    b.sync(&remote, &key).unwrap();
    assert_eq!(b.text("Note"), Some("hi"));

    b.delete("Note", 20);
    b.sync(&remote, &key).unwrap();
    a.sync(&remote, &key).unwrap();
    assert_eq!(a.text("Note"), None);
}

#[test]
fn the_server_sees_only_ciphertext() {
    let remote = FakeRemote::default();
    let key = wiki_key();
    let mut a = Device::new();
    a.save("Secret Title", "secret body", 10);
    a.sync(&remote, &key).unwrap();
    let row = &remote.rows.borrow()[0];
    let haystack = [row.tiddler_key.as_slice(), row.payload.as_slice()].concat();
    for needle in [&b"Secret"[..], &b"secret body"[..]] {
        assert!(!haystack.windows(needle.len()).any(|w| w == needle));
    }
}

#[test]
fn rejected_push_keeps_the_outbox() {
    let remote = FakeRemote::default();
    let key = wiki_key();
    let mut a = Device::new();
    a.save("Note", "hi", 10);
    *remote.reject.borrow_mut() = Some(SyncError::PaymentRequired);
    assert_eq!(
        a.sync(&remote, &key).unwrap_err(),
        SyncError::PaymentRequired
    );
    assert_eq!(store::outbox(&a.conn, ROOT, 10).unwrap().len(), 1);
    assert_eq!(a.sync(&remote, &key).unwrap().pushed, 1);
}

#[test]
fn a_row_under_another_title_or_key_is_rejected() {
    let remote = FakeRemote::default();
    let key = wiki_key();
    let mut a = Device::new();
    a.save("Note", "hi", 10);
    a.sync(&remote, &key).unwrap();
    // The server swaps the tiddler key of a row: the payload no longer authenticates.
    remote.rows.borrow_mut()[0].tiddler_key = key.key.tiddler_key("Other").to_vec();
    let mut b = Device::new();
    assert!(matches!(b.sync(&remote, &key), Err(SyncError::Corrupt(_))));
    assert_eq!(
        store::cursor(&b.conn, ROOT).unwrap(),
        0,
        "cursor does not move past a bad row"
    );
}
