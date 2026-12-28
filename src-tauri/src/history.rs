//! Version history: every save/delete of a tiddler is snapshotted into
//! `tiddler_history` (SQLite), keyed by `(wiki_root, title)`. Restoring a
//! version re-saves its fields through the normal save path, so a restore
//! itself becomes a new history entry rather than mutating past rows.

use rusqlite::{params, Connection};

use crate::TwFields;

/// Oldest snapshots beyond this count (per wiki/title) are pruned on insert,
/// so a frequently-edited tiddler can't grow the registry db unbounded.
const MAX_VERSIONS_PER_TITLE: i64 = 10;

pub const CHANGE_TYPE_SAVE: &str = "save";
pub const CHANGE_TYPE_DELETE: &str = "delete";
/// The text from before another program changed or removed the note.
pub const CHANGE_TYPE_OUTSIDE: &str = "outside";

#[derive(Clone, Debug)]
pub struct HistoryVersionSummary {
    pub id: i64,
    pub change_type: String,
    pub snapshot_at: String,
    pub revision: Option<String>,
    /// The member whose signed change this was; `None` when made here.
    pub author: Option<String>,
}

pub fn init_schema(connection: &Connection) -> Result<(), String> {
    connection
        .execute_batch(
            "
            CREATE TABLE IF NOT EXISTS tiddler_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                wiki_root TEXT NOT NULL,
                title TEXT NOT NULL,
                revision TEXT,
                change_type TEXT NOT NULL,
                snapshot_at TEXT NOT NULL,
                fields_json TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_tiddler_history_lookup
                ON tiddler_history (wiki_root, title, id DESC);
            ",
        )
        .map_err(|error| error.to_string())?;
    add_author_column(connection)
}

/// Tables from before attribution lack `author`.
fn add_author_column(connection: &Connection) -> Result<(), String> {
    let has_author = connection
        .prepare("SELECT 1 FROM pragma_table_info('tiddler_history') WHERE name = 'author'")
        .and_then(|mut statement| statement.exists([]))
        .map_err(|error| error.to_string())?;
    if has_author {
        return Ok(());
    }
    connection
        .execute("ALTER TABLE tiddler_history ADD COLUMN author TEXT", [])
        .map(|_| ())
        .map_err(|error| error.to_string())
}

/// Snapshots `fields` as the state of `title` at `timestamp`. For a delete,
/// `fields` should be the tiddler's fields as they were immediately before
/// removal, so restoring that row resurrects it.
pub fn record_snapshot(
    connection: &Connection,
    wiki_root: &str,
    title: &str,
    fields: &TwFields,
    change_type: &str,
    timestamp: &str,
) -> Result<(), String> {
    insert_snapshot(
        connection,
        wiki_root,
        title,
        fields,
        change_type,
        timestamp,
        None,
    )
}

/// As [`record_snapshot`], for a change pulled from `author`'s device.
pub fn record_remote_snapshot(
    connection: &Connection,
    wiki_root: &str,
    title: &str,
    fields: &TwFields,
    change_type: &str,
    timestamp: &str,
    author: &str,
) -> Result<(), String> {
    insert_snapshot(
        connection,
        wiki_root,
        title,
        fields,
        change_type,
        timestamp,
        Some(author),
    )
}

fn insert_snapshot(
    connection: &Connection,
    wiki_root: &str,
    title: &str,
    fields: &TwFields,
    change_type: &str,
    timestamp: &str,
    author: Option<&str>,
) -> Result<(), String> {
    let revision = fields.get("revision").cloned();
    let fields_json = serde_json::to_string(fields).map_err(|error| error.to_string())?;
    connection
        .execute(
            "
            INSERT INTO tiddler_history (wiki_root, title, revision, change_type, snapshot_at, fields_json, author)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
            ",
            params![wiki_root, title, revision, change_type, timestamp, fields_json, author],
        )
        .map_err(|error| error.to_string())?;
    prune_old_versions(connection, wiki_root, title)
}

/// Moves the versions of a renamed note to its new title. Run it after the old title is
/// deleted: the version that this delete wrote is dropped. Versions that the new title
/// already has stay, and ids put both in the order they were made.
pub fn rename(
    connection: &Connection,
    wiki_root: &str,
    from: &str,
    to: &str,
) -> Result<(), String> {
    if from == to {
        return Ok(());
    }
    connection
        .execute(
            "
            DELETE FROM tiddler_history
            WHERE change_type = ?3 AND id = (
                SELECT max(id) FROM tiddler_history WHERE wiki_root = ?1 AND title = ?2
            )
            ",
            params![wiki_root, from, CHANGE_TYPE_DELETE],
        )
        .map_err(|error| error.to_string())?;
    // Each new note reuses an "Untitled" title, so what came before a delete is another note's.
    let unnamed = from.strip_prefix("Untitled").is_some_and(|rest| {
        rest.is_empty()
            || rest
                .strip_prefix(' ')
                .is_some_and(|n| n.parse::<u32>().is_ok())
    });
    connection
        .execute(
            "
            UPDATE tiddler_history SET title = ?3
            WHERE wiki_root = ?1 AND title = ?2 AND id > coalesce((
                SELECT max(id) FROM tiddler_history
                WHERE ?4 AND wiki_root = ?1 AND title = ?2 AND change_type = ?5
            ), 0)
            ",
            params![wiki_root, from, to, unnamed, CHANGE_TYPE_DELETE],
        )
        .map_err(|error| error.to_string())?;
    prune_old_versions(connection, wiki_root, to)
}

fn prune_old_versions(connection: &Connection, wiki_root: &str, title: &str) -> Result<(), String> {
    connection
        .execute(
            "
            DELETE FROM tiddler_history
            WHERE wiki_root = ?1 AND title = ?2 AND id NOT IN (
                SELECT id FROM tiddler_history
                WHERE wiki_root = ?1 AND title = ?2
                ORDER BY id DESC
                LIMIT ?3
            )
            ",
            params![wiki_root, title, MAX_VERSIONS_PER_TITLE],
        )
        .map(|_| ())
        .map_err(|error| error.to_string())
}

pub fn list_versions(
    connection: &Connection,
    wiki_root: &str,
    title: &str,
) -> Result<Vec<HistoryVersionSummary>, String> {
    let mut statement = connection
        .prepare(
            "
            SELECT id, change_type, snapshot_at, revision, author
            FROM tiddler_history
            WHERE wiki_root = ?1 AND title = ?2
            ORDER BY id DESC
            ",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map(params![wiki_root, title], |row| {
            Ok(HistoryVersionSummary {
                id: row.get(0)?,
                change_type: row.get(1)?,
                snapshot_at: row.get(2)?,
                revision: row.get(3)?,
                author: row.get(4)?,
            })
        })
        .map_err(|error| error.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())
}

/// One version in the wiki-wide activity feed.
#[derive(Clone, Debug)]
pub struct ActivityEntry {
    pub id: i64,
    pub title: String,
    pub change_type: String,
    pub snapshot_at: String,
    pub author: Option<String>,
}

/// The newest `limit` versions of the wiki's own tiddlers (not `$:/`
/// system tiddlers), across titles.
pub fn recent_activity(
    connection: &Connection,
    wiki_root: &str,
    limit: i64,
) -> Result<Vec<ActivityEntry>, String> {
    let mut statement = connection
        .prepare(
            "
            SELECT id, title, change_type, snapshot_at, author
            FROM tiddler_history
            WHERE wiki_root = ?1 AND substr(title, 1, 2) <> '$:'
            ORDER BY id DESC
            LIMIT ?2
            ",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map(params![wiki_root, limit], |row| {
            Ok(ActivityEntry {
                id: row.get(0)?,
                title: row.get(1)?,
                change_type: row.get(2)?,
                snapshot_at: row.get(3)?,
                author: row.get(4)?,
            })
        })
        .map_err(|error| error.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())
}

pub fn get_version(
    connection: &Connection,
    wiki_root: &str,
    title: &str,
    version_id: i64,
) -> Result<TwFields, String> {
    let fields_json: String = connection
        .query_row(
            "
            SELECT fields_json FROM tiddler_history
            WHERE wiki_root = ?1 AND title = ?2 AND id = ?3
            ",
            params![wiki_root, title, version_id],
            |row| row.get(0),
        )
        .map_err(|error| error.to_string())?;
    serde_json::from_str::<TwFields>(&fields_json).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_core::btree_map;

    fn memory_connection() -> Connection {
        let connection = Connection::open_in_memory().expect("open in-memory sqlite");
        init_schema(&connection).expect("init schema");
        connection
    }

    #[test]
    fn records_and_lists_versions_newest_first() {
        let connection = memory_connection();
        let fields_v1 = btree_map([("title", "Note"), ("text", "one"), ("revision", "1")]);
        let fields_v2 = btree_map([("title", "Note"), ("text", "two"), ("revision", "2")]);
        record_snapshot(
            &connection,
            "/wiki",
            "Note",
            &fields_v1,
            CHANGE_TYPE_SAVE,
            "2026-01-01",
        )
        .unwrap();
        record_snapshot(
            &connection,
            "/wiki",
            "Note",
            &fields_v2,
            CHANGE_TYPE_SAVE,
            "2026-01-02",
        )
        .unwrap();

        let versions = list_versions(&connection, "/wiki", "Note").unwrap();
        assert_eq!(versions.len(), 2);
        assert_eq!(versions[0].revision.as_deref(), Some("2"));
        assert_eq!(versions[1].revision.as_deref(), Some("1"));
    }

    #[test]
    fn remote_versions_name_their_author_and_local_ones_do_not() {
        let connection = memory_connection();
        let fields = btree_map([("title", "Note"), ("text", "a")]);
        record_snapshot(
            &connection,
            "/wiki",
            "Note",
            &fields,
            CHANGE_TYPE_SAVE,
            "2026-01-01",
        )
        .unwrap();
        record_remote_snapshot(
            &connection,
            "/wiki",
            "Note",
            &fields,
            CHANGE_TYPE_SAVE,
            "2026-01-02",
            "u-gina",
        )
        .unwrap();

        let versions = list_versions(&connection, "/wiki", "Note").unwrap();
        assert_eq!(versions[0].author.as_deref(), Some("u-gina"));
        assert_eq!(versions[1].author, None);
    }

    #[test]
    fn recent_activity_lists_user_tiddlers_across_titles_newest_first() {
        let connection = memory_connection();
        let note = btree_map([("title", "Note"), ("text", "a")]);
        let plan = btree_map([("title", "Plan"), ("text", "b")]);
        let story = btree_map([("title", "$:/StoryList"), ("text", "")]);
        record_snapshot(
            &connection,
            "/wiki",
            "Note",
            &note,
            CHANGE_TYPE_SAVE,
            "20260101000000000",
        )
        .unwrap();
        record_snapshot(
            &connection,
            "/wiki",
            "$:/StoryList",
            &story,
            CHANGE_TYPE_SAVE,
            "20260101000001000",
        )
        .unwrap();
        record_remote_snapshot(
            &connection,
            "/wiki",
            "Plan",
            &plan,
            CHANGE_TYPE_DELETE,
            "20260101000002000",
            "u-gina",
        )
        .unwrap();
        record_snapshot(
            &connection,
            "/other",
            "Elsewhere",
            &note,
            CHANGE_TYPE_SAVE,
            "20260101000003000",
        )
        .unwrap();

        let activity = recent_activity(&connection, "/wiki", 10).unwrap();
        let rows: Vec<_> = activity
            .iter()
            .map(|a| {
                (
                    a.title.as_str(),
                    a.change_type.as_str(),
                    a.author.as_deref(),
                )
            })
            .collect();
        assert_eq!(
            rows,
            [("Plan", "delete", Some("u-gina")), ("Note", "save", None)]
        );
        assert_eq!(recent_activity(&connection, "/wiki", 1).unwrap().len(), 1);
    }

    #[test]
    fn a_history_table_from_before_authors_gains_the_column() {
        let connection = Connection::open_in_memory().unwrap();
        connection
            .execute_batch(
                "CREATE TABLE tiddler_history (id INTEGER PRIMARY KEY AUTOINCREMENT, wiki_root TEXT NOT NULL,
                 title TEXT NOT NULL, revision TEXT, change_type TEXT NOT NULL, snapshot_at TEXT NOT NULL,
                 fields_json TEXT NOT NULL);
                 INSERT INTO tiddler_history (wiki_root, title, change_type, snapshot_at, fields_json)
                 VALUES ('/wiki', 'Old', 'save', '2025-01-01', '{}');",
            )
            .unwrap();
        init_schema(&connection).unwrap();
        init_schema(&connection).unwrap();
        assert_eq!(
            list_versions(&connection, "/wiki", "Old").unwrap()[0].author,
            None
        );
    }

    #[test]
    fn get_version_returns_snapshotted_fields() {
        let connection = memory_connection();
        let fields = btree_map([("title", "Note"), ("text", "hello"), ("revision", "1")]);
        record_snapshot(
            &connection,
            "/wiki",
            "Note",
            &fields,
            CHANGE_TYPE_SAVE,
            "2026-01-01",
        )
        .unwrap();
        let id = list_versions(&connection, "/wiki", "Note").unwrap()[0].id;

        let restored = get_version(&connection, "/wiki", "Note", id).unwrap();
        assert_eq!(restored.get("text").map(String::as_str), Some("hello"));
    }

    #[test]
    fn different_wiki_roots_do_not_share_history() {
        let connection = memory_connection();
        let fields = btree_map([("title", "Note"), ("text", "a"), ("revision", "1")]);
        record_snapshot(
            &connection,
            "/wiki-a",
            "Note",
            &fields,
            CHANGE_TYPE_SAVE,
            "2026-01-01",
        )
        .unwrap();
        assert!(list_versions(&connection, "/wiki-b", "Note")
            .unwrap()
            .is_empty());
    }

    fn record(connection: &Connection, title: &str, text: &str, change_type: &str) {
        let fields = btree_map([("title", title), ("text", text)]);
        record_snapshot(
            connection,
            "/wiki",
            title,
            &fields,
            change_type,
            "2026-01-01",
        )
        .unwrap();
    }

    /// Newest first; a delete is marked with `-`.
    fn texts(connection: &Connection, title: &str) -> Vec<String> {
        list_versions(connection, "/wiki", title)
            .unwrap()
            .into_iter()
            .map(|version| {
                let fields = get_version(connection, "/wiki", title, version.id).unwrap();
                let mark = if version.change_type == CHANGE_TYPE_DELETE {
                    "-"
                } else {
                    ""
                };
                format!("{mark}{}", fields["text"])
            })
            .collect()
    }

    #[test]
    fn a_rename_takes_the_versions_along_and_drops_its_delete_of_the_old_title() {
        let connection = memory_connection();
        record(&connection, "soup", "older note", CHANGE_TYPE_SAVE);
        record(&connection, "soup", "older note", CHANGE_TYPE_DELETE);
        record(&connection, "Recipe", "v1", CHANGE_TYPE_SAVE);
        record(&connection, "soup", "v2", CHANGE_TYPE_SAVE);
        record(&connection, "Recipe", "v1", CHANGE_TYPE_DELETE);

        rename(&connection, "/wiki", "Recipe", "soup").unwrap();
        assert!(texts(&connection, "Recipe").is_empty());
        assert_eq!(
            texts(&connection, "soup"),
            ["v2", "v1", "-older note", "older note"]
        );

        // Only the letter case differs, then back again. The live note's save is not dropped.
        rename(&connection, "/wiki", "soup", "Soup").unwrap();
        assert!(texts(&connection, "soup").is_empty());
        rename(&connection, "/wiki", "Soup", "soup").unwrap();
        rename(&connection, "/wiki", "soup", "soup").unwrap();
        assert_eq!(
            texts(&connection, "soup"),
            ["v2", "v1", "-older note", "older note"]
        );
    }

    #[test]
    fn a_rename_keeps_the_ten_newest_versions() {
        let connection = memory_connection();
        for n in 0..6 {
            record(&connection, "New", &format!("a{n}"), CHANGE_TYPE_SAVE);
            record(&connection, "Old", &format!("b{n}"), CHANGE_TYPE_SAVE);
        }
        rename(&connection, "/wiki", "Old", "New").unwrap();
        assert_eq!(
            texts(&connection, "New"),
            ["b5", "a5", "b4", "a4", "b3", "a3", "b2", "a2", "b1", "a1"]
        );
    }

    #[test]
    fn naming_an_untitled_note_leaves_the_versions_of_earlier_untitled_notes() {
        let connection = memory_connection();
        record(&connection, "Untitled 2", "discarded", CHANGE_TYPE_SAVE);
        record(&connection, "Untitled 2", "discarded", CHANGE_TYPE_DELETE);
        record(&connection, "Untitled 2", "mine", CHANGE_TYPE_SAVE);
        record(&connection, "Untitled 2", "mine", CHANGE_TYPE_DELETE);
        rename(&connection, "/wiki", "Untitled 2", "Named").unwrap();
        assert_eq!(texts(&connection, "Named"), ["mine"]);
        assert_eq!(
            texts(&connection, "Untitled 2"),
            ["-discarded", "discarded"]
        );
    }

    #[test]
    fn prunes_oldest_versions_beyond_cap() {
        let connection = memory_connection();
        for revision in 0..(MAX_VERSIONS_PER_TITLE + 5) {
            let fields = btree_map([("title", "Note"), ("revision", &revision.to_string())]);
            record_snapshot(
                &connection,
                "/wiki",
                "Note",
                &fields,
                CHANGE_TYPE_SAVE,
                "2026-01-01",
            )
            .unwrap();
        }
        let versions = list_versions(&connection, "/wiki", "Note").unwrap();
        assert_eq!(versions.len() as i64, MAX_VERSIONS_PER_TITLE);
        let expected_revision = (MAX_VERSIONS_PER_TITLE + 4).to_string();
        assert_eq!(
            versions[0].revision.as_deref(),
            Some(expected_revision.as_str())
        );
    }
}
