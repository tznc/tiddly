use rusqlite::Connection;
use uuid::Uuid;

use super::change::{Change, Hlc, Op};
use super::local::*;
use super::store;
use crate::TwFields;

const ROOT: &str = "/wikis/a";

fn conn() -> Connection {
    let conn = Connection::open_in_memory().unwrap();
    init_schema(&conn).unwrap();
    conn
}

fn fields(pairs: &[(&str, &str)]) -> TwFields {
    pairs
        .iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
}

fn queued(conn: &Connection) -> Vec<Change> {
    store::outbox(conn, ROOT, 100)
        .unwrap()
        .into_iter()
        .map(|(_, c)| c)
        .collect()
}

fn remote(title: &str, wall_ms: u64, op: Op) -> Change {
    Change {
        title: title.into(),
        hlc: Hlc {
            wall_ms,
            counter: 0,
            device: Uuid::from_u128(99),
        },
        op,
    }
}

fn put_op(pairs: &[(&str, Option<&str>)]) -> Op {
    Op::Put {
        fields: pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.map(str::to_string)))
            .collect(),
    }
}

#[test]
fn unlinked_wikis_record_nothing() {
    let conn = conn();
    record_save(&conn, ROOT, "A", None, &fields(&[("text", "hi")]), 10).unwrap();
    record_delete(&conn, ROOT, "A", 11).unwrap();
    assert!(queued(&conn).is_empty());
    assert_eq!(linked_wiki(&conn, ROOT).unwrap(), None);
}

#[test]
fn linking_queues_every_synced_tiddler() {
    let conn = conn();
    let remote_id = Uuid::from_u128(7);
    let tiddlers = vec![
        ("A".to_string(), fields(&[("title", "A"), ("text", "hi")])),
        ("$:/StoryList".to_string(), fields(&[("list", "A")])),
    ];
    assert_eq!(link_wiki(&conn, ROOT, remote_id, &tiddlers, 10).unwrap(), 1);
    assert_eq!(linked_wiki(&conn, ROOT).unwrap(), Some(remote_id));
    let changes = queued(&conn);
    assert_eq!(changes.len(), 1);
    assert_eq!(changes[0].op, put_op(&[("text", Some("hi"))]));
}

#[test]
fn saves_queue_only_changed_fields_with_increasing_clocks() {
    let conn = conn();
    link_wiki(&conn, ROOT, Uuid::from_u128(7), &[], 10).unwrap();
    let v1 = fields(&[("text", "one"), ("tags", "x")]);
    let v2 = fields(&[("text", "two"), ("tags", "x")]);
    record_save(&conn, ROOT, "A", None, &v1, 10).unwrap();
    record_save(&conn, ROOT, "A", Some(&v1), &v2, 10).unwrap();
    record_save(&conn, ROOT, "A", Some(&v2), &v2, 10).unwrap();
    record_save(&conn, ROOT, "$:/state/x", None, &v1, 10).unwrap();
    record_delete(&conn, ROOT, "A", 5).unwrap();

    let changes = queued(&conn);
    assert_eq!(
        changes.len(),
        3,
        "unchanged saves and state tiddlers are skipped"
    );
    assert_eq!(changes[1].op, put_op(&[("text", Some("two"))]));
    assert_eq!(changes[2].op, Op::Delete);
    assert!(changes[0].hlc < changes[1].hlc && changes[1].hlc < changes[2].hlc);
}

#[test]
fn device_id_is_stable() {
    let conn = conn();
    link_wiki(&conn, ROOT, Uuid::from_u128(7), &[], 10).unwrap();
    record_save(&conn, ROOT, "A", None, &fields(&[("text", "1")]), 10).unwrap();
    record_save(&conn, ROOT, "B", None, &fields(&[("text", "1")]), 10).unwrap();
    let changes = queued(&conn);
    assert_eq!(changes[0].hlc.device, changes[1].hlc.device);
    assert_eq!(changes[0].hlc.device, device_id(&conn).unwrap());
}

#[test]
fn remote_put_merges_into_current_fields() {
    let conn = conn();
    let current = fields(&[("title", "A"), ("text", "local"), ("revision", "3")]);
    let out = merge_remote(
        &conn,
        ROOT,
        &remote("A", 50, put_op(&[("tags", Some("x")), ("caption", None)])),
        Some(&current),
    )
    .unwrap();
    assert_eq!(
        out,
        Merge::Write(fields(&[
            ("title", "A"),
            ("text", "local"),
            ("revision", "3"),
            ("tags", "x")
        ]))
    );
}

#[test]
fn remote_put_creates_missing_tiddler() {
    let conn = conn();
    let out = merge_remote(
        &conn,
        ROOT,
        &remote("New", 50, put_op(&[("text", Some("hi"))])),
        None,
    )
    .unwrap();
    assert_eq!(
        out,
        Merge::Write(fields(&[("title", "New"), ("text", "hi")]))
    );
}

#[test]
fn remote_delete_and_losing_changes() {
    let conn = conn();
    link_wiki(&conn, ROOT, Uuid::from_u128(7), &[], 10).unwrap();
    let current = fields(&[("title", "A"), ("text", "hi")]);
    assert_eq!(
        merge_remote(&conn, ROOT, &remote("A", 50, Op::Delete), Some(&current)).unwrap(),
        Merge::Delete
    );
    assert_eq!(
        merge_remote(
            &conn,
            ROOT,
            &remote("A", 40, put_op(&[("text", Some("old"))])),
            None
        )
        .unwrap(),
        Merge::Unchanged
    );
}

#[test]
fn local_changes_after_a_remote_one_order_after_it() {
    let conn = conn();
    link_wiki(&conn, ROOT, Uuid::from_u128(7), &[], 10).unwrap();
    let incoming = remote("A", 1_000_000, put_op(&[("text", Some("remote"))]));
    merge_remote(&conn, ROOT, &incoming, None).unwrap();
    // Local wall clock is behind the remote device's.
    record_save(
        &conn,
        ROOT,
        "A",
        Some(&fields(&[("text", "remote")])),
        &fields(&[("text", "local")]),
        10,
    )
    .unwrap();
    assert!(queued(&conn)[0].hlc > incoming.hlc);
}
