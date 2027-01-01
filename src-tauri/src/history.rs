//! Version history: every save/delete of a tiddler is snapshotted into
//! `tiddler_history` (SQLite), keyed by `(wiki_root, title)`. Restoring a
//! version re-saves its fields through the normal save path, so a restore
//! itself becomes a new history entry rather than mutating past rows.
//!
//! The base64 body of an image or PDF is in `history_texts`, once for all the
//! versions that have it. Rows from before that keep it in `fields_json`.

use chrono::{NaiveDateTime, TimeDelta};
use rusqlite::{params, Connection};

use sha2::{Digest, Sha256};

use crate::app_core::{is_binary_type, EXCALIDRAW_TYPE};
use crate::sync::store::atomic;
use crate::TwFields;

/// Oldest snapshots beyond this count (per wiki/title) are pruned on insert,
/// so a frequently-edited tiddler can't grow the registry db unbounded.
/// [`MAX_KEPT_BEFORE_BREAK`] adds to it for drawings.
const MAX_VERSIONS_PER_TITLE: usize = 10;

/// A drawing saves at each pause, so ten pauses would drop what it was before. A drawing also
/// keeps this many older versions, each the last one before a break.
const MAX_KEPT_BEFORE_BREAK: usize = 3;
const BREAK_MINUTES: i64 = 10;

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
            CREATE TABLE IF NOT EXISTS history_texts (
                hash TEXT PRIMARY KEY,
                text TEXT NOT NULL
            );
            ",
        )
        .map_err(|error| error.to_string())?;
    add_column(connection, "author")?;
    add_column(connection, "text_hash")?;
    connection
        .execute(
            "CREATE INDEX IF NOT EXISTS idx_tiddler_history_text
                 ON tiddler_history (text_hash) WHERE text_hash IS NOT NULL",
            [],
        )
        .map(|_| ())
        .map_err(|error| error.to_string())
}

/// Older tables lack `author` or `text_hash`.
fn add_column(connection: &Connection, name: &str) -> Result<(), String> {
    let has_column = connection
        .prepare("SELECT 1 FROM pragma_table_info('tiddler_history') WHERE name = ?1")
        .and_then(|mut statement| statement.exists([name]))
        .map_err(|error| error.to_string())?;
    if has_column {
        return Ok(());
    }
    connection
        .execute(
            &format!("ALTER TABLE tiddler_history ADD COLUMN {name} TEXT"),
            [],
        )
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
    let binary = fields
        .get("type")
        .is_some_and(|type_| is_binary_type(type_));
    let body = fields.get("text").filter(|_| binary);
    let text_hash = body.map(|text| format!("{:x}", Sha256::digest(text)));
    let fields_json = match body {
        Some(_) => {
            let mut rest = fields.clone();
            rest.remove("text");
            serde_json::to_string(&rest)
        }
        None => serde_json::to_string(fields),
    }
    .map_err(|error| error.to_string())?;
    // Together, so no row is ever left without its body.
    atomic(connection, |connection| {
        if let Some(text) = body {
            connection
                .execute(
                    "INSERT OR IGNORE INTO history_texts (hash, text) VALUES (?1, ?2)",
                    params![text_hash, text],
                )
                .map_err(|error| error.to_string())?;
        }
        connection
            .execute(
                "
                INSERT INTO tiddler_history (wiki_root, title, revision, change_type, snapshot_at, fields_json, author, text_hash)
                VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                ",
                params![wiki_root, title, revision, change_type, timestamp, fields_json, author, text_hash],
            )
            .map_err(|error| error.to_string())?;
        prune_old_versions(connection, wiki_root, title)
    })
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
    // Neither column needs the fields, which can be large, to be read.
    let versions: Vec<(i64, String)> = connection
        .prepare(
            "
            SELECT id, snapshot_at FROM tiddler_history
            WHERE wiki_root = ?1 AND title = ?2
            ORDER BY id DESC
            ",
        )
        .and_then(|mut statement| {
            statement
                .query_map(params![wiki_root, title], |row| {
                    Ok((row.get(0)?, row.get(1)?))
                })?
                .collect()
        })
        .map_err(|error| error.to_string())?;
    if versions.len() <= MAX_VERSIONS_PER_TITLE {
        return Ok(());
    }
    // The text of a note is escaped in the JSON, so only the `type` field can match.
    let drawing_type = format!("\"type\":\"{EXCALIDRAW_TYPE}\"");
    let is_drawing = |id: i64| -> Result<bool, String> {
        connection
            .query_row(
                "SELECT instr(fields_json, ?2) > 0 FROM tiddler_history WHERE id = ?1",
                params![id, drawing_type],
                |row| row.get(0),
            )
            .map_err(|error| error.to_string())
    };
    let mut spare = MAX_KEPT_BEFORE_BREAK;
    let mut pruned = 0;
    for pair in versions.windows(2).skip(MAX_VERSIONS_PER_TITLE - 1) {
        let [(_, next), (id, at)] = pair else {
            continue;
        };
        if spare > 0 && is_break(at, next) && is_drawing(*id)? {
            spare -= 1;
            continue;
        }
        pruned += connection
            .execute("DELETE FROM tiddler_history WHERE id = ?1", [id])
            .map_err(|error| error.to_string())?;
    }
    if pruned > 0 {
        connection
            .execute(
                "DELETE FROM history_texts WHERE NOT EXISTS
                     (SELECT 1 FROM tiddler_history WHERE text_hash = history_texts.hash)",
                [],
            )
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// Whether nothing was saved for [`BREAK_MINUTES`] between two timestamps.
fn is_break(from: &str, to: &str) -> bool {
    let read = |at| NaiveDateTime::parse_from_str(at, "%Y%m%d%H%M%S%3f").ok();
    matches!((read(from), read(to)), (Some(from), Some(to))
        if to - from >= TimeDelta::minutes(BREAK_MINUTES))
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
    let (fields_json, has_body, body): (String, bool, Option<String>) = connection
        .query_row(
            "
            SELECT fields_json, text_hash IS NOT NULL, history_texts.text
            FROM tiddler_history LEFT JOIN history_texts ON hash = text_hash
            WHERE wiki_root = ?1 AND title = ?2 AND id = ?3
            ",
            params![wiki_root, title, version_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .map_err(|error| error.to_string())?;
    let mut fields: TwFields =
        serde_json::from_str(&fields_json).map_err(|error| error.to_string())?;
    if has_body {
        // Restoring without it would empty the file.
        let text = body.ok_or("The file content of this version is missing.")?;
        fields.insert("text".to_string(), text);
    }
    Ok(fields)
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
                 VALUES ('/wiki', 'Old', 'save', '2025-01-01', '{\"type\":\"image/png\",\"text\":\"iVBORw0KGgo=\"}');",
            )
            .unwrap();
        init_schema(&connection).unwrap();
        init_schema(&connection).unwrap();
        let old = &list_versions(&connection, "/wiki", "Old").unwrap()[0];
        assert_eq!(old.author, None);
        let fields = get_version(&connection, "/wiki", "Old", old.id).unwrap();
        assert_eq!(fields["text"], "iVBORw0KGgo=");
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
    fn a_binary_body_is_stored_once_and_comes_back_in_every_version() {
        let connection = memory_connection();
        let body = "QUJD".repeat(64 * 1024);
        let save = |title: &str, tags: &str, change_type: &str| {
            let fields = btree_map([
                ("title", title),
                ("type", "application/pdf"),
                ("text", &body),
                ("tags", tags),
            ]);
            record_snapshot(&connection, "/wiki", title, &fields, change_type, "2026").unwrap();
        };
        for n in 0..10 {
            save("Paper.pdf", &n.to_string(), CHANGE_TYPE_SAVE);
        }
        save("Paper.pdf", "gone", CHANGE_TYPE_DELETE);
        save("Copy.pdf", "", CHANGE_TYPE_SAVE);

        let size = |pragma: &str| -> usize {
            connection
                .query_row(&format!("PRAGMA {pragma}"), [], |row| row.get(0))
                .unwrap()
        };
        let db_bytes = size("page_count") * size("page_size");
        assert!(db_bytes < 2 * body.len(), "{db_bytes} bytes");
        for version in list_versions(&connection, "/wiki", "Paper.pdf").unwrap() {
            let fields = get_version(&connection, "/wiki", "Paper.pdf", version.id).unwrap();
            assert_eq!(fields["text"], body);
        }
    }

    #[test]
    fn a_body_goes_with_the_last_version_that_has_it() {
        let connection = memory_connection();
        let save = |title: &str, text: &str| {
            let fields = btree_map([("title", title), ("type", "image/png"), ("text", text)]);
            record_snapshot(
                &connection,
                "/wiki",
                title,
                &fields,
                CHANGE_TYPE_SAVE,
                "2026",
            )
            .unwrap();
        };
        let bodies = || -> i64 {
            connection
                .query_row("SELECT count(*) FROM history_texts", [], |row| row.get(0))
                .unwrap()
        };
        save("Other", "old");
        save("Pic", "old");
        for _ in 0..MAX_VERSIONS_PER_TITLE {
            save("Pic", "new");
        }
        assert_eq!(bodies(), 2);
        for _ in 0..MAX_VERSIONS_PER_TITLE {
            save("Other", "new");
        }
        assert_eq!(bodies(), 1);
    }

    /// Saves `title` at `seconds` after midnight, with `seconds` as its text.
    fn save_at(connection: &Connection, title: &str, type_: &str, seconds: u32) {
        let (h, m, s) = (seconds / 3600, seconds / 60 % 60, seconds % 60);
        let at = format!("20260101{h:02}{m:02}{s:02}000");
        let text = seconds.to_string();
        let fields = btree_map([("title", title), ("type", type_), ("text", &text)]);
        record_snapshot(connection, "/wiki", title, &fields, CHANGE_TYPE_SAVE, &at).unwrap();
    }

    const DRAWING: &str = "application/vnd.excalidraw+json";

    /// One save at each pause of 2 seconds.
    fn draw(connection: &Connection, title: &str, type_: &str, start: u32, pauses: u32) {
        for n in 0..pauses {
            save_at(connection, title, type_, start + 2 * n);
        }
    }

    fn newest_ten(start: u32, pauses: u32) -> Vec<String> {
        (0..pauses)
            .rev()
            .take(10)
            .map(|n| (start + 2 * n).to_string())
            .collect()
    }

    #[test]
    fn a_drawing_keeps_what_it_was_before_many_pauses() {
        let connection = memory_connection();
        save_at(&connection, "D", DRAWING, 0);
        draw(&connection, "D", DRAWING, 3600, 40);
        let mut expected = newest_ten(3600, 40);
        expected.push("0".to_string());
        assert_eq!(texts(&connection, "D"), expected);
    }

    #[test]
    fn a_drawing_keeps_the_last_three_versions_before_a_break() {
        let connection = memory_connection();
        for hour in 1..=6 {
            draw(&connection, "D", DRAWING, hour * 3600, 15);
        }
        let mut expected = newest_ten(6 * 3600, 15);
        expected.extend([5, 4, 3].map(|hour| (hour * 3600 + 28).to_string()));
        assert_eq!(texts(&connection, "D"), expected);
    }

    #[test]
    fn a_short_stop_is_not_a_break() {
        let connection = memory_connection();
        save_at(&connection, "D", DRAWING, 0);
        draw(&connection, "D", DRAWING, 599, 11);
        assert_eq!(texts(&connection, "D"), newest_ten(599, 11));
    }

    #[test]
    fn a_renamed_drawing_keeps_what_it_was_before() {
        let connection = memory_connection();
        save_at(&connection, "Old", DRAWING, 0);
        draw(&connection, "Old", DRAWING, 3600, 40);
        rename(&connection, "/wiki", "Old", "New").unwrap();
        assert_eq!(texts(&connection, "New").len(), 11);
        assert_eq!(texts(&connection, "New")[10], "0");
    }

    #[test]
    fn a_save_as_another_type_drops_no_older_drawing() {
        let connection = memory_connection();
        save_at(&connection, "D", DRAWING, 0);
        draw(&connection, "D", DRAWING, 3600, 40);
        save_at(&connection, "D", "text/plain", 3700);
        assert_eq!(texts(&connection, "D").last().unwrap(), "0");
    }

    #[test]
    fn a_text_note_still_keeps_ten_versions() {
        let connection = memory_connection();
        save_at(&connection, "N", "text/vnd.tiddlywiki", 0);
        draw(&connection, "N", "text/vnd.tiddlywiki", 3600, 40);
        assert_eq!(texts(&connection, "N"), newest_ten(3600, 40));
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
        assert_eq!(versions.len(), MAX_VERSIONS_PER_TITLE);
        let expected_revision = (MAX_VERSIONS_PER_TITLE + 4).to_string();
        assert_eq!(
            versions[0].revision.as_deref(),
            Some(expected_revision.as_str())
        );
    }
}
