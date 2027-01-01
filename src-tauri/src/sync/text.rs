//! The `text` field merges as a CRDT, so concurrent edits to one tiddler on
//! different devices keep both edits. Other fields stay last-writer-wins
//! (see `sync::store`).
//!
//! Each tiddler has a Loro document on each device, kept in
//! `sync_text_histories`. A local edit diffs the new text into the document
//! and ships only the new operations; a remote update is imported.
//!
//! A tiddler can have several unrelated histories: two devices created it on
//! their own, or it was deleted or became a whole value (JSON) and then got
//! text again. Merging unrelated histories would repeat the text, so the one
//! with the newest edit shows. The others are kept, because a device that has
//! not heard of the newer one can still send an edit that builds on them.
//! Each device then shows the same text, whatever order the updates arrive in.
//!
//! The first history of a tiddler starts with the same operation on every
//! device that starts it with the same text, so those edits do merge. This is
//! the case for a wiki that was on both devices before they linked it.

use loro::{ExportMode, ImportBlobMetadata, LoroDoc, LoroError, PeerID, UpdateOptions};
use rusqlite::{params, Connection};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use super::change::Hlc;
use super::store::{self, StoreResult};

const CONTAINER: &str = "text";

pub fn init_schema(conn: &Connection) -> StoreResult<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS sync_text_histories (
            id INTEGER PRIMARY KEY,
            wiki_root TEXT NOT NULL,
            title TEXT NOT NULL,
            snapshot BLOB NOT NULL,
            peer INTEGER NOT NULL,
            latest_hlc TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_sync_text_histories_title
            ON sync_text_histories (wiki_root, title);
        ",
    )
    .map_err(|e| e.to_string())?;
    // Earlier versions kept one history per tiddler.
    if conn
        .table_exists(None, "sync_text_docs")
        .map_err(|e| e.to_string())?
    {
        conn.execute_batch(
            "
            BEGIN;
            INSERT INTO sync_text_histories (wiki_root, title, snapshot, peer, latest_hlc)
                SELECT d.wiki_root, d.title, d.snapshot, d.peer, COALESCE(c.hlc, d.origin_hlc)
                FROM sync_text_docs d LEFT JOIN sync_field_clocks c
                    ON c.wiki_root = d.wiki_root AND c.title = d.title AND c.field = 'text';
            DROP TABLE sync_text_docs;
            COMMIT;
            ",
        )
        .map_err(|e| e.to_string())?;
    }
    if conn
        .table_exists(None, "sync_copy_pending")
        .map_err(|e| e.to_string())?
    {
        return Ok(());
    }
    // Titles whose histories changed since the last look for saved copies. A
    // database from before this table gets one full look.
    store::atomic(conn, |conn| {
        conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS sync_copy_pending (
                wiki_root TEXT NOT NULL,
                title TEXT NOT NULL,
                PRIMARY KEY (wiki_root, title)
            );
            INSERT OR IGNORE INTO sync_copy_pending
                SELECT wiki_root, title FROM sync_text_histories
                GROUP BY wiki_root, title HAVING COUNT(*) > 1;
            ",
        )
        .map_err(|e| e.to_string())
    })
}

fn mark_copy_pending(conn: &Connection, wiki_root: &str, title: &str) -> StoreResult<()> {
    conn.execute(
        "INSERT OR IGNORE INTO sync_copy_pending (wiki_root, title) VALUES (?1, ?2)",
        params![wiki_root, title],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

pub fn clear_copy_pending(conn: &Connection, wiki_root: &str, title: &str) -> StoreResult<()> {
    conn.execute(
        "DELETE FROM sync_copy_pending WHERE wiki_root = ?1 AND title = ?2",
        params![wiki_root, title],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

pub fn copy_pending(conn: &Connection, wiki_root: &str) -> StoreResult<Vec<String>> {
    let mut stmt = conn
        .prepare("SELECT title FROM sync_copy_pending WHERE wiki_root = ?1")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![wiki_root], |row| row.get(0))
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<_, _>>().map_err(|e| e.to_string())
}

struct History {
    /// Its row, or `None` before the first save.
    id: Option<i64>,
    doc: LoroDoc,
    /// HLC of the newest change in this history.
    latest: Hlc,
}

impl History {
    fn new(latest: Hlc) -> StoreResult<Self> {
        let doc = LoroDoc::new();
        doc.set_peer_id(new_peer()).map_err(|e| e.to_string())?;
        Ok(Self {
            id: None,
            doc,
            latest,
        })
    }

    fn text(&self) -> String {
        self.doc.get_text(CONTAINER).to_string()
    }

    /// Whether the update builds on this history, or is already in it.
    fn holds(&self, update: &ImportBlobMetadata) -> bool {
        let known = self.doc.oplog_vv();
        update
            .start_frontiers
            .iter()
            .any(|id| known.contains_key(&id.peer))
            || update
                .partial_end_vv
                .keys()
                .any(|peer| known.contains_key(peer))
    }
}

fn new_peer() -> PeerID {
    // Any value but PeerID::MAX is valid.
    (Uuid::new_v4().as_u128() as u64) >> 1
}

/// The peer that writes the first operation of a tiddler's first history. The
/// same text gives the same peer, so also the same operation, on each device.
fn first_peer(text: &str) -> PeerID {
    let hash = Sha256::digest(text.as_bytes());
    u64::from_be_bytes(hash[..8].try_into().expect("SHA-256 has 32 bytes")) >> 1
}

fn load(conn: &Connection, wiki_root: &str, title: &str) -> StoreResult<Vec<History>> {
    let mut stmt = conn
        .prepare(
            "SELECT id, snapshot, peer, latest_hlc FROM sync_text_histories
             WHERE wiki_root = ?1 AND title = ?2",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![wiki_root, title], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, Vec<u8>>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, String>(3)?,
            ))
        })
        .map_err(|e| e.to_string())?;
    rows.map(|row| {
        let (id, snapshot, peer, latest) = row.map_err(|e| e.to_string())?;
        let doc =
            LoroDoc::from_snapshot(&snapshot).map_err(|e| format!("invalid text doc: {e}"))?;
        doc.set_peer_id(peer as u64).map_err(|e| e.to_string())?;
        let latest =
            serde_json::from_str(&latest).map_err(|e| format!("invalid latest HLC: {e}"))?;
        Ok(History {
            id: Some(id),
            doc,
            latest,
        })
    })
    .collect()
}

fn save(conn: &Connection, wiki_root: &str, title: &str, history: &History) -> StoreResult<()> {
    let snapshot = history
        .doc
        .export(ExportMode::Snapshot)
        .map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO sync_text_histories (id, wiki_root, title, snapshot, peer, latest_hlc)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT (id) DO UPDATE SET snapshot = excluded.snapshot,
             peer = excluded.peer, latest_hlc = excluded.latest_hlc",
        params![
            history.id,
            wiki_root,
            title,
            snapshot,
            history.doc.peer_id() as i64,
            serde_json::to_string(&history.latest).expect("Hlc always serializes"),
        ],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

/// The history that shows: the one with the newest edit, if that is newer than
/// `floor`, the last delete or whole-value write of the text.
fn shown(histories: &[History], floor: Option<Hlc>) -> Option<&History> {
    histories
        .iter()
        .filter(|history| floor.is_none_or(|floor| history.latest > floor))
        .max_by_key(|history| history.latest)
}

/// Diffs `new_text` into the history that shows, or starts one. Returns the
/// update to send, or `None` if the text did not change.
pub fn local_edit(
    conn: &Connection,
    wiki_root: &str,
    title: &str,
    new_text: &str,
    hlc: Hlc,
    floor: Option<Hlc>,
) -> StoreResult<Option<Vec<u8>>> {
    let histories = load(conn, wiki_root, title)?;
    let started;
    let history = match shown(&histories, floor) {
        Some(history) => history,
        None => {
            started = History::new(hlc)?;
            if histories.is_empty() && floor.is_none() {
                started
                    .doc
                    .set_peer_id(first_peer(new_text))
                    .map_err(|e| e.to_string())?;
            }
            &started
        }
    };
    if history.text() == new_text {
        return Ok(None);
    }
    let before = history.doc.oplog_vv();
    history
        .doc
        .get_text(CONTAINER)
        .update(new_text, UpdateOptions::default())
        .map_err(|e| format!("text diff failed: {e}"))?;
    history.doc.commit();
    let update = history
        .doc
        .export(ExportMode::updates(&before))
        .map_err(|e| e.to_string())?;
    if history.id.is_none() {
        // Only the first operation may have a peer that other devices use.
        history
            .doc
            .set_peer_id(new_peer())
            .map_err(|e| e.to_string())?;
    }
    save(conn, wiki_root, title, history)?;
    Ok(Some(update))
}

/// Merges an update, also one older than `floor`, since a newer edit can build
/// on it. Returns the text that shows if it changed.
pub fn apply_remote(
    conn: &Connection,
    wiki_root: &str,
    title: &str,
    update: &[u8],
    hlc: Hlc,
    floor: Option<Hlc>,
) -> StoreResult<Option<String>> {
    let meta = LoroDoc::decode_import_blob_meta(update, true)
        .map_err(|e| format!("invalid text update: {e}"))?;
    let mut histories = load(conn, wiki_root, title)?;
    let before = shown(&histories, floor).map(History::text);

    let index = match histories.iter().position(|history| history.holds(&meta)) {
        Some(index) => index,
        // The first change of a new history depends on nothing.
        None if meta.start_frontiers.is_empty() => {
            histories.push(History::new(hlc)?);
            histories.len() - 1
        }
        // It builds on a change that this device had to skip.
        None => return Ok(None),
    };
    let history = &mut histories[index];
    history
        .doc
        .import(update)
        .map_err(|e| format!("invalid text update: {e}"))?;
    history.latest = history.latest.max(hlc);
    save(conn, wiki_root, title, history)?;
    if histories.len() > 1 {
        mark_copy_pending(conn, wiki_root, title)?;
    }
    let after = shown(&histories, floor).map(History::text);
    Ok(after.filter(|after| before.as_ref() != Some(after)))
}

/// The texts that another history hides and that differ from the one that shows
/// in more than whitespace, each with the HLC of its newest edit. Blank texts
/// are left out.
pub fn hidden_texts(
    conn: &Connection,
    wiki_root: &str,
    title: &str,
    floor: Option<Hlc>,
) -> StoreResult<Vec<(String, Hlc)>> {
    let histories = load(conn, wiki_root, title)?;
    let Some(winner) = shown(&histories, floor) else {
        return Ok(Vec::new());
    };
    let kept = winner.text();
    Ok(histories
        .iter()
        .filter(|history| floor.is_none_or(|floor| history.latest > floor))
        .map(|history| (history.text(), history.latest))
        .filter(|(text, _)| {
            !text.trim().is_empty() && !text.split_whitespace().eq(kept.split_whitespace())
        })
        .collect())
}

/// The update that starts a tiddler's first history with `text`. Devices that
/// make it apart make the same operation, so it stays one history.
pub fn first_update(text: &str) -> StoreResult<Vec<u8>> {
    let doc = LoroDoc::new();
    doc.set_peer_id(first_peer(text))
        .map_err(|e| e.to_string())?;
    doc.get_text(CONTAINER)
        .update(text, UpdateOptions::default())
        .map_err(|e| format!("text diff failed: {e}"))?;
    doc.commit();
    doc.export(ExportMode::all_updates())
        .map_err(|e| e.to_string())
}

/// Whether [`apply_remote`] can read the update. It imports it into an empty
/// document, where operations that depend on missing ones only wait.
pub fn check_update(update: &[u8]) -> Result<(), LoroError> {
    LoroDoc::decode_import_blob_meta(update, true)?;
    LoroDoc::new().import(update).map(|_| ())
}

/// The text that shows, or `None` if no history is newer than `floor`.
pub fn text(
    conn: &Connection,
    wiki_root: &str,
    title: &str,
    floor: Option<Hlc>,
) -> StoreResult<Option<String>> {
    Ok(shown(&load(conn, wiki_root, title)?, floor).map(History::text))
}
