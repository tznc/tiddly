use rusqlite::Connection;
use uuid::Uuid;

use super::change::Hlc;
use super::store::StoreResult;
use super::text::{self, init_schema};

const ROOT: &str = "/wikis/a";
const TITLE: &str = "Note";

/// One device's local state.
fn device() -> Connection {
    let conn = Connection::open_in_memory().unwrap();
    init_schema(&conn).unwrap();
    conn
}

fn hlc(wall_ms: u64, device: u128) -> Hlc {
    Hlc {
        wall_ms,
        counter: 0,
        device: Uuid::from_u128(device),
    }
}

fn local_edit(
    conn: &Connection,
    root: &str,
    title: &str,
    new_text: &str,
    at: Hlc,
) -> StoreResult<Option<Vec<u8>>> {
    text::local_edit(conn, root, title, new_text, at, None)
}

fn apply_remote(
    conn: &Connection,
    root: &str,
    title: &str,
    update: &[u8],
    at: Hlc,
) -> StoreResult<Option<String>> {
    text::apply_remote(conn, root, title, update, at, None)
}

fn text(conn: &Connection, root: &str, title: &str) -> StoreResult<Option<String>> {
    text::text(conn, root, title, None)
}

fn edit(conn: &Connection, text: &str, at: Hlc) -> Vec<u8> {
    local_edit(conn, ROOT, TITLE, text, at)
        .unwrap()
        .expect("the edit changed the text")
}

#[test]
fn a_new_device_gets_the_text_from_the_first_update() {
    let (a, b) = (device(), device());
    let update = edit(&a, "hello", hlc(1, 1));

    let merged = apply_remote(&b, ROOT, TITLE, &update, hlc(1, 1)).unwrap();

    assert_eq!(merged.as_deref(), Some("hello"));
    assert_eq!(text(&b, ROOT, TITLE).unwrap().as_deref(), Some("hello"));
}

#[test]
fn an_edit_that_keeps_the_text_produces_no_update() {
    let a = device();
    edit(&a, "hello", hlc(1, 1));

    assert_eq!(
        local_edit(&a, ROOT, TITLE, "hello", hlc(2, 1)).unwrap(),
        None
    );
}

#[test]
fn concurrent_edits_to_shared_text_keep_both_edits() {
    let (a, b) = (device(), device());
    let base = edit(&a, "one two three", hlc(1, 1));
    apply_remote(&b, ROOT, TITLE, &base, hlc(1, 1)).unwrap();

    let from_a = edit(&a, "ONE two three", hlc(2, 1));
    let from_b = edit(&b, "one two THREE", hlc(2, 2));
    apply_remote(&a, ROOT, TITLE, &from_b, hlc(2, 2)).unwrap();
    apply_remote(&b, ROOT, TITLE, &from_a, hlc(2, 1)).unwrap();

    assert_eq!(
        text(&a, ROOT, TITLE).unwrap().as_deref(),
        Some("ONE two THREE")
    );
    assert_eq!(
        text(&b, ROOT, TITLE).unwrap(),
        text(&a, ROOT, TITLE).unwrap()
    );
}

#[test]
fn an_update_already_applied_changes_nothing() {
    let (a, b) = (device(), device());
    let update = edit(&a, "hello", hlc(1, 1));
    apply_remote(&b, ROOT, TITLE, &update, hlc(1, 1)).unwrap();

    assert_eq!(
        apply_remote(&b, ROOT, TITLE, &update, hlc(1, 1)).unwrap(),
        None
    );
    assert_eq!(text(&b, ROOT, TITLE).unwrap().as_deref(), Some("hello"));
}

#[test]
fn independent_creations_converge_on_the_later_history_without_duplicating_text() {
    // Both devices had the same tiddler before they linked the wiki.
    let (a, b) = (device(), device());
    let from_a = edit(&a, "same text", hlc(1, 1));
    let from_b = edit(&b, "same text", hlc(2, 2));

    // B's history is later, so A adopts it and B ignores A's.
    let merged_a = apply_remote(&a, ROOT, TITLE, &from_b, hlc(2, 2)).unwrap();
    let merged_b = apply_remote(&b, ROOT, TITLE, &from_a, hlc(1, 1)).unwrap();

    // Same text on both sides, so neither needs a disk write.
    assert_eq!((merged_a, merged_b), (None, None));

    // Later edits on either side now share one history.
    let a_edit = edit(&a, "same text, from a", hlc(3, 1));
    let b_edit = edit(&b, "from b: same text", hlc(3, 2));
    apply_remote(&a, ROOT, TITLE, &b_edit, hlc(3, 2)).unwrap();
    apply_remote(&b, ROOT, TITLE, &a_edit, hlc(3, 1)).unwrap();
    assert_eq!(
        text(&a, ROOT, TITLE).unwrap().as_deref(),
        Some("from b: same text, from a")
    );
    assert_eq!(
        text(&b, ROOT, TITLE).unwrap(),
        text(&a, ROOT, TITLE).unwrap()
    );
}

#[test]
fn a_third_device_picks_the_same_history_in_any_order() {
    let (a, b) = (device(), device());
    let from_a = edit(&a, "from a", hlc(1, 1));
    let from_b = edit(&b, "from b", hlc(2, 2));

    for order in [[(&from_a, 1), (&from_b, 2)], [(&from_b, 2), (&from_a, 1)]] {
        let c = device();
        for (update, at) in order {
            apply_remote(&c, ROOT, TITLE, update, hlc(at, at as u128)).unwrap();
        }
        assert_eq!(text(&c, ROOT, TITLE).unwrap().as_deref(), Some("from b"));
    }
}

#[test]
fn a_device_that_adopted_another_history_does_not_reuse_its_old_op_ids() {
    // A loses to B, then edits. C saw A's lost history first, then adopts
    // B's; A's new edit must still apply on C.
    let (a, b, c) = (device(), device(), device());
    let lost = edit(&a, "lost", hlc(1, 1));
    let winner = edit(&b, "kept", hlc(2, 2));
    apply_remote(&a, ROOT, TITLE, &winner, hlc(2, 2)).unwrap();
    let a_edit = edit(&a, "kept!", hlc(3, 1));

    apply_remote(&c, ROOT, TITLE, &lost, hlc(1, 1)).unwrap();
    apply_remote(&c, ROOT, TITLE, &winner, hlc(2, 2)).unwrap();
    apply_remote(&c, ROOT, TITLE, &a_edit, hlc(3, 1)).unwrap();

    assert_eq!(text(&c, ROOT, TITLE).unwrap().as_deref(), Some("kept!"));
}

#[test]
fn state_survives_a_restart() {
    let path = std::env::temp_dir().join(format!("tiddly-text-{}.db", Uuid::new_v4()));
    let first = {
        let conn = Connection::open(&path).unwrap();
        init_schema(&conn).unwrap();
        edit(&conn, "hello", hlc(1, 1))
    };
    let conn = Connection::open(&path).unwrap();
    let second = edit(&conn, "hello world", hlc(2, 1));

    let other = device();
    apply_remote(&other, ROOT, TITLE, &first, hlc(1, 1)).unwrap();
    apply_remote(&other, ROOT, TITLE, &second, hlc(2, 1)).unwrap();
    assert_eq!(
        text(&other, ROOT, TITLE).unwrap().as_deref(),
        Some("hello world")
    );
    std::fs::remove_file(path).ok();
}

#[test]
fn the_history_of_an_earlier_version_is_kept() {
    let a = device();
    let first = edit(&a, "hello", hlc(1, 1));
    a.execute_batch(
        "CREATE TABLE sync_field_clocks (wiki_root TEXT, title TEXT, field TEXT, hlc TEXT);
         CREATE TABLE sync_text_docs AS
             SELECT wiki_root, title, snapshot, peer, latest_hlc AS origin_hlc
             FROM sync_text_histories;
         DELETE FROM sync_text_histories;",
    )
    .unwrap();
    init_schema(&a).unwrap();

    let second = edit(&a, "hello world", hlc(2, 1));
    let b = device();
    apply_remote(&b, ROOT, TITLE, &first, hlc(1, 1)).unwrap();
    apply_remote(&b, ROOT, TITLE, &second, hlc(2, 1)).unwrap();
    assert_eq!(
        text(&b, ROOT, TITLE).unwrap().as_deref(),
        Some("hello world")
    );
}

#[test]
fn a_corrupt_update_is_an_error() {
    let a = device();
    assert!(apply_remote(&a, ROOT, TITLE, b"not loro", hlc(1, 1)).is_err());
}
