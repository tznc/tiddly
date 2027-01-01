//! Local sync state in the registry SQLite database, keyed by wiki root:
//!
//! - `sync_field_clocks`: the HLC of the last change that won each field.
//!   A deleted tiddler also gets a tombstone row under the empty field name,
//!   so edits older than the delete cannot bring it back.
//! - `sync_outbox`: local changes not yet acknowledged by the server.
//! - `sync_cursors`: the last server `sync_id` applied.
//! - `sync_skipped`: server rows that could not be opened, kept for support.
//! - `sync_too_large`: tiddlers whose change was too large to upload.
//! - `sync_hashes`: a hash of each field of a note, as last saved or applied.
//!
//! The `.tid` files stay the source of truth. This module only decides which
//! field updates win; the caller writes them to disk.

use std::collections::BTreeMap;

use rusqlite::{params, Connection, OptionalExtension};

use super::change::{Change, Hlc, Op};
use super::{text, trash};

pub type StoreResult<T> = Result<T, String>;

pub const TOMBSTONE: &str = "";
/// Clock of the last whole-value `text` write (binary tiddlers). It shows
/// until a text history has a newer edit.
const WHOLE_TEXT: &str = "\u{1}text";
/// Before the id of a Trash entry, which has a clock like a field (`sync::trash`).
pub const TRASH_ENTRY: &str = "\u{1}trash ";

pub fn init_schema(conn: &Connection) -> StoreResult<()> {
    text::init_schema(conn)?;
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS sync_field_clocks (
            wiki_root TEXT NOT NULL,
            title TEXT NOT NULL,
            field TEXT NOT NULL,
            hlc TEXT NOT NULL,
            PRIMARY KEY (wiki_root, title, field)
        );
        CREATE TABLE IF NOT EXISTS sync_outbox (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            wiki_root TEXT NOT NULL,
            change BLOB NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_sync_outbox_root ON sync_outbox (wiki_root, id);
        CREATE TABLE IF NOT EXISTS sync_cursors (
            wiki_root TEXT PRIMARY KEY,
            last_sync_id INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sync_skipped (
            wiki_root TEXT NOT NULL,
            sync_id INTEGER NOT NULL,
            reason TEXT NOT NULL,
            PRIMARY KEY (wiki_root, sync_id)
        );
        CREATE TABLE IF NOT EXISTS sync_too_large (
            wiki_root TEXT NOT NULL,
            title TEXT NOT NULL,
            bytes INTEGER NOT NULL,
            PRIMARY KEY (wiki_root, title)
        );
        CREATE TABLE IF NOT EXISTS sync_hashes (
            wiki_root TEXT NOT NULL,
            title TEXT NOT NULL,
            fields TEXT NOT NULL,
            PRIMARY KEY (wiki_root, title)
        );
        ",
    )
    .map_err(|e| e.to_string())
}

/// What a change did to the tiddler, for the caller to write to disk.
#[derive(Debug, PartialEq, Eq)]
pub enum Applied {
    Nothing,
    /// Field updates that won; `None` removes the field.
    Fields(BTreeMap<String, Option<String>>),
    /// Every field lost to the delete: remove the tiddler.
    Delete,
}

/// Merges a change into the field clocks, last writer wins per field.
pub fn apply(conn: &Connection, wiki_root: &str, change: &Change) -> StoreResult<Applied> {
    atomic(conn, |tx| apply_in(tx, wiki_root, change))
}

/// Runs `step` in one transaction, or in a savepoint when the caller
/// already opened one, so nested steps commit or roll back together.
pub fn atomic<T>(
    conn: &Connection,
    step: impl FnOnce(&Connection) -> StoreResult<T>,
) -> StoreResult<T> {
    let nested = !conn.is_autocommit();
    let (begin, commit, rollback) = if nested {
        (
            "SAVEPOINT sync_atomic",
            "RELEASE sync_atomic",
            "ROLLBACK TO sync_atomic; RELEASE sync_atomic",
        )
    } else {
        ("BEGIN IMMEDIATE", "COMMIT", "ROLLBACK")
    };
    conn.execute_batch(begin).map_err(|e| e.to_string())?;
    // Rolls back on every way out but a successful commit: an error, a
    // failed COMMIT, or a panic. A transaction left open would turn every
    // later call into an uncommitted savepoint.
    let mut guard = RollbackGuard {
        conn,
        rollback,
        armed: true,
    };
    let value = step(conn)?;
    conn.execute_batch(commit).map_err(|e| e.to_string())?;
    guard.armed = false;
    Ok(value)
}

struct RollbackGuard<'a> {
    conn: &'a Connection,
    rollback: &'static str,
    armed: bool,
}

impl Drop for RollbackGuard<'_> {
    fn drop(&mut self) {
        if self.armed {
            let _ = self.conn.execute_batch(self.rollback);
        }
    }
}

fn apply_in(tx: &Connection, wiki_root: &str, change: &Change) -> StoreResult<Applied> {
    let clocks = field_clocks(tx, wiki_root, &change.title)?;
    let tombstone = clocks.get(TOMBSTONE).copied();
    let wins = |field: &str| {
        let field_clock = clocks.get(field).copied().max(tombstone);
        field_clock.is_none_or(|clock| change.hlc > clock)
    };

    let applied = match &change.op {
        Op::Put {
            fields,
            text: text_update,
            entries,
            ..
        } => {
            let whole_text = clocks.get(WHOLE_TEXT).copied();
            let mut won: BTreeMap<_, _> = fields
                .iter()
                // The entries say what changed in the text.
                .filter(|(name, _)| entries.is_empty() || *name != "text")
                .map(|(name, value)| (name.clone(), value.clone()))
                .chain(
                    entries
                        .iter()
                        .filter(|_| whole_text.is_none_or(|clock| change.hlc > clock))
                        .map(|(id, entry)| (format!("{TRASH_ENTRY}{id}"), entry.clone())),
                )
                .filter(|(name, _)| wins(name))
                .collect();
            for name in won.keys() {
                set_clock(tx, wiki_root, &change.title, name, change.hlc)?;
            }
            if won.contains_key("text") {
                set_clock(tx, wiki_root, &change.title, WHOLE_TEXT, change.hlc)?;
            }
            // Text edits merge whatever their order. The clock keeps the
            // newest edit, for later deletes and whole values.
            if let Some(update) = text_update {
                let floor = if won.contains_key("text") {
                    Some(change.hlc)
                } else {
                    tombstone.max(whole_text)
                };
                let newest = clocks
                    .get("text")
                    .map_or(change.hlc, |c| change.hlc.max(*c));
                set_clock(tx, wiki_root, &change.title, "text", newest)?;
                if let Some(merged) =
                    text::apply_remote(tx, wiki_root, &change.title, update, change.hlc, floor)?
                {
                    won.insert("text".into(), Some(merged));
                }
            }
            if won.is_empty() {
                Applied::Nothing
            } else {
                Applied::Fields(won)
            }
        }
        Op::Delete => {
            if !wins(TOMBSTONE) {
                Applied::Nothing
            } else {
                set_clock(tx, wiki_root, &change.title, TOMBSTONE, change.hlc)?;
                let fields: Vec<&String> = clocks
                    .keys()
                    .filter(|name| *name != TOMBSTONE && *name != WHOLE_TEXT)
                    .collect();
                let removed: BTreeMap<_, _> = fields
                    .iter()
                    .filter(|name| wins(name))
                    .map(|name| ((*name).clone(), None))
                    .collect();
                if removed.len() == fields.len() {
                    Applied::Delete
                } else if removed.is_empty() {
                    Applied::Nothing
                } else {
                    Applied::Fields(removed)
                }
            }
        }
    };
    Ok(applied)
}

/// Applies a change made on this device and queues it for upload.
pub fn record_local(conn: &Connection, wiki_root: &str, change: &Change) -> StoreResult<Applied> {
    atomic(conn, |conn| {
        let applied = apply(conn, wiki_root, change)?;
        conn.execute(
            "INSERT INTO sync_outbox (wiki_root, change) VALUES (?1, ?2)",
            params![wiki_root, change.to_bytes()],
        )
        .map_err(|e| e.to_string())?;
        Ok(applied)
    })
}

/// Oldest queued local changes first, with their outbox ids.
pub fn outbox(conn: &Connection, wiki_root: &str, limit: usize) -> StoreResult<Vec<(i64, Change)>> {
    let mut stmt = conn
        .prepare("SELECT id, change FROM sync_outbox WHERE wiki_root = ?1 ORDER BY id LIMIT ?2")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![wiki_root, limit as i64], |row| {
            Ok((row.get::<_, i64>(0)?, row.get::<_, Vec<u8>>(1)?))
        })
        .map_err(|e| e.to_string())?;
    rows.map(|row| {
        let (id, bytes) = row.map_err(|e| e.to_string())?;
        Ok((id, Change::from_bytes(&bytes)?))
    })
    .collect()
}

pub fn outbox_len(conn: &Connection, wiki_root: &str) -> StoreResult<usize> {
    conn.query_row(
        "SELECT COUNT(*) FROM sync_outbox WHERE wiki_root = ?1",
        params![wiki_root],
        |row| row.get::<_, i64>(0),
    )
    .map(|n| n as usize)
    .map_err(|e| e.to_string())
}

/// Drops queued changes up to and including `up_to_id` once the server has them.
pub fn ack(conn: &Connection, wiki_root: &str, up_to_id: i64) -> StoreResult<()> {
    conn.execute(
        "DELETE FROM sync_outbox WHERE wiki_root = ?1 AND id <= ?2",
        params![wiki_root, up_to_id],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

pub fn cursor(conn: &Connection, wiki_root: &str) -> StoreResult<i64> {
    conn.query_row(
        "SELECT last_sync_id FROM sync_cursors WHERE wiki_root = ?1",
        params![wiki_root],
        |row| row.get(0),
    )
    .optional()
    .map(|value| value.unwrap_or(0))
    .map_err(|e| e.to_string())
}

pub fn set_cursor(conn: &Connection, wiki_root: &str, last_sync_id: i64) -> StoreResult<()> {
    conn.execute(
        "INSERT INTO sync_cursors (wiki_root, last_sync_id) VALUES (?1, ?2)
         ON CONFLICT (wiki_root) DO UPDATE SET last_sync_id = excluded.last_sync_id",
        params![wiki_root, last_sync_id],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

/// Records a server row that could not be opened and moves the cursor past it.
pub fn record_skipped(
    conn: &Connection,
    wiki_root: &str,
    sync_id: i64,
    reason: &str,
) -> StoreResult<()> {
    conn.execute(
        "INSERT OR REPLACE INTO sync_skipped (wiki_root, sync_id, reason) VALUES (?1, ?2, ?3)",
        params![wiki_root, sync_id, reason],
    )
    .map_err(|e| e.to_string())?;
    set_cursor(conn, wiki_root, sync_id)
}

/// Skipped rows as `(sync_id, reason)`, oldest first.
pub fn skipped(conn: &Connection, wiki_root: &str) -> StoreResult<Vec<(i64, String)>> {
    let mut stmt = conn
        .prepare("SELECT sync_id, reason FROM sync_skipped WHERE wiki_root = ?1 ORDER BY sync_id")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![wiki_root], |row| Ok((row.get(0)?, row.get(1)?)))
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
}

/// Records a tiddler whose change was too large to upload.
pub fn record_too_large(
    conn: &Connection,
    wiki_root: &str,
    title: &str,
    bytes: usize,
) -> StoreResult<()> {
    conn.execute(
        "INSERT OR REPLACE INTO sync_too_large (wiki_root, title, bytes) VALUES (?1, ?2, ?3)",
        params![wiki_root, title, bytes as i64],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

pub fn clear_too_large(conn: &Connection, wiki_root: &str, title: &str) -> StoreResult<()> {
    conn.execute(
        "DELETE FROM sync_too_large WHERE wiki_root = ?1 AND title = ?2",
        params![wiki_root, title],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

/// Titles whose last change was too large to upload.
pub fn too_large(conn: &Connection, wiki_root: &str) -> StoreResult<Vec<String>> {
    let mut stmt = conn
        .prepare("SELECT title FROM sync_too_large WHERE wiki_root = ?1 ORDER BY title")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![wiki_root], |row| row.get(0))
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
}

/// The newest clock of any field of the tiddler.
pub fn newest_clock(conn: &Connection, wiki_root: &str, title: &str) -> StoreResult<Option<Hlc>> {
    Ok(field_clocks(conn, wiki_root, title)?.into_values().max())
}

/// The clock of each Trash entry, by entry id.
pub fn trash_clocks(conn: &Connection, wiki_root: &str) -> StoreResult<BTreeMap<String, Hlc>> {
    let clocks = field_clocks(conn, wiki_root, trash::TITLE)?;
    Ok(clocks
        .into_iter()
        .filter_map(|(name, hlc)| Some((name.strip_prefix(TRASH_ENTRY)?.to_string(), hlc)))
        .collect())
}

/// Whether the tiddler was ever synced, also if it was deleted since.
pub fn is_known(conn: &Connection, wiki_root: &str, title: &str) -> StoreResult<bool> {
    Ok(!field_clocks(conn, wiki_root, title)?.is_empty())
}

/// The last delete or whole-value write of the tiddler's text. Text histories
/// show only when they have a newer edit.
pub fn text_floor(conn: &Connection, wiki_root: &str, title: &str) -> StoreResult<Option<Hlc>> {
    let clocks = field_clocks(conn, wiki_root, title)?;
    Ok(clocks.get(TOMBSTONE).max(clocks.get(WHOLE_TEXT)).copied())
}

pub fn field_clocks(
    conn: &Connection,
    wiki_root: &str,
    title: &str,
) -> StoreResult<BTreeMap<String, Hlc>> {
    let mut stmt = conn
        .prepare("SELECT field, hlc FROM sync_field_clocks WHERE wiki_root = ?1 AND title = ?2")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![wiki_root, title], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|e| e.to_string())?;
    rows.map(|row| {
        let (field, hlc) = row.map_err(|e| e.to_string())?;
        let hlc = serde_json::from_str(&hlc).map_err(|e| format!("invalid stored HLC: {e}"))?;
        Ok((field, hlc))
    })
    .collect()
}

fn set_clock(
    conn: &Connection,
    wiki_root: &str,
    title: &str,
    field: &str,
    hlc: Hlc,
) -> StoreResult<()> {
    let hlc = serde_json::to_string(&hlc).expect("Hlc always serializes");
    conn.execute(
        "INSERT INTO sync_field_clocks (wiki_root, title, field, hlc) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (wiki_root, title, field) DO UPDATE SET hlc = excluded.hlc",
        params![wiki_root, title, field, hlc],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}
