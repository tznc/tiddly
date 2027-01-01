use std::collections::BTreeMap;

use rusqlite::Connection;
use uuid::Uuid;

use super::change::{Change, Hlc, Op};
use super::store::*;

const ROOT: &str = "/wikis/a";

fn store() -> Connection {
    let conn = Connection::open_in_memory().unwrap();
    init_schema(&conn).unwrap();
    conn
}

fn hlc(wall_ms: u64) -> Hlc {
    Hlc {
        wall_ms,
        counter: 0,
        device: Uuid::from_u128(1),
    }
}

fn put(title: &str, wall_ms: u64, fields: &[(&str, Option<&str>)]) -> Change {
    Change {
        title: title.into(),
        hlc: hlc(wall_ms),
        op: Op::Put {
            fields: fields
                .iter()
                .map(|(k, v)| (k.to_string(), v.map(str::to_string)))
                .collect(),
            text: None,
            asset: None,
            text_asset: None,
            entries: Default::default(),
        },
    }
}

fn text_put(title: &str, wall_ms: u64, update: Vec<u8>) -> Change {
    Change {
        title: title.into(),
        hlc: hlc(wall_ms),
        op: Op::Put {
            fields: BTreeMap::new(),
            text: Some(update),
            asset: None,
            text_asset: None,
            entries: Default::default(),
        },
    }
}

/// A text update as another device would send it.
fn text_update(content: &str, wall_ms: u64) -> Vec<u8> {
    let other = store();
    super::text::local_edit(&other, ROOT, "A", content, hlc(wall_ms), None)
        .unwrap()
        .unwrap()
}

fn delete(title: &str, wall_ms: u64) -> Change {
    Change {
        title: title.into(),
        hlc: hlc(wall_ms),
        op: Op::Delete,
    }
}

fn updates(pairs: &[(&str, Option<&str>)]) -> Applied {
    Applied::Fields(
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.map(str::to_string)))
            .collect::<BTreeMap<_, _>>(),
    )
}

#[test]
fn newer_field_wins_and_older_is_ignored() {
    let conn = store();
    assert_eq!(
        apply(
            &conn,
            ROOT,
            &put("A", 10, &[("text", Some("v10")), ("tags", Some("x"))])
        )
        .unwrap(),
        updates(&[("tags", Some("x")), ("text", Some("v10"))])
    );
    assert_eq!(
        apply(
            &conn,
            ROOT,
            &put("A", 5, &[("text", Some("v5")), ("caption", Some("c"))])
        )
        .unwrap(),
        updates(&[("caption", Some("c"))])
    );
    assert_eq!(
        apply(&conn, ROOT, &put("A", 20, &[("text", Some("v20"))])).unwrap(),
        updates(&[("text", Some("v20"))])
    );
}

#[test]
fn reapplying_the_same_change_is_a_no_op() {
    let conn = store();
    let change = put("A", 10, &[("text", Some("hi"))]);
    apply(&conn, ROOT, &change).unwrap();
    assert_eq!(apply(&conn, ROOT, &change).unwrap(), Applied::Nothing);
}

#[test]
fn newer_delete_removes_the_tiddler() {
    let conn = store();
    apply(&conn, ROOT, &put("A", 10, &[("text", Some("hi"))])).unwrap();
    assert_eq!(
        apply(&conn, ROOT, &delete("A", 20)).unwrap(),
        Applied::Delete
    );
}

#[test]
fn delete_keeps_fields_edited_after_it() {
    let conn = store();
    apply(
        &conn,
        ROOT,
        &put("A", 10, &[("text", Some("hi")), ("tags", Some("x"))]),
    )
    .unwrap();
    apply(&conn, ROOT, &put("A", 30, &[("text", Some("later"))])).unwrap();
    assert_eq!(
        apply(&conn, ROOT, &delete("A", 20)).unwrap(),
        updates(&[("tags", None)])
    );
}

#[test]
fn edits_older_than_a_delete_do_not_resurrect_the_tiddler() {
    let conn = store();
    apply(&conn, ROOT, &put("A", 10, &[("text", Some("hi"))])).unwrap();
    apply(&conn, ROOT, &delete("A", 20)).unwrap();
    assert_eq!(
        apply(&conn, ROOT, &put("A", 15, &[("caption", Some("c"))])).unwrap(),
        Applied::Nothing
    );
    assert_eq!(
        apply(&conn, ROOT, &put("A", 25, &[("text", Some("back"))])).unwrap(),
        updates(&[("text", Some("back"))])
    );
}

#[test]
fn wikis_and_titles_are_independent() {
    let conn = store();
    apply(&conn, ROOT, &put("A", 10, &[("text", Some("hi"))])).unwrap();
    assert_ne!(
        apply(&conn, "/wikis/b", &put("A", 5, &[("text", Some("b"))])).unwrap(),
        Applied::Nothing
    );
    assert_ne!(
        apply(&conn, ROOT, &put("B", 5, &[("text", Some("b"))])).unwrap(),
        Applied::Nothing
    );
}

#[test]
fn local_changes_queue_in_order_until_acked() {
    let conn = store();
    let first = put("A", 10, &[("text", Some("1"))]);
    let second = delete("B", 11);
    record_local(&conn, ROOT, &first).unwrap();
    record_local(&conn, ROOT, &second).unwrap();
    record_local(&conn, "/wikis/b", &first).unwrap();

    let pending = outbox(&conn, ROOT, 10).unwrap();
    assert_eq!(
        pending.iter().map(|(_, c)| c.clone()).collect::<Vec<_>>(),
        vec![first.clone(), second]
    );
    assert_eq!(outbox(&conn, ROOT, 1).unwrap().len(), 1);

    ack(&conn, ROOT, pending[0].0).unwrap();
    assert_eq!(outbox(&conn, ROOT, 10).unwrap().len(), 1);
    assert_eq!(outbox(&conn, "/wikis/b", 10).unwrap().len(), 1);

    // The recorded change also set the field clocks, so its echo from the
    // server is ignored.
    assert_eq!(apply(&conn, ROOT, &first).unwrap(), Applied::Nothing);
}

#[test]
fn cursor_starts_at_zero_and_persists() {
    let conn = store();
    assert_eq!(cursor(&conn, ROOT).unwrap(), 0);
    set_cursor(&conn, ROOT, 42).unwrap();
    set_cursor(&conn, ROOT, 43).unwrap();
    assert_eq!(cursor(&conn, ROOT).unwrap(), 43);
    assert_eq!(cursor(&conn, "/wikis/b").unwrap(), 0);
}

#[test]
fn text_updates_merge_and_report_the_merged_text() {
    let conn = store();
    let applied = apply(&conn, ROOT, &text_put("A", 10, text_update("hello", 10))).unwrap();
    assert_eq!(applied, updates(&[("text", Some("hello"))]));
}

#[test]
fn text_updates_older_than_a_delete_are_ignored() {
    let conn = store();
    apply(&conn, ROOT, &delete("A", 20)).unwrap();
    let applied = apply(&conn, ROOT, &text_put("A", 10, text_update("hello", 10))).unwrap();
    assert_eq!(applied, Applied::Nothing);
}

#[test]
fn a_delete_older_than_a_text_edit_keeps_the_text() {
    let conn = store();
    apply(&conn, ROOT, &text_put("A", 20, text_update("hello", 20))).unwrap();
    assert_eq!(
        apply(&conn, ROOT, &delete("A", 10)).unwrap(),
        Applied::Nothing
    );
    assert_eq!(
        super::text::text(&conn, ROOT, "A", text_floor(&conn, ROOT, "A").unwrap())
            .unwrap()
            .as_deref(),
        Some("hello")
    );
}

#[test]
fn a_newer_delete_hides_the_text_history() {
    let conn = store();
    apply(&conn, ROOT, &text_put("A", 10, text_update("hello", 10))).unwrap();
    assert_eq!(
        apply(&conn, ROOT, &delete("A", 20)).unwrap(),
        Applied::Delete
    );
    assert_eq!(
        super::text::text(&conn, ROOT, "A", text_floor(&conn, ROOT, "A").unwrap()).unwrap(),
        None
    );
}

#[test]
fn a_failed_commit_rolls_back_and_leaves_no_open_transaction() {
    let conn = Connection::open_in_memory().unwrap();
    conn.execute_batch(
        "PRAGMA foreign_keys = ON;
         CREATE TABLE parent (id INTEGER PRIMARY KEY);
         CREATE TABLE child (parent INTEGER REFERENCES parent (id) DEFERRABLE INITIALLY DEFERRED);",
    )
    .unwrap();
    // The deferred foreign key is only checked at COMMIT, so the commit fails.
    let result = atomic(&conn, |conn| {
        conn.execute("INSERT INTO child (parent) VALUES (1)", [])
            .map_err(|e| e.to_string())
    });
    assert!(result.is_err());
    assert!(conn.is_autocommit(), "the transaction is rolled back");
    let rows: i64 = conn
        .query_row("SELECT COUNT(*) FROM child", [], |r| r.get(0))
        .unwrap();
    assert_eq!(rows, 0);
}

#[test]
fn a_panic_inside_atomic_rolls_back() {
    let conn = Connection::open_in_memory().unwrap();
    conn.execute_batch("CREATE TABLE t (x INTEGER)").unwrap();
    let panicked = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let _ = atomic(&conn, |conn| -> StoreResult<()> {
            conn.execute("INSERT INTO t VALUES (1)", []).unwrap();
            panic!("step failed");
        });
    }));
    assert!(panicked.is_err());
    assert!(conn.is_autocommit());
    let rows: i64 = conn
        .query_row("SELECT COUNT(*) FROM t", [], |r| r.get(0))
        .unwrap();
    assert_eq!(rows, 0);
}
