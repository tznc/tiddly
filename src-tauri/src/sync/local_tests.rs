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
        text: None,
        asset: None,
        text_asset: None,
        entries: Default::default(),
    }
}

#[test]
fn unlinked_wikis_record_nothing() {
    let conn = conn();
    record_save(&conn, ROOT, "A", None, &fields(&[("text", "hi")]), 10).unwrap();
    record_delete(&conn, ROOT, "A", &fields(&[]), 11).unwrap();
    assert!(queued(&conn).is_empty());
    assert_eq!(linked_wiki(&conn, ROOT).unwrap(), None);
}

#[test]
fn a_remote_wiki_finds_its_local_folder() {
    let conn = conn();
    let remote_id = Uuid::from_u128(7);
    assert_eq!(wiki_root_for_remote(&conn, remote_id).unwrap(), None);
    link_wiki(&conn, ROOT, remote_id, &[], 10).unwrap();
    assert_eq!(
        wiki_root_for_remote(&conn, remote_id).unwrap().as_deref(),
        Some(ROOT)
    );
    assert_eq!(
        wiki_root_for_remote(&conn, Uuid::from_u128(8)).unwrap(),
        None
    );
}

#[test]
fn linking_queues_every_synced_tiddler() {
    let conn = conn();
    let remote_id = Uuid::from_u128(7);
    let tiddlers = vec![
        (
            "A".to_string(),
            fields(&[("title", "A"), ("caption", "hi")]),
        ),
        ("$:/StoryList".to_string(), fields(&[("list", "A")])),
    ];
    assert_eq!(link_wiki(&conn, ROOT, remote_id, &tiddlers, 10).unwrap(), 1);
    assert_eq!(linked_wiki(&conn, ROOT).unwrap(), Some(remote_id));
    let changes = queued(&conn);
    assert_eq!(changes.len(), 1);
    assert_eq!(changes[0].op, put_op(&[("caption", Some("hi"))]));
}

#[test]
fn deleting_a_draft_is_not_synced_but_deleting_a_note_titled_like_one_is() {
    let conn = conn();
    link_wiki(&conn, ROOT, Uuid::from_u128(7), &[], 10).unwrap();
    let draft = fields(&[("draft.of", "Plan")]);
    assert!(!record_delete(&conn, ROOT, "Draft of 'Plan'", &draft, 10).unwrap());
    let note = fields(&[("text", "a note")]);
    assert!(record_delete(&conn, ROOT, "Draft of 'Act One'", &note, 11).unwrap());
}

#[test]
fn saves_queue_only_changed_fields_with_increasing_clocks() {
    let conn = conn();
    link_wiki(&conn, ROOT, Uuid::from_u128(7), &[], 10).unwrap();
    let v1 = fields(&[("caption", "one"), ("tags", "x")]);
    let v2 = fields(&[("caption", "two"), ("tags", "x")]);
    record_save(&conn, ROOT, "A", None, &v1, 10).unwrap();
    record_save(&conn, ROOT, "A", Some(&v1), &v2, 10).unwrap();
    record_save(&conn, ROOT, "A", Some(&v2), &v2, 10).unwrap();
    record_save(&conn, ROOT, "$:/state/x", None, &v1, 10).unwrap();
    record_delete(&conn, ROOT, "A", &fields(&[]), 5).unwrap();

    let changes = queued(&conn);
    assert_eq!(
        changes.len(),
        3,
        "unchanged saves and state tiddlers are skipped"
    );
    assert_eq!(changes[1].op, put_op(&[("caption", Some("two"))]));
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

fn linked() -> Connection {
    let conn = conn();
    link_wiki(&conn, ROOT, Uuid::from_u128(7), &[], 1).unwrap();
    conn
}

#[test]
fn saved_text_is_sent_as_a_text_update() {
    let conn = linked();
    let saved = fields(&[("title", "A"), ("text", "hi"), ("tags", "x")]);
    record_save(&conn, ROOT, "A", None, &saved, 10).unwrap();

    let Op::Put { fields, text, .. } = &queued(&conn)[0].op else {
        panic!("expected a put");
    };
    assert!(!fields.contains_key("text"));
    assert_eq!(fields.get("tags"), Some(&Some("x".to_string())));
    assert!(text.is_some());
}

#[test]
fn concurrent_text_edits_on_two_devices_keep_both() {
    let (a, b) = (linked(), linked());
    let save = |conn: &Connection, old: Option<&str>, new: &str, wall_ms: u64| {
        let old = old.map(|text| fields(&[("title", "A"), ("text", text)]));
        let new = fields(&[("title", "A"), ("text", new)]);
        record_save(conn, ROOT, "A", old.as_ref(), &new, wall_ms).unwrap();
        let change = queued(conn).pop().unwrap();
        store::ack(conn, ROOT, i64::MAX).unwrap();
        change
    };
    let merge = |conn: &Connection, change: &Change, current: &str| {
        merge_remote(
            conn,
            ROOT,
            change,
            Some(&fields(&[("title", "A"), ("text", current)])),
        )
        .unwrap()
    };

    let base = save(&a, None, "one two three", 10);
    merge(&b, &base, "");
    let from_a = save(&a, Some("one two three"), "ONE two three", 20);
    let from_b = save(&b, Some("one two three"), "one two THREE", 21);

    let expected = Merge::Write(fields(&[("title", "A"), ("text", "ONE two THREE")]));
    assert_eq!(merge(&a, &from_b, "ONE two three"), expected);
    assert_eq!(merge(&b, &from_a, "one two THREE"), expected);
}

/// Applies `from`'s queued changes on `to` and returns `to`'s merged fields.
fn deliver(from: &Connection, to: &Connection, current: TwFields) -> TwFields {
    let mut fields = current;
    for change in queued(from) {
        if let Merge::Write(merged) = merge_remote(to, ROOT, &change, Some(&fields)).unwrap() {
            fields = merged;
        }
    }
    store::ack(from, ROOT, i64::MAX).unwrap();
    fields
}

#[test]
fn concurrent_edits_to_a_binary_tiddler_keep_one_whole_value() {
    let (a, b) = (linked(), linked());
    let png = |text: &str| fields(&[("title", "Pic"), ("type", "image/png"), ("text", text)]);
    record_save(&a, ROOT, "Pic", None, &png("iVBORw0KGgoAAAA"), 10).unwrap();
    let on_b = deliver(&a, &b, TwFields::new());
    assert_eq!(on_b["text"], "iVBORw0KGgoAAAA");

    record_save(
        &a,
        ROOT,
        "Pic",
        Some(&png("iVBORw0KGgoAAAA")),
        &png("iVBORw0KGgoBBBB"),
        20,
    )
    .unwrap();
    record_save(&b, ROOT, "Pic", Some(&on_b), &png("R0lGODlhCCCC"), 21).unwrap();
    let on_a = deliver(&b, &a, png("iVBORw0KGgoBBBB"));
    let on_b = deliver(&a, &b, png("R0lGODlhCCCC"));
    assert_eq!(on_a["text"], "R0lGODlhCCCC", "the later edit wins whole");
    assert_eq!(on_b["text"], "R0lGODlhCCCC");
}

/// A character merge of two JSON documents can produce invalid JSON (and an empty-looking
/// drawing), so JSON tiddlers sync like binary ones: the later edit wins whole.
fn concurrent_json_edits_keep_one_valid_document(content_type: &str) {
    let (a, b) = (linked(), linked());
    let doc = |text: &str| fields(&[("title", "D"), ("type", content_type), ("text", text)]);
    let base = "[\n  {\"id\": \"a\", \"x\": 0},\n  {\"id\": \"b\", \"text\": \"hello\"}\n]";
    let deleted_b = "[\n  {\"id\": \"a\", \"x\": 0}\n]";
    let edited_b =
        "[\n  {\"id\": \"a\", \"x\": 0},\n  {\"id\": \"b\", \"text\": \"hello world\"}\n]";
    record_save(&a, ROOT, "D", None, &doc(base), 10).unwrap();
    let on_b = deliver(&a, &b, TwFields::new());

    record_save(&a, ROOT, "D", Some(&doc(base)), &doc(deleted_b), 20).unwrap();
    record_save(&b, ROOT, "D", Some(&on_b), &doc(edited_b), 21).unwrap();
    let on_a = deliver(&b, &a, doc(deleted_b));
    let on_b = deliver(&a, &b, doc(edited_b));

    assert_eq!(on_a["text"], edited_b, "the later edit wins whole");
    assert_eq!(on_b["text"], edited_b);
    assert!(serde_json::from_str::<serde_json::Value>(&on_a["text"]).is_ok());
}

#[test]
fn concurrent_edits_to_a_drawing_keep_one_valid_scene() {
    concurrent_json_edits_keep_one_valid_document("application/vnd.excalidraw+json");
}

#[test]
fn concurrent_edits_to_a_json_tiddler_keep_one_valid_document() {
    concurrent_json_edits_keep_one_valid_document("application/json");
}

#[test]
fn an_older_text_edit_does_not_overwrite_a_newer_binary_value() {
    let (a, b) = (linked(), linked());
    let plain = fields(&[("title", "Pic"), ("text", "draft notes\n")]);
    record_save(&a, ROOT, "Pic", None, &plain, 10).unwrap();
    let on_b = deliver(&a, &b, TwFields::new());

    // b edits the text while a, later, turns the tiddler into an image.
    let edited = fields(&[("title", "Pic"), ("text", "draft notes\nmore\n")]);
    record_save(&b, ROOT, "Pic", Some(&on_b), &edited, 19).unwrap();
    let png = fields(&[
        ("title", "Pic"),
        ("type", "image/png"),
        ("text", "iVBORw0KGgo"),
    ]);
    record_save(&a, ROOT, "Pic", Some(&plain), &png, 20).unwrap();

    let on_a = deliver(&b, &a, png.clone());
    let on_b = deliver(&a, &b, edited);
    assert_eq!(on_a["text"], "iVBORw0KGgo");
    assert_eq!(on_b["text"], "iVBORw0KGgo");
    assert_eq!(on_b["type"], "image/png");
}

#[test]
fn a_save_that_fails_to_queue_leaves_no_trace_and_is_queued_on_retry() {
    let conn = conn();
    link_wiki(&conn, ROOT, Uuid::from_u128(7), &[], 1).unwrap();
    conn.execute_batch(
        "CREATE TRIGGER fail_outbox BEFORE INSERT ON sync_outbox
         BEGIN SELECT RAISE(ABORT, 'disk full'); END;",
    )
    .unwrap();
    let note = fields(&[("title", "A"), ("text", "hello"), ("caption", "c")]);
    assert!(record_save(&conn, ROOT, "A", None, &note, 10).is_err());

    conn.execute_batch("DROP TRIGGER fail_outbox").unwrap();
    assert!(record_save(&conn, ROOT, "A", None, &note, 11).unwrap());

    let other = Connection::open_in_memory().unwrap();
    init_schema(&other).unwrap();
    let mut merged = None;
    for change in queued(&conn) {
        if let Merge::Write(fields) =
            merge_remote(&other, "/other", &change, merged.as_ref()).unwrap()
        {
            merged = Some(fields);
        }
    }
    let merged = merged.expect("the retry reaches other devices");
    assert_eq!(merged["text"], "hello");
    assert_eq!(merged["caption"], "c");
}

#[test]
fn two_folders_of_one_wiki_are_never_backfilled() {
    let conn = conn();
    let sql = "INSERT INTO sync_links (wiki_root, remote_wiki_id) VALUES (?1, 'w')";
    conn.execute(sql, [ROOT]).unwrap();
    assert!(needs_backfill(&conn, ROOT).unwrap());
    conn.execute(sql, ["/other"]).unwrap();
    assert!(!needs_backfill(&conn, ROOT).unwrap());
}
