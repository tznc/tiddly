use std::{fs, path::Path};

use rusqlite::{params, Connection};
use tempfile::tempdir;
use tiddly_lib::{graph, AppCore, PlatformMode, TwFields};

fn field_map<const N: usize>(pairs: [(&str, &str); N]) -> TwFields {
    pairs
        .into_iter()
        .map(|(name, value)| (name.to_string(), value.to_string()))
        .collect()
}

fn write_tid(root: &Path, title: &str, body: &str, tags: &str, draft_of: Option<&str>) {
    let mut source = format!("title: {title}\n");
    if !tags.is_empty() {
        source.push_str(&format!("tags: {tags}\n"));
    }
    if let Some(draft) = draft_of {
        source.push_str(&format!("draft.of: {draft}\n"));
    }
    source.push('\n');
    source.push_str(body);
    source.push('\n');
    let file_name = title.replace("$:/", "$__").replace('/', "_");
    let path = root.join("tiddlers").join(format!("{file_name}.tid"));
    fs::write(path, source).unwrap();
}

fn open_conn(data_root: &Path) -> Connection {
    Connection::open(data_root.join("tiddly.db")).unwrap()
}

fn counts(conn: &Connection, wiki_root: &str) -> (usize, usize) {
    let nodes: usize = conn
        .query_row(
            "SELECT COUNT(*) FROM graph_nodes WHERE wiki_root = ?1",
            params![wiki_root],
            |row| row.get(0),
        )
        .unwrap();
    let edges: usize = conn
        .query_row(
            "SELECT COUNT(*) FROM graph_edges WHERE wiki_root = ?1",
            params![wiki_root],
            |row| row.get(0),
        )
        .unwrap();
    (nodes, edges)
}

#[test]
fn first_graph_read_runs_full_index_and_filters_system_and_draft_tiddlers() {
    let temp = tempdir().unwrap();
    let wiki_root = temp.path().join("wiki-a");
    fs::create_dir_all(wiki_root.join("tiddlers")).unwrap();
    write_tid(
        &wiki_root,
        "Alpha",
        "See [[Beta]] [[Beta]]",
        "project project $:/SystemTag",
        None,
    );
    write_tid(&wiki_root, "Beta", "Body", "", None);
    write_tid(&wiki_root, "$:/SysThing", "system", "", None);
    write_tid(&wiki_root, "Draft Note", "draft", "", Some("Alpha"));

    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();
    app.open_desktop_path(wiki_root.clone()).unwrap();

    let canonical = fs::canonicalize(wiki_root).unwrap();
    let wiki_root_str = canonical.display().to_string();
    let conn = app.indexed_connection().unwrap();

    let status = graph::status(&conn, &wiki_root_str).unwrap();
    assert!(status.ready);
    assert_eq!(status.mode, "startup");
    assert_eq!(status.node_count, 2);
    assert_eq!(status.edge_count, 2);

    let network = graph::network(&conn, &wiki_root_str).unwrap();
    assert_eq!(network.stats.node_count, 2);
    assert_eq!(network.stats.edge_count, 2);
}

#[test]
fn incremental_update_delete_and_rename_keep_index_consistent() {
    let temp = tempdir().unwrap();
    let wiki_root = temp.path().join("wiki-a");
    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();
    app.open_desktop_path(wiki_root.clone()).unwrap();

    app.put_tiddler(
        "Alpha",
        field_map([
            ("title", "Alpha"),
            ("text", "See [[Beta]]"),
            ("tags", "x x"),
        ]),
    )
    .unwrap();
    app.put_tiddler("Beta", field_map([("title", "Beta"), ("text", "Body")]))
        .unwrap();

    let canonical = fs::canonicalize(wiki_root).unwrap();
    let wiki_root_str = canonical.display().to_string();
    let conn = app.indexed_connection().unwrap();

    let alpha = app.get_tiddler("Alpha").unwrap();
    let beta = app.get_tiddler("Beta").unwrap();
    graph::incremental_upsert(&conn, &wiki_root_str, "Beta", &beta, "20260102000000000").unwrap();
    graph::incremental_upsert(&conn, &wiki_root_str, "Alpha", &alpha, "20260102000000000").unwrap();

    let before_delete = graph::network(&conn, &wiki_root_str).unwrap();
    assert_eq!(before_delete.stats.node_count, 3);
    assert!(before_delete.edges.iter().any(|edge| edge.source == "Alpha"
        && edge.target == "Beta"
        && edge.relation == "wikilink"));

    graph::incremental_delete(&conn, &wiki_root_str, "Beta", "20260103000000000").unwrap();
    let after_delete = graph::network(&conn, &wiki_root_str).unwrap();
    assert!(!after_delete.nodes.iter().any(|node| node.title == "Beta"));
    assert!(!after_delete
        .edges
        .iter()
        .any(|edge| edge.source == "Alpha" && edge.target == "Beta"));

    graph::incremental_delete(&conn, &wiki_root_str, "Alpha", "20260104000000000").unwrap();
    app.put_tiddler(
        "Gamma",
        field_map([("title", "Gamma"), ("text", "See [[Beta]]")]),
    )
    .unwrap();
    let gamma = app.get_tiddler("Gamma").unwrap();
    graph::incremental_upsert(&conn, &wiki_root_str, "Gamma", &gamma, "20260104000000000").unwrap();
    let status = graph::status(&conn, &wiki_root_str).unwrap();
    assert_eq!(status.mode, "incremental");
}

#[test]
fn full_reindex_and_status_are_scoped_per_wiki_root() {
    let conn = Connection::open_in_memory().unwrap();
    graph::init_schema(&conn).unwrap();

    let wiki_a = vec![
        (
            "A".to_string(),
            field_map([("title", "A"), ("text", "[[B]]"), ("tags", "x")]),
        ),
        (
            "B".to_string(),
            field_map([("title", "B"), ("text", "Body")]),
        ),
    ];
    let wiki_b = vec![(
        "Z".to_string(),
        field_map([("title", "Z"), ("text", "Body")]),
    )];

    graph::full_reindex(&conn, "wiki-a", &wiki_a, "20260101000000000", "startup").unwrap();
    graph::full_reindex(&conn, "wiki-b", &wiki_b, "20260101000000000", "startup").unwrap();

    let (nodes_a, edges_a) = counts(&conn, "wiki-a");
    let (nodes_b, edges_b) = counts(&conn, "wiki-b");
    assert_eq!((nodes_a, edges_a), (2, 2));
    assert_eq!((nodes_b, edges_b), (1, 0));
}

#[test]
fn node_detail_includes_tags_outgoing_and_backlinks_with_snippets() {
    let conn = Connection::open_in_memory().unwrap();
    graph::init_schema(&conn).unwrap();
    let notes = vec![
        (
            "Alpha".to_string(),
            field_map([
                ("title", "Alpha"),
                ("text", "Refer to [[Beta]] and keep detail visible."),
                ("tags", "tag-a"),
            ]),
        ),
        (
            "Beta".to_string(),
            field_map([
                ("title", "Beta"),
                ("text", "Primary node"),
                ("tags", "tag-b"),
            ]),
        ),
    ];
    graph::full_reindex(&conn, "wiki-a", &notes, "20260101000000000", "startup").unwrap();
    let detail = graph::node_detail(&conn, "wiki-a", "Beta", &notes).unwrap();
    assert_eq!(detail.tags, vec!["tag-b".to_string()]);
    assert_eq!(detail.outgoing.len(), 0);
    assert_eq!(detail.backlinks.len(), 1);
    assert_eq!(detail.backlinks[0].title, "Alpha");
    assert!(detail.backlinks[0].snippet.to_lowercase().contains("beta"));
}

#[test]
fn graph_write_failure_does_not_block_core_tiddler_save() {
    let temp = tempdir().unwrap();
    let wiki_root = temp.path().join("wiki-a");
    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();
    app.open_desktop_path(wiki_root.clone()).unwrap();

    app.put_tiddler(
        "SafeSave",
        field_map([("title", "SafeSave"), ("text", "Body with [[Missing]]")]),
    )
    .unwrap();
    let fields = app.get_tiddler("SafeSave").unwrap();
    let canonical = fs::canonicalize(wiki_root).unwrap();
    let wiki_root_str = canonical.display().to_string();
    let conn = open_conn(temp.path());
    conn.execute("DROP TABLE graph_edges", []).unwrap();

    let graph_err = graph::incremental_upsert(
        &conn,
        &wiki_root_str,
        "SafeSave",
        &fields,
        "20260105000000000",
    );
    assert!(graph_err.is_err());

    let saved = app.get_tiddler("SafeSave").unwrap();
    assert_eq!(saved.get("title").map(String::as_str), Some("SafeSave"));
}

#[test]
fn tree_cards_are_joined_to_their_parent_after_a_save_and_a_reindex() {
    let temp = tempdir().unwrap();
    let conn = open_conn(temp.path());
    graph::init_schema(&conn).unwrap();
    let card = |title: &str, parent: &str| {
        let fields = field_map([
            ("title", title),
            ("text", "Body"),
            ("tree-root", "Trip"),
            ("tree-parent", parent),
        ]);
        (title.to_string(), fields)
    };
    let notes = vec![
        card("Trip/Card 2", "Trip/Card 1"),
        card("Trip/Card 1", "Trip"),
        (
            "Trip".to_string(),
            field_map([("title", "Trip"), ("text", "")]),
        ),
        // A parent alone does not make a card.
        (
            "Loose".to_string(),
            field_map([("title", "Loose"), ("tree-parent", "Trip")]),
        ),
    ];
    let joined = |wiki: &str| -> Vec<(String, String, String)> {
        graph::network(&conn, wiki)
            .unwrap()
            .edges
            .into_iter()
            .map(|edge| (edge.source, edge.target, edge.relation))
            .collect()
    };
    let to = |source: &str, target: &str| (source.into(), target.into(), "card".into());
    let expected = vec![to("Trip/Card 1", "Trip"), to("Trip/Card 2", "Trip/Card 1")];

    graph::full_reindex(&conn, "full", &notes, "20260101000000000", "startup").unwrap();
    assert_eq!(joined("full"), expected);
    // Saved one by one, a card can come before its parent.
    for (title, fields) in &notes {
        graph::incremental_upsert(&conn, "saved", title, fields, "20260101000000000").unwrap();
    }
    assert_eq!(joined("saved"), expected);

    let detail = graph::node_detail(&conn, "full", "Trip", &notes).unwrap();
    assert!(detail.backlinks.is_empty());
}
