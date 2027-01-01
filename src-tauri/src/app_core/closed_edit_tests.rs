use super::{btree_map, AppCore, PlatformMode, DEFAULT_DESKTOP_WINDOW_LABEL as L, SYNC_BATCH_SIZE};
use crate::sync::crypto::WikiKey;
use crate::sync::engine::{memory::MemoryRemote, WikiCrypto};
use crate::sync::local;
use std::path::PathBuf;
use uuid::Uuid;

struct Device {
    data: PathBuf,
    wiki: PathBuf,
    core: AppCore,
}

impl Device {
    fn new(base: &std::path::Path, name: &str) -> Self {
        let (data, wiki) = (base.join(name).join("data"), base.join(name).join("wiki"));
        let mut core = AppCore::new(data.clone(), PlatformMode::Desktop).unwrap();
        core.open_desktop_path(wiki.clone()).unwrap();
        let wiki = wiki.canonicalize().unwrap();
        Self { data, wiki, core }
    }

    /// Closes the app, runs `meanwhile`, and starts the app again.
    fn restart(&mut self, meanwhile: impl FnOnce(&std::path::Path)) {
        self.core = AppCore::new(self.data.join("closed"), PlatformMode::Desktop).unwrap();
        meanwhile(&self.wiki.join("tiddlers"));
        self.core = AppCore::new(self.data.clone(), PlatformMode::Desktop).unwrap();
    }

    fn write(&mut self, title: &str, text: &str) {
        let store = self.core.wiki_store_for_invocation_mut(L).unwrap();
        store
            .save_tiddler(title, btree_map([("text", text)]))
            .unwrap();
    }

    /// What `tw_put_tiddler` does.
    fn save(&mut self, title: &str, text: &str) {
        self.put(title, &[("text", text)]);
    }

    fn put(&mut self, title: &str, fields: &[(&str, &str)]) {
        let old = self.get(title);
        let store = self.core.wiki_store_for_invocation_mut(L).unwrap();
        let fields = fields.iter().copied();
        store
            .save_tiddler(title, fields.map(|(k, v)| (k.into(), v.into())).collect())
            .unwrap();
        let new = self.get(title).unwrap();
        let conn = self.core.connection().unwrap();
        let root = self.wiki.display().to_string();
        let now = chrono::Utc::now().timestamp_millis() as u64;
        local::record_save(&conn, &root, title, old.as_ref(), &new, now).unwrap();
    }

    fn forget_hashes(&self) {
        let conn = self.core.connection().unwrap();
        conn.execute("DELETE FROM sync_hashes", []).unwrap();
    }

    /// Whether history has a version of "Note" with this tag.
    fn kept(&self, tag: &str) -> bool {
        let conn = self.core.connection().unwrap();
        let sql =
            "SELECT count(*) FROM tiddler_history WHERE title = 'Note' AND fields_json LIKE ?1";
        let like = format!("%\"tags\":\"{tag}\"%");
        conn.query_row(sql, [like], |row| row.get::<_, i64>(0))
            .unwrap()
            > 0
    }

    fn get(&self, title: &str) -> Option<crate::TwFields> {
        let store = self.core.wiki_store_for_invocation(L).unwrap();
        store.get_tiddler(title).ok()
    }

    fn text(&self, title: &str) -> String {
        self.get(title)
            .map_or_else(String::new, |f| f["text"].clone())
    }

    fn sync(&mut self, remote: &MemoryRemote, crypto: &WikiCrypto) {
        self.core.sync_wiki_for_window(L, remote, crypto).unwrap();
    }

    /// Replaces the file of "Note" with `text` under its header.
    fn set_text(&self, text: &str) {
        let file = self.wiki.join("tiddlers/Note.tid");
        let old = std::fs::read_to_string(&file).unwrap();
        let header = old.split_once("\n\n").unwrap().0;
        std::fs::write(file, format!("{header}\n\n{text}")).unwrap();
    }

    /// The rest of the sync, after which both devices must hold `text`.
    fn both_hold(&mut self, other: &mut Self, r: &MemoryRemote, c: &WikiCrypto, text: &str) {
        self.sync(r, c);
        other.sync(r, c);
        self.sync(r, c);
        assert_eq!(self.text("Note"), text);
        assert_eq!(other.text("Note"), text);
    }

    /// Whether history has a version of "Note" with this text.
    fn kept_text(&self, text: &str) -> bool {
        let conn = self.core.connection().unwrap();
        let sql = "SELECT count(*) FROM tiddler_history
                   WHERE title = 'Note' AND json_extract(fields_json, '$.text') = ?1";
        let versions: i64 = conn.query_row(sql, [text], |row| row.get(0)).unwrap();
        versions > 0
    }

    fn edit_file(&self, from: &str, to: &str) {
        let file = self.wiki.join("tiddlers/Note.tid");
        let text = std::fs::read_to_string(&file).unwrap();
        std::fs::write(file, text.replace(from, to)).unwrap();
    }
}

/// Two linked devices that both hold "Note".
fn pair() -> (tempfile::TempDir, Device, Device, MemoryRemote, WikiCrypto) {
    let temp = tempfile::tempdir().unwrap();
    let mut a = Device::new(temp.path(), "a");
    let mut b = Device::new(temp.path(), "b");
    let remote = MemoryRemote::default();
    let mut crypto = WikiCrypto::new(Uuid::from_u128(5), WikiKey::generate(), 1);
    let device = std::sync::Arc::new(crate::sync::identity::DeviceKeys::generate());
    let signer = (Uuid::from_u128(1), device.public().signing);
    crypto.signers.insert(Uuid::from_u128(6), signer);
    crypto.signer = Some((Uuid::from_u128(6), device));
    crypto.signers_fresh = true;
    a.core.link_wiki_for_window(L, crypto.wiki_id).unwrap();
    a.save("Note", "one\n");
    a.sync(&remote, &crypto);
    b.core.join_wiki_for_window(L, crypto.wiki_id).unwrap();
    b.sync(&remote, &crypto);
    (temp, a, b, remote, crypto)
}

#[test]
fn edits_and_unqueued_saves_upload_at_the_next_open() {
    let (_temp, mut a, mut b, remote, crypto) = pair();
    b.edit_file("one\n", "one\nOFFLINE LINE\n");
    b.write("Unqueued", "written before the crash");
    b.restart(|dir| {
        std::fs::write(dir.join("Outside.tid"), "title: Outside\n\nhello").unwrap();
    });
    b.sync(&remote, &crypto);
    a.sync(&remote, &crypto);
    assert_eq!(a.text("Note"), "one\nOFFLINE LINE\n");
    assert_eq!(a.text("Outside"), "hello");
    assert_eq!(a.text("Unqueued"), "written before the crash");
    a.save("Note", "one\nOFFLINE LINE\nfrom A\n");
    a.sync(&remote, &crypto);
    // The pull comes before the rescan.
    b.edit_file("one\n", "one\nEDITED IN VIM\n");
    b.sync(&remote, &crypto);
    let file = std::fs::read_to_string(b.wiki.join("tiddlers/Note.tid")).unwrap();
    assert!(file.contains("EDITED IN VIM") && file.contains("from A"));
}

#[test]
fn an_untouched_or_missing_file_queues_nothing_at_open() {
    let (_temp, mut a, mut b, remote, crypto) = pair();
    // Each of these reads back from its file differently.
    a.put("Note", &[("text", "one\n"), ("a:b", "v")]);
    a.put("Crlf", &[("text", "a\r\nb\r\n")]);
    let org = btree_map([("type", "text/x-org"), ("text", "* Trip\n"), ("x y", "z")]);
    let conn = a.core.connection().unwrap();
    let root = a.wiki.display().to_string();
    local::record_save(&conn, &root, "Trip", None, &org, 1).unwrap();
    a.sync(&remote, &crypto);
    b.sync(&remote, &crypto);
    let rows = remote.rows.borrow().len();
    for device in [&mut a, &mut b] {
        device.restart(|_| {});
        device.sync(&remote, &crypto);
    }
    b.restart(|dir| std::fs::remove_file(dir.join("Note.tid")).unwrap());
    b.sync(&remote, &crypto);
    assert_eq!(remote.rows.borrow().len(), rows);
}

#[test]
fn a_link_without_hashes_uploads_only_changed_text_and_keeps_a_copy() {
    let (_temp, mut a, mut b, remote, crypto) = pair();
    let rows = remote.rows.borrow().len();
    a.forget_hashes();
    a.restart(|_| {});
    a.sync(&remote, &crypto);
    assert_eq!(remote.rows.borrow().len(), rows);
    // A note that a joined wiki never shared stays private.
    b.write("Private diary", "secret");
    b.forget_hashes();
    b.edit_file("title: Note\n", "title: Note\ntags: offline\n");
    b.edit_file("one\n", "one\nOFFLINE LINE\n");
    b.restart(|_| {});
    b.sync(&remote, &crypto);
    a.sync(&remote, &crypto);
    assert_eq!(a.text("Note"), "one\nOFFLINE LINE\n");
    assert_eq!(a.text("Private diary"), "");
    assert!(b.kept("offline"));
}

#[test]
fn an_older_offline_edit_loses_to_a_newer_remote_one_and_is_kept() {
    let (_temp, mut a, mut b, remote, crypto) = pair();
    b.edit_file("title: Note\n", "title: Note\ntags: offline\n");
    std::thread::sleep(std::time::Duration::from_millis(50));
    a.put("Note", &[("text", "one\n"), ("tags", "newer")]);
    a.sync(&remote, &crypto);
    std::thread::sleep(std::time::Duration::from_millis(50));
    b.restart(|dir| std::fs::write(dir.join("A.tid"), "title: A\n\nlater").unwrap());
    b.sync(&remote, &crypto);
    a.sync(&remote, &crypto);
    assert_eq!(a.text("A"), "later");
    assert_eq!(a.get("Note").unwrap()["tags"], "newer");
    assert_eq!(b.get("Note").unwrap()["tags"], "newer");
    assert!(b.kept("offline"));
}

#[test]
fn a_crash_between_the_file_write_and_the_commit_repeats_no_text() {
    let (_temp, mut a, mut b, remote, crypto) = pair();
    a.save("Note", "one\ntwo\n");
    a.sync(&remote, &crypto);
    let conn = b.core.connection().unwrap();
    let crash = "CREATE TRIGGER crash BEFORE INSERT ON sync_hashes
                 BEGIN SELECT RAISE(ABORT, 'crash'); END";
    conn.execute_batch(crash).unwrap();
    assert!(b.core.sync_wiki_for_window(L, &remote, &crypto).is_err());
    conn.execute_batch("DROP TRIGGER crash").unwrap();
    drop(conn);
    b.restart(|_| {});
    assert_eq!(b.text("Note"), "one\ntwo\n");
    b.both_hold(&mut a, &remote, &crypto, "one\ntwo\n");
}

#[test]
fn a_folder_sync_that_brought_all_or_part_of_a_remote_edit_repeats_no_text() {
    let (all, part) = ("one\ntwo\nthree\n", "one\ntwo\n");
    let (typing, typed) = ("one\nHello wor", "one\nHello world\n");
    for (saves, file, while_closed, between) in [
        ([all, all], all, true, 0),
        ([all, all], part, true, 0),
        ([part, all], part, false, 0),
        ([part, "one\n2\n"], part, true, 0),
        ([typing, typed], typing, false, 0),
        ([part, all], all, true, SYNC_BATCH_SIZE + 1),
    ] {
        let (_temp, mut a, mut b, remote, crypto) = pair();
        a.save("Note", saves[0]);
        for other in 0..between {
            a.save(&format!("Other {other}"), "x");
        }
        a.save("Note", saves[1]);
        a.sync(&remote, &crypto);
        let rows = remote.rows.borrow().len();
        b.restart(|_| {});
        b.set_text(file);
        if while_closed {
            b.restart(|_| {});
            remote.hidden.set(true);
            b.sync(&remote, &crypto);
            remote.hidden.set(false);
        }
        b.both_hold(&mut a, &remote, &crypto, saves[1]);
        assert_eq!(remote.rows.borrow().len(), rows, "{saves:?} {file:?}");
        assert!(b.kept_text(file));
    }
}

#[test]
fn a_folder_sync_that_brought_one_outside_edit_to_both_devices_repeats_no_text() {
    let (_temp, mut a, mut b, remote, crypto) = pair();
    for device in [&mut a, &mut b] {
        device.set_text("one\ntwo\n");
        device.restart(|_| {});
    }
    a.both_hold(&mut b, &remote, &crypto, "one\ntwo\n");
}

#[test]
fn offline_edits_on_two_devices_both_stay_and_upload_later() {
    let (_temp, mut a, mut b, remote, crypto) = pair();
    a.save("Note", "from A\none\n");
    b.set_text("one\nfrom B\n");
    b.restart(|_| {});
    remote.offline.set(true);
    for _ in 0..2 {
        assert!(b.core.sync_wiki_for_window(L, &remote, &crypto).is_err());
        assert_eq!(b.text("Note"), "one\nfrom B\n");
        b.restart(|_| {});
    }
    remote.offline.set(false);
    a.sync(&remote, &crypto);
    b.both_hold(&mut a, &remote, &crypto, "from A\none\nfrom B\n");
}

#[test]
fn an_untouched_crlf_note_keeps_its_line_ends_without_hashes() {
    let (_temp, mut a, mut b, remote, crypto) = pair();
    a.save("Note", "one\r\ntwo\r\n");
    a.sync(&remote, &crypto);
    let rows = remote.rows.borrow().len();
    a.forget_hashes();
    a.restart(|_| {});
    a.sync(&remote, &crypto);
    b.sync(&remote, &crypto);
    assert_eq!(remote.rows.borrow().len(), rows);
}
