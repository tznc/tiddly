use std::collections::BTreeMap;

use rusqlite::Connection;
use uuid::Uuid;

use super::change::{Change, Hlc, Op};
use std::sync::Arc;

use super::crypto::WikiKey;
use super::engine::memory::MemoryRemote as FakeRemote;
use super::engine::*;
use super::identity::DeviceKeys;
use super::local::{self, Merge};
use super::store;
use crate::TwFields;

const ROOT: &str = "/wiki";
const WIKI: Uuid = Uuid::from_u128(42);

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
        self.save_as(title, text, None, wall_ms);
    }

    fn save_as(&mut self, title: &str, text: &str, kind: Option<&str>, wall_ms: u64) {
        let mut new: TwFields = [
            ("title".to_string(), title.to_string()),
            ("text".to_string(), text.to_string()),
        ]
        .into();
        if let Some(kind) = kind {
            new.insert("type".into(), kind.into());
        }
        local::record_save(&self.conn, ROOT, title, self.disk.get(title), &new, wall_ms).unwrap();
        self.disk.insert(title.into(), new);
    }

    fn delete(&mut self, title: &str, wall_ms: u64) {
        local::record_delete(&self.conn, ROOT, title, &self.disk[title], wall_ms).unwrap();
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

/// A key with one signing device, which also verifies.
fn wiki_key() -> WikiCrypto {
    signed_by(
        WikiCrypto::new(WIKI, WikiKey::generate(), 1),
        Uuid::from_u128(7),
    )
}

fn signed_by(mut crypto: WikiCrypto, device_id: Uuid) -> WikiCrypto {
    let device = Arc::new(DeviceKeys::generate());
    crypto
        .signers
        .insert(device_id, (Uuid::from_u128(1), device.public().signing));
    crypto.signer = Some((device_id, device));
    crypto.signers_fresh = true;
    crypto
}

fn share_signers(to: &mut WikiCrypto, from: &WikiCrypto) {
    to.signers.extend(from.signers.clone());
}

/// `old` rotated to a new key at the next version once the wiki reached
/// `rotated_at` sync ids, keeping `old` for history.
fn rotated(old: &WikiCrypto, rotated_at: i64) -> WikiCrypto {
    let mut next = WikiCrypto::new(WIKI, WikiKey::generate(), old.key_version + 1);
    next.signer = old.signer.clone();
    next.signers = old.signers.clone();
    next.signers_fresh = true;
    next.older = old.older.clone();
    next.older.insert(
        old.key_version,
        OlderKey {
            key: old.key.clone(),
            last_sync_id: rotated_at,
        },
    );
    next
}

#[test]
fn rows_under_older_keys_still_open_after_rotations() {
    let remote = FakeRemote::default();
    let v1 = wiki_key();
    let v2 = rotated(&v1, 1);
    let v3 = rotated(&v2, 2);
    let (mut phone, mut tablet, mut laptop) = (Device::new(), Device::new(), Device::new());
    phone.save("Under v1", "one", 10);
    phone.sync(&remote, &v1).unwrap();
    tablet.save("Under v2", "two", 20);
    tablet.sync(&remote, &v2).unwrap();

    // A device joining at v3, like a new member or a new device, reads it all.
    laptop.save("Under v3", "three", 30);
    let report = laptop.sync(&remote, &v3).unwrap();
    assert_eq!((report.pushed, report.pulled, report.skipped), (1, 3, 0));
    assert_eq!(laptop.text("Under v1"), Some("one"));
    assert_eq!(laptop.text("Under v2"), Some("two"));
}

#[test]
fn a_device_behind_the_current_key_stops_at_the_first_newer_row() {
    let remote = FakeRemote::default();
    let v1 = wiki_key();
    let v2 = rotated(&v1, 1);
    let (mut phone, mut laptop) = (Device::new(), Device::new());
    laptop.save("Before", "old", 10);
    laptop.sync(&remote, &v1).unwrap();
    laptop.save("After", "new", 20);
    laptop.sync(&remote, &v2).unwrap();

    assert_eq!(phone.sync(&remote, &v1).err(), Some(SyncError::StaleKey));
    assert_eq!(
        phone.text("Before"),
        Some("old"),
        "rows before the newer one apply"
    );
    assert_eq!(phone.text("After"), None);
    phone.sync(&remote, &v2).unwrap();
    assert_eq!(phone.text("After"), Some("new"));
}

#[test]
fn a_row_under_a_version_missing_from_the_keyring_waits_for_the_key() {
    let remote = FakeRemote::default();
    let v1 = wiki_key();
    let (mut phone, mut laptop) = (Device::new(), Device::new());
    phone.save("Later", "x", 10);
    phone.sync(&remote, &v1).unwrap();
    let v2 = signed_by(
        WikiCrypto::new(WIKI, WikiKey::generate(), 2),
        Uuid::from_u128(8),
    );
    assert_eq!(laptop.sync(&remote, &v2).err(), Some(SyncError::StaleKey));
    assert_eq!(
        store::cursor(&laptop.conn, ROOT).unwrap(),
        0,
        "the row is not skipped"
    );
}

#[test]
fn an_old_key_row_after_the_rotation_point_is_refused() {
    // A removed member still holds v1; with the server's help they file a
    // change under v1 after the rotation.
    let remote = FakeRemote::default();
    let v1 = wiki_key();
    let (mut owner, mut former, mut friend) = (Device::new(), Device::new(), Device::new());
    owner.save("Before", "shared", 10);
    owner.sync(&remote, &v1).unwrap();
    let v2 = rotated(&v1, 1);
    former.save("Forged", "injected later", 20);
    former.sync(&remote, &v1).unwrap();

    let report = friend.sync(&remote, &v2).unwrap();
    assert_eq!((report.pulled, report.skipped), (1, 1));
    assert_eq!(friend.text("Before"), Some("shared"));
    assert_eq!(friend.text("Forged"), None);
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
    // The saved copy of "from a", for the next round.
    assert_eq!(store::outbox(&a.conn, ROOT, 10).unwrap().len(), 1);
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
fn a_row_that_fails_authentication_is_skipped_and_recorded() {
    let remote = FakeRemote::default();
    let key = wiki_key();
    let mut a = Device::new();
    a.save("Note", "hi", 10);
    a.save("Later", "still arrives", 11);
    a.sync(&remote, &key).unwrap();
    // The server swaps the tiddler key of a row: the payload no longer authenticates.
    remote.rows.borrow_mut()[0].tiddler_key = key.key.tiddler_key("Other").to_vec();
    let mut b = Device::new();
    let report = b.sync(&remote, &key).unwrap();
    assert_eq!((report.pulled, report.skipped), (1, 1));
    assert_eq!(b.text("Note"), None, "the bad row is not applied");
    assert_eq!(
        b.text("Later"),
        Some("still arrives"),
        "later rows still arrive"
    );
    assert_eq!(store::cursor(&b.conn, ROOT).unwrap(), 2);
    let skipped = store::skipped(&b.conn, ROOT).unwrap();
    assert_eq!(skipped.len(), 1);
    assert_eq!(skipped[0].0, 1);
    assert_eq!(
        b.sync(&remote, &key).unwrap().skipped,
        0,
        "a skipped row is not retried"
    );
}

/// Records every local step and network call, to check their interleaving.
struct Recorder<'a> {
    log: &'a std::cell::RefCell<Vec<&'static str>>,
    inner: Device,
    root: &'static str,
}

impl LocalSide for Recorder<'_> {
    fn needs_backfill(&mut self) -> Result<bool, SyncError> {
        Ok(false)
    }

    fn pulled_all(&mut self, _: Uuid) -> Result<(), SyncError> {
        Ok(())
    }

    fn device_id(&mut self) -> Result<Uuid, SyncError> {
        Ok(local::device_id(&self.inner.conn)?)
    }
    fn next_push_batch(
        &mut self,
        crypto: &WikiCrypto,
        limit: usize,
    ) -> Result<Option<PushBatch>, SyncError> {
        self.log.borrow_mut().push("encrypt");
        encrypt_outbox(&self.inner.conn, self.root, crypto, limit)
    }
    fn ack(&mut self, last: i64) -> Result<(), SyncError> {
        self.log.borrow_mut().push("ack");
        Ok(store::ack(&self.inner.conn, self.root, last)?)
    }
    fn cursor(&mut self) -> Result<i64, SyncError> {
        self.log.borrow_mut().push("cursor");
        Ok(store::cursor(&self.inner.conn, self.root)?)
    }
    fn skip(&mut self, sync_id: i64, reason: &str) -> Result<(), SyncError> {
        Ok(store::record_skipped(
            &self.inner.conn,
            self.root,
            sync_id,
            reason,
        )?)
    }
    fn keep_saved_copies(&mut self) -> Result<usize, SyncError> {
        Ok(0)
    }
    fn apply(&mut self, changes: &[(i64, Uuid, Change)]) -> Result<(), SyncError> {
        self.log.borrow_mut().push("apply");
        if let Some((last, _, _)) = changes.last() {
            store::set_cursor(&self.inner.conn, self.root, *last)?;
        }
        Ok(())
    }
}

struct LoggingRemote<'a> {
    log: &'a std::cell::RefCell<Vec<&'static str>>,
    inner: FakeRemote,
}

impl Remote for LoggingRemote<'_> {
    fn push(
        &self,
        w: Uuid,
        d: Uuid,
        v: i32,
        batch: &[(Vec<u8>, Vec<u8>)],
    ) -> Result<(), SyncError> {
        self.log.borrow_mut().push("PUSH");
        self.inner.push(w, d, v, batch)
    }
    fn pull(&self, w: Uuid, after: i64, limit: usize) -> Result<Vec<RemoteRow>, SyncError> {
        self.log.borrow_mut().push("PULL");
        self.inner.pull(w, after, limit)
    }
    fn upload_asset(&self, w: Uuid, object: &str, ciphertext: &[u8]) -> Result<(), SyncError> {
        self.inner.upload_asset(w, object, ciphertext)
    }
    fn download_asset(&self, w: Uuid, object: &str) -> Result<Vec<u8>, SyncError> {
        self.inner.download_asset(w, object)
    }
}

#[test]
fn local_steps_and_network_calls_alternate() {
    let log = std::cell::RefCell::new(Vec::new());
    let key = wiki_key();
    let mut device = Device::new();
    for (i, title) in ["A", "B", "C"].iter().enumerate() {
        device.save(title, "x", 10 + i as u64);
    }
    let remote = LoggingRemote {
        log: &log,
        inner: FakeRemote::default(),
    };
    let mut local_side = Recorder {
        log: &log,
        inner: device,
        root: ROOT,
    };
    run_round(&mut local_side, &remote, &key, 2).unwrap();
    assert_eq!(
        *log.borrow(),
        [
            "encrypt", "PUSH", "ack", "encrypt", "PUSH", "ack", "encrypt", "cursor", "PULL",
            "apply", "cursor", "PULL", "apply"
        ]
    );
}

#[test]
fn binary_tiddlers_travel_as_encrypted_assets_outside_the_change_row() {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let remote = FakeRemote::default();
    let key = wiki_key();
    let bytes: Vec<u8> = (0..=255u8).cycle().take(4096).collect();
    let encoded = STANDARD.encode(&bytes);
    let png: TwFields = [
        ("title".to_string(), "Pic".to_string()),
        ("type".to_string(), "image/png".to_string()),
        ("text".to_string(), encoded.clone()),
    ]
    .into();
    let mut a = Device::new();
    local::record_save(&a.conn, ROOT, "Pic", None, &png, 10).unwrap();
    a.sync(&remote, &key).unwrap();

    let assets = remote.assets.borrow();
    assert_eq!(assets.len(), 1, "the bytes went to asset storage");
    let (object, stored) = assets.iter().next().unwrap();
    let (wiki, name) = object.split_once('/').unwrap();
    assert_eq!(wiki, WIKI.to_string());
    assert!(name.len() == 64 && name.chars().all(|c| c.is_ascii_hexdigit()));
    assert!(
        !stored.windows(64).any(|w| w == &bytes[..64]),
        "stored encrypted"
    );
    let row = &remote.rows.borrow()[0];
    assert!(
        row.payload.len() < 1024,
        "the change row only names the asset"
    );
    drop(assets);

    let mut b = Device::new();
    b.sync(&remote, &key).unwrap();
    assert_eq!(b.disk["Pic"]["text"], encoded);
    assert_eq!(b.disk["Pic"]["type"], "image/png");

    // A retried upload after a lost response does not fail.
    let ciphertext = remote.assets.borrow().values().next().unwrap().clone();
    let object = remote.assets.borrow().keys().next().unwrap().clone();
    remote.upload_asset(WIKI, &object, &ciphertext).unwrap();
}

#[test]
fn an_asset_moved_to_another_object_fails_authentication() {
    let remote = FakeRemote::default();
    let key = wiki_key();
    let png: TwFields = [
        ("title".to_string(), "Pic".to_string()),
        ("type".to_string(), "image/png".to_string()),
        ("text".to_string(), "AAECAw==".to_string()),
    ]
    .into();
    let mut a = Device::new();
    local::record_save(&a.conn, ROOT, "Pic", None, &png, 10).unwrap();
    a.sync(&remote, &key).unwrap();
    // The server serves another object's ciphertext under this name.
    let object = remote.assets.borrow().keys().next().unwrap().clone();
    let other = key.key.seal_asset(
        WIKI.as_bytes(),
        &format!("{WIKI}/{}", "0".repeat(64)),
        b"\x00\x01",
    );
    remote.assets.borrow_mut().insert(object, other);
    let mut b = Device::new();
    let report = b.sync(&remote, &key).unwrap();
    assert_eq!((report.pulled, report.skipped), (0, 1));
    assert!(
        !b.disk.contains_key("Pic"),
        "the swapped bytes are never written"
    );
    assert_eq!(store::skipped(&b.conn, ROOT).unwrap().len(), 1);
}

#[test]
fn a_drawing_over_the_row_limit_travels_as_a_text_asset() {
    let remote = FakeRemote::default();
    let key = wiki_key();
    let scene = format!(
        r#"{{"type":"excalidraw","elements":[],"files":{{"f1":{{"dataURL":"data:image/png;base64,{}"}}}}}}"#,
        "A".repeat(MAX_PAYLOAD_BYTES + 1)
    );
    let drawing: TwFields = [
        ("title".to_string(), "Big drawing".to_string()),
        (
            "type".to_string(),
            "application/vnd.excalidraw+json".to_string(),
        ),
        ("text".to_string(), scene.clone()),
    ]
    .into();
    let mut a = Device::new();
    local::record_save(&a.conn, ROOT, "Big drawing", None, &drawing, 10).unwrap();

    let report = a.sync(&remote, &key).unwrap();
    assert_eq!((report.pushed, report.rejected), (1, 0));
    assert!(store::too_large(&a.conn, ROOT).unwrap().is_empty());
    assert_eq!(
        remote.assets.borrow().len(),
        1,
        "the scene went to asset storage"
    );
    assert!(
        remote.rows.borrow()[0].payload.len() < 4096,
        "the row only names the asset"
    );

    let mut b = Device::new();
    b.sync(&remote, &key).unwrap();
    assert_eq!(b.disk["Big drawing"]["text"], scene);
    assert_eq!(
        b.disk["Big drawing"]["type"],
        "application/vnd.excalidraw+json"
    );
}

#[test]
fn a_change_from_a_newer_app_version_pauses_sync_instead_of_being_skipped() {
    let remote = FakeRemote::default();
    let key = wiki_key();
    // Authentic, but in a format this version cannot read.
    let tiddler_key = key.key.tiddler_key("Note");
    let signed = key
        .sign(
            &tiddler_key,
            br#"{"title":"Note","hlc":{"wall_ms":1,"counter":0,"device":"00000000-0000-0000-0000-000000000001"},"op":{"kind":"rename","to":"New"}}"#,
        )
        .unwrap();
    let payload = key.key.seal(WIKI.as_bytes(), &tiddler_key, &signed);
    Remote::push(
        &remote,
        WIKI,
        Uuid::nil(),
        1,
        &[(tiddler_key.to_vec(), payload)],
    )
    .unwrap();

    let mut b = Device::new();
    assert!(matches!(
        b.sync(&remote, &key),
        Err(SyncError::UpdateRequired(_))
    ));
    assert_eq!(
        store::cursor(&b.conn, ROOT).unwrap(),
        0,
        "kept for after the update"
    );
    assert!(store::skipped(&b.conn, ROOT).unwrap().is_empty());
}

#[test]
fn a_change_over_the_server_limit_is_set_aside_and_later_changes_still_upload() {
    let remote = FakeRemote::default();
    let key = wiki_key();
    let mut a = Device::new();
    let big: TwFields = [
        ("title".to_string(), "Big".to_string()),
        ("caption".to_string(), "x".repeat(MAX_PAYLOAD_BYTES + 1)),
    ]
    .into();
    local::record_save(&a.conn, ROOT, "Big", None, &big, 10).unwrap();
    a.save("Small", "fits", 11);

    let report = a.sync(&remote, &key).unwrap();
    assert_eq!((report.pushed, report.rejected), (1, 1));
    assert_eq!(remote.rows.borrow().len(), 1);
    assert!(store::outbox(&a.conn, ROOT, 10).unwrap().is_empty());
    assert_eq!(
        store::too_large(&a.conn, ROOT).unwrap(),
        vec!["Big".to_string()]
    );

    let smaller: TwFields = [
        ("title".to_string(), "Big".to_string()),
        ("caption".to_string(), "now small".to_string()),
    ]
    .into();
    local::record_save(&a.conn, ROOT, "Big", Some(&big), &smaller, 12).unwrap();
    assert_eq!(a.sync(&remote, &key).unwrap().pushed, 1);
    assert!(store::too_large(&a.conn, ROOT).unwrap().is_empty());
}

#[test]
fn changes_carry_the_signature_of_the_device_that_wrote_them() {
    let remote = FakeRemote::default();
    let laptop_key = wiki_key();
    let mut phone_key = signed_by(
        WikiCrypto::new(WIKI, laptop_key.key.clone(), 1),
        Uuid::from_u128(9),
    );
    share_signers(&mut phone_key, &laptop_key);
    let mut laptop_view = signed_by(
        WikiCrypto::new(WIKI, laptop_key.key.clone(), 1),
        Uuid::from_u128(7),
    );
    laptop_view.signer = laptop_key.signer.clone();
    share_signers(&mut laptop_view, &phone_key);

    let (mut laptop, mut phone) = (Device::new(), Device::new());
    laptop.save("From laptop", "a", 10);
    laptop.sync(&remote, &laptop_view).unwrap();
    phone.save("From phone", "b", 20);
    phone.sync(&remote, &phone_key).unwrap();
    laptop.sync(&remote, &laptop_view).unwrap();
    assert_eq!(laptop.text("From phone"), Some("b"));
    assert_eq!(phone.text("From laptop"), Some("a"));
}

#[test]
fn a_change_from_a_device_not_yet_known_asks_for_a_refresh_then_is_refused() {
    let remote = FakeRemote::default();
    let writer = wiki_key();
    let (mut a, mut b) = (Device::new(), Device::new());
    a.save("Note", "from an unknown device", 10);
    a.sync(&remote, &writer).unwrap();

    // Same wiki key, but the writer's device is not among the known signers.
    let mut reader = signed_by(
        WikiCrypto::new(WIKI, writer.key.clone(), 1),
        Uuid::from_u128(8),
    );
    reader.signers_fresh = false;
    assert_eq!(
        b.sync(&remote, &reader).err(),
        Some(SyncError::StaleKey),
        "cached signers may be out of date"
    );
    reader.signers_fresh = true;
    let report = b.sync(&remote, &reader).unwrap();
    assert_eq!(
        (report.pulled, report.skipped),
        (0, 1),
        "fresh signers still do not know it"
    );
    assert_eq!(b.text("Note"), None);
}

#[test]
fn a_change_signed_by_another_key_is_refused() {
    let remote = FakeRemote::default();
    let honest = wiki_key();
    // A member with the wiki key claims to be the honest device.
    let mut forger = signed_by(
        WikiCrypto::new(WIKI, honest.key.clone(), 1),
        Uuid::from_u128(8),
    );
    let (id, _) = honest.signer.clone().unwrap();
    forger.signer = Some((id, Arc::new(DeviceKeys::generate())));
    let (mut a, mut b) = (Device::new(), Device::new());
    a.save("Note", "forged", 10);
    a.sync(&remote, &forger).unwrap();
    let report = b.sync(&remote, &honest).unwrap();
    assert_eq!((report.pulled, report.skipped), (0, 1));
}

#[test]
fn each_change_carries_the_writer_s_key_log_head() {
    use super::keylog::Head;
    let remote = FakeRemote::default();
    let mut writer = wiki_key();
    writer.key_log_head = Head {
        size: 7,
        root: [7; 32],
    };
    let (mut a, mut b) = (Device::new(), Device::new());
    a.save("Note", "x", 10);
    a.sync(&remote, &writer).unwrap();
    let report = b.sync(&remote, &writer).unwrap();
    assert_eq!(
        report.peer_heads,
        vec![Head {
            size: 7,
            root: [7; 32]
        }]
    );
}

#[test]
fn a_viewer_still_pulls_and_keeps_local_changes_until_they_may_write() {
    let remote = FakeRemote::default();
    let key = wiki_key();
    let (mut owner, mut viewer) = (Device::new(), Device::new());
    owner.save("Plan", "from the owner", 10);
    owner.sync(&remote, &key).unwrap();

    remote.viewer.set(true);
    viewer.save("Mine", "from the viewer", 20);
    let report = viewer.sync(&remote, &key).unwrap();
    assert_eq!((report.pushed, report.pulled), (0, 1));
    assert_eq!(viewer.text("Plan"), Some("from the owner"));
    assert_eq!(store::outbox_len(&viewer.conn, ROOT).unwrap(), 1);

    remote.viewer.set(false);
    assert_eq!(viewer.sync(&remote, &key).unwrap().pushed, 1);
}

#[test]
fn a_role_that_cannot_be_read_does_not_stop_a_push() {
    let remote = FakeRemote::default();
    remote.role_unreadable.set(true);
    let mut editor = Device::new();
    editor.save("Plan", "text", 10);
    let report = editor.sync(&remote, &wiki_key()).unwrap();
    assert_eq!((report.pushed, report.view_only), (1, false));
}

#[test]
fn a_round_reports_a_window_that_closed_before_the_last_page() {
    let (remote, key) = (FakeRemote::default(), wiki_key());
    let (mut a, mut b) = (Device::new(), Device::new());
    a.save("Note", "hello", 10);
    assert!(!a.sync(&remote, &key).unwrap().window_closed);
    remote.hidden.set(true);
    let report = b.sync(&remote, &key).unwrap();
    assert_eq!((report.pulled, report.window_closed), (0, true));
}

#[test]
fn a_page_over_the_response_limit_is_pulled_in_smaller_pages() {
    let remote = FakeRemote::default();
    let key = wiki_key();
    let (mut a, mut b) = (Device::new(), Device::new());
    for i in 0..9 {
        a.save(&format!("Note {i}"), &"x".repeat(1_000), 10 + i);
    }
    a.sync(&remote, &key).unwrap();
    remote.page_bytes.set(Some(1_000));

    assert_eq!(b.sync(&remote, &key).unwrap().pulled, 9);
    assert_eq!(b.disk, a.disk);
}

fn push_change(remote: &FakeRemote, key: &WikiCrypto, change: &Change) {
    let tiddler_key = key.key.tiddler_key(&change.title);
    let signed = key.sign(&tiddler_key, &change.to_bytes()).unwrap();
    let payload = key.key.seal(WIKI.as_bytes(), &tiddler_key, &signed);
    let batch = [(tiddler_key.to_vec(), payload)];
    remote.push(WIKI, Uuid::nil(), 1, &batch).unwrap();
}

fn hostile_text_change(wall_ms: u64, counter: u32, update: Vec<u8>) -> Change {
    Change {
        title: "Hostile".into(),
        hlc: Hlc {
            wall_ms,
            counter,
            device: Uuid::from_u128(9),
        },
        op: Op::Put {
            fields: BTreeMap::new(),
            text: Some(update),
            asset: None,
            text_asset: None,
            entries: BTreeMap::new(),
        },
    }
}

#[test]
fn a_member_cannot_stop_sync_with_a_text_update_that_does_not_decode() {
    let remote = FakeRemote::default();
    let key = wiki_key();
    let (mut a, mut b) = (Device::new(), Device::new());
    push_change(&remote, &key, &hostile_text_change(5, 0, vec![1, 2, 3]));
    a.save("Good", "after it", 10);
    a.sync(&remote, &key).unwrap();

    let report = b.sync(&remote, &key).unwrap();
    assert_eq!((report.pulled, report.skipped), (1, 1));
    assert_eq!(b.text("Good"), Some("after it"));
}

#[test]
fn a_member_cannot_push_every_clock_to_its_end() {
    let remote = FakeRemote::default();
    let key = wiki_key();
    let mut b = Device::new();
    let clock_at_end = hostile_text_change(u64::MAX, u32::MAX, vec![]);
    push_change(&remote, &key, &clock_at_end);

    assert_eq!(b.sync(&remote, &key).unwrap().skipped, 1);
    b.save("Mine", "still saves", 50);
    let queued = store::outbox(&b.conn, ROOT, 1).unwrap();
    assert_eq!(queued[0].1.hlc.wall_ms, 50);
}

#[test]
fn a_change_whose_asset_was_never_uploaded_is_skipped_unless_the_server_hides_both() {
    let remote = FakeRemote::default();
    let key = wiki_key();
    let picture: TwFields = [
        ("title".to_string(), "Pic".to_string()),
        ("type".to_string(), "image/png".to_string()),
        ("text".to_string(), "AAECAw==".to_string()),
    ]
    .into();
    let (mut a, mut b) = (Device::new(), Device::new());
    local::record_save(&a.conn, ROOT, "Pic", None, &picture, 10).unwrap();
    a.save("Good", "after it", 20);
    a.sync(&remote, &key).unwrap();
    remote.assets.borrow_mut().clear();

    remote.hide_after_asset.set(true);
    assert!(b.sync(&remote, &key).is_err());
    assert_eq!(store::cursor(&b.conn, ROOT).unwrap(), 0);

    remote.hide_after_asset.set(false);
    remote.hidden.set(false);
    let report = b.sync(&remote, &key).unwrap();
    assert_eq!((report.pulled, report.skipped), (1, 1));
    assert_eq!(b.text("Good"), Some("after it"));
}

/// Syncs two devices until neither has anything left to send.
fn settle(a: &mut Device, b: &mut Device, remote: &FakeRemote, key: &WikiCrypto) {
    for _ in 0..2 {
        a.sync(remote, key).unwrap();
        b.sync(remote, key).unwrap();
    }
    assert_eq!(a.disk, b.disk);
}

#[test]
fn an_edit_newer_than_a_concurrent_delete_brings_back_the_whole_note() {
    let (remote, key) = (FakeRemote::default(), wiki_key());
    let (mut a, mut b) = (Device::new(), Device::new());
    a.save("Note", "hello", 10);
    settle(&mut a, &mut b, &remote, &key);

    a.delete("Note", 20);
    b.save("Note", "hello world", 30);
    settle(&mut a, &mut b, &remote, &key);
    assert_eq!(a.text("Note"), Some("hello world"));
}

#[test]
fn the_newest_edit_wins_between_two_notes_created_apart() {
    let (remote, key) = (FakeRemote::default(), wiki_key());
    let (mut a, mut b) = (Device::new(), Device::new());
    a.save("Note", "draft A", 10);
    b.save("Note", "draft B", 20);
    a.save("Note", "draft A and an hour of work", 30);
    settle(&mut a, &mut b, &remote, &key);
    assert_eq!(a.text("Note"), Some("draft A and an hour of work"));
}

#[test]
fn edits_to_the_same_note_created_apart_both_stay() {
    let (remote, key) = (FakeRemote::default(), wiki_key());
    let (mut a, mut b) = (Device::new(), Device::new());
    a.save("Note", "one two three", 10);
    b.save("Note", "one two three", 20);
    b.save("Note", "one two THREE", 30);
    a.save("Note", "ONE two three", 40);
    settle(&mut a, &mut b, &remote, &key);
    assert_eq!(a.text("Note"), Some("ONE two THREE"));
}

#[test]
fn emptying_a_note_that_was_json_reaches_the_other_device() {
    let (remote, key) = (FakeRemote::default(), wiki_key());
    let (mut a, mut b) = (Device::new(), Device::new());
    a.save_as("Note", "{\"v\":1}", Some("application/json"), 10);
    settle(&mut a, &mut b, &remote, &key);
    a.save("Note", "", 20);
    settle(&mut a, &mut b, &remote, &key);
    assert_eq!(b.text("Note"), Some(""));
}

/// Three devices edit, retype, delete and recreate one note, and sync at random
/// points. Whatever the order, they must end with the same wiki.
#[test]
fn random_edits_on_three_devices_always_converge() {
    let key = wiki_key();
    for seed in 1..=60u64 {
        let mut state = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15);
        let mut pick = |max: u64| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            state % max
        };
        let remote = FakeRemote::default();
        let mut devices = [Device::new(), Device::new(), Device::new()];
        let mut log = Vec::new();
        for step in 0..3 + seed % 10 {
            let (who, action, at) = (pick(3) as usize, pick(9), 10 + step * 10);
            log.push((who, action));
            let device = &mut devices[who];
            let old = device.disk.get("Note").cloned().unwrap_or_default();
            let text = old.get("text").cloned().unwrap_or_default();
            let kind = old.get("type").map(String::as_str);
            match action {
                0..=3 if kind.is_some() => {
                    device.save_as("Note", &format!("{{\"v\":{step}}}"), kind, at)
                }
                0..=3 => device.save("Note", &format!("{text}[{step}]"), at),
                4 if !old.is_empty() => device.delete("Note", at),
                5 if kind.is_some() => device.save("Note", &text, at),
                5 if !old.is_empty() => device.save_as("Note", &text, Some("application/json"), at),
                6 if kind.is_none() && !old.is_empty() => device.save("Note", "", at),
                _ => drop(device.sync(&remote, &key).unwrap()),
            }
        }
        for _ in 0..2 {
            for device in &mut devices {
                device.sync(&remote, &key).unwrap();
            }
        }
        let [a, b, c] = devices;
        assert_eq!(a.disk, b.disk, "seed {seed}: {log:?}");
        assert_eq!(b.disk, c.disk, "seed {seed}: {log:?}");
    }
}

/// The texts of the saved copies of `title` on a device.
fn copies<'a>(device: &'a Device, title: &str) -> Vec<&'a str> {
    let prefix = format!("{title} (saved copy ");
    let titles = device.disk.keys().filter(|t| t.starts_with(&prefix));
    titles.filter_map(|t| device.text(t)).collect()
}

fn sync_all(devices: &mut [Device; 3], order: [usize; 3], remote: &FakeRemote, key: &WikiCrypto) {
    for _ in 0..3 {
        for i in order {
            devices[i].sync(remote, key).unwrap();
        }
    }
    assert_eq!(devices[0].disk, devices[1].disk, "order {order:?}");
    assert_eq!(devices[1].disk, devices[2].disk, "order {order:?}");
}

#[test]
fn both_notes_stay_when_two_devices_create_the_same_title() {
    let orders = [
        [0, 1, 2],
        [0, 2, 1],
        [1, 0, 2],
        [1, 2, 0],
        [2, 0, 1],
        [2, 1, 0],
    ];
    let key = wiki_key();
    for order in orders {
        let remote = FakeRemote::default();
        let mut devices = [Device::new(), Device::new(), Device::new()];
        devices[0].save("2026-12-26", "morning notes written on the laptop\n", 10);
        devices[1].save("2026-12-26", "phone call notes\n", 20);
        sync_all(&mut devices, order, &remote, &key);
        for device in &devices {
            assert_eq!(device.text("2026-12-26"), Some("phone call notes\n"));
            let lost = ["morning notes written on the laptop\n"];
            assert_eq!(copies(device, "2026-12-26"), lost);
            assert_eq!(device.disk.len(), 2);
        }

        devices[0].save("2026-12-26", "phone call notes\nand more\n", 30);
        sync_all(&mut devices, order, &remote, &key);
        assert_eq!(devices[2].disk.len(), 2);
    }
}

#[test]
fn a_deleted_saved_copy_stays_deleted() {
    let (remote, key) = (FakeRemote::default(), wiki_key());
    let (mut a, mut b) = (Device::new(), Device::new());
    a.save("Note", "one", 10);
    b.save("Note", "two", 20);
    settle(&mut a, &mut b, &remote, &key);
    let copy = a
        .disk
        .keys()
        .find(|t| t.contains("saved copy"))
        .unwrap()
        .clone();

    a.delete(&copy, 30);
    settle(&mut a, &mut b, &remote, &key);
    assert_eq!(b.disk.len(), 1);
}

#[test]
fn no_copy_is_kept_of_a_blank_equal_or_system_text() {
    let (remote, key) = (FakeRemote::default(), wiki_key());
    for (title, first, second) in [
        ("Blank", "  \n", "text"),
        ("Equal", "same", "same"),
        ("Spaces", "one two\n", "one  two"),
        ("$:/SiteTitle", "Mine", "Yours"),
    ] {
        let (mut a, mut b) = (Device::new(), Device::new());
        a.save(title, first, 10);
        b.save(title, second, 20);
        settle(&mut a, &mut b, &remote, &key);
        assert!(a.disk.keys().all(|t| !t.contains("saved copy")), "{title}");
    }
}

#[test]
fn a_copy_is_kept_when_only_the_shown_text_is_blank() {
    let (remote, key) = (FakeRemote::default(), wiki_key());
    let (mut a, mut b) = (Device::new(), Device::new());
    a.save("Note", "text", 10);
    b.save("Note", " ", 20);
    settle(&mut a, &mut b, &remote, &key);
    assert_eq!(copies(&a, "Note"), ["text"]);
}

#[test]
fn a_round_does_not_reread_a_note_whose_history_did_not_change() {
    let (remote, key) = (FakeRemote::default(), wiki_key());
    let (mut a, mut b) = (Device::new(), Device::new());
    a.save("Note", "one", 10);
    b.save("Note", "two", 20);
    settle(&mut a, &mut b, &remote, &key);
    a.sync(&remote, &key).unwrap();
    // Reading the history now fails.
    a.conn
        .execute(
            "UPDATE sync_text_histories SET snapshot = x'00' WHERE title = 'Note'",
            [],
        )
        .unwrap();
    a.sync(&remote, &key).unwrap();
}

#[test]
fn an_existing_database_gets_one_full_look() {
    let (remote, key) = (FakeRemote::default(), wiki_key());
    let mut a = Device::new();
    for (text, wall_ms) in [("one", 10), ("two", 20)] {
        let mut b = Device::new();
        b.save("Note", text, wall_ms);
        for (_, change) in store::outbox(&b.conn, ROOT, 10).unwrap() {
            local::merge_remote(&a.conn, ROOT, &change, None).unwrap();
        }
    }
    a.conn
        .execute_batch("DROP TABLE IF EXISTS sync_copy_pending")
        .unwrap();
    local::init_schema(&a.conn).unwrap();
    a.sync(&remote, &key).unwrap();
    assert_eq!(copies(&a, "Note"), ["one"]);
}

#[test]
fn no_copy_is_made_while_the_window_is_closed() {
    let (remote, key) = (FakeRemote::default(), wiki_key());
    let mut a = Device::new();
    for (text, wall_ms) in [("one", 10), ("two", 20)] {
        let mut b = Device::new();
        b.save("Note", text, wall_ms);
        for (_, change) in store::outbox(&b.conn, ROOT, 10).unwrap() {
            local::merge_remote(&a.conn, ROOT, &change, None).unwrap();
        }
    }
    remote.hidden.set(true);
    assert_eq!(a.sync(&remote, &key).unwrap().copied, 0);
    remote.hidden.set(false);
    assert_eq!(a.sync(&remote, &key).unwrap().copied, 1);
}
