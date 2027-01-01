//! The `text` field merges as a CRDT, so concurrent edits to one tiddler on
//! different devices keep both edits. Other fields stay last-writer-wins
//! (see `sync::store`).
//!
//! Each tiddler has a Loro document on each device, kept in
//! `sync_text_docs`. A local edit diffs the new text into the document and
//! ships only the new operations; a remote update is imported.
//!
//! Two devices can create the same tiddler on their own, for example when
//! both had it before they linked the wiki. Their histories are unrelated,
//! and merging them would repeat the text. So when an update starts a history
//! that shares nothing with the local one, the history whose first change has
//! the later HLC wins and the other is dropped. Every device makes the same
//! choice, whatever order the updates arrive in. A device that adopts another
//! history takes a new Loro peer id, so its later operations cannot clash
//! with ids it used in the dropped history.

use loro::{ExportMode, LoroDoc, LoroError, PeerID, UpdateOptions};
use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

use super::change::Hlc;
use super::store::StoreResult;

const CONTAINER: &str = "text";

pub fn init_schema(conn: &Connection) -> StoreResult<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS sync_text_docs (
            wiki_root TEXT NOT NULL,
            title TEXT NOT NULL,
            snapshot BLOB NOT NULL,
            peer INTEGER NOT NULL,
            origin_hlc TEXT NOT NULL,
            PRIMARY KEY (wiki_root, title)
        );
        ",
    )
    .map_err(|e| e.to_string())
}

struct TextDoc {
    doc: LoroDoc,
    /// HLC of the change that started this history.
    origin: Hlc,
}

impl TextDoc {
    fn new(origin: Hlc) -> StoreResult<Self> {
        let doc = LoroDoc::new();
        doc.set_peer_id(new_peer()).map_err(|e| e.to_string())?;
        Ok(Self { doc, origin })
    }

    fn text(&self) -> String {
        self.doc.get_text(CONTAINER).to_string()
    }
}

fn new_peer() -> PeerID {
    // Any value but PeerID::MAX is valid.
    (Uuid::new_v4().as_u128() as u64) >> 1
}

/// Whether the title has a text history, made here or received.
pub fn exists(conn: &Connection, wiki_root: &str, title: &str) -> StoreResult<bool> {
    Ok(load(conn, wiki_root, title)?.is_some())
}

fn load(conn: &Connection, wiki_root: &str, title: &str) -> StoreResult<Option<TextDoc>> {
    let row: Option<(Vec<u8>, i64, String)> = conn
        .query_row(
            "SELECT snapshot, peer, origin_hlc FROM sync_text_docs
             WHERE wiki_root = ?1 AND title = ?2",
            params![wiki_root, title],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let Some((snapshot, peer, origin)) = row else {
        return Ok(None);
    };
    let doc = LoroDoc::from_snapshot(&snapshot).map_err(|e| format!("invalid text doc: {e}"))?;
    doc.set_peer_id(peer as u64).map_err(|e| e.to_string())?;
    let origin = serde_json::from_str(&origin).map_err(|e| format!("invalid origin HLC: {e}"))?;
    Ok(Some(TextDoc { doc, origin }))
}

fn save(conn: &Connection, wiki_root: &str, title: &str, text: &TextDoc) -> StoreResult<()> {
    let snapshot = text
        .doc
        .export(ExportMode::Snapshot)
        .map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO sync_text_docs (wiki_root, title, snapshot, peer, origin_hlc)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (wiki_root, title) DO UPDATE SET
             snapshot = excluded.snapshot, peer = excluded.peer,
             origin_hlc = excluded.origin_hlc",
        params![
            wiki_root,
            title,
            snapshot,
            text.doc.peer_id() as i64,
            serde_json::to_string(&text.origin).expect("Hlc always serializes"),
        ],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

/// Diffs `new_text` into the tiddler's document. Returns the update to send,
/// or `None` if the text did not change.
pub fn local_edit(
    conn: &Connection,
    wiki_root: &str,
    title: &str,
    new_text: &str,
    hlc: Hlc,
) -> StoreResult<Option<Vec<u8>>> {
    let text = match load(conn, wiki_root, title)? {
        Some(text) => text,
        None => TextDoc::new(hlc)?,
    };
    if text.text() == new_text {
        return Ok(None);
    }
    let before = text.doc.oplog_vv();
    text.doc
        .get_text(CONTAINER)
        .update(new_text, UpdateOptions::default())
        .map_err(|e| format!("text diff failed: {e}"))?;
    text.doc.commit();
    let update = text
        .doc
        .export(ExportMode::updates(&before))
        .map_err(|e| e.to_string())?;
    save(conn, wiki_root, title, &text)?;
    Ok(Some(update))
}

/// Merges a remote update. Returns the new text if it changed.
pub fn apply_remote(
    conn: &Connection,
    wiki_root: &str,
    title: &str,
    update: &[u8],
    hlc: Hlc,
) -> StoreResult<Option<String>> {
    let meta = LoroDoc::decode_import_blob_meta(update, true)
        .map_err(|e| format!("invalid text update: {e}"))?;
    // The first change of a new history depends on nothing.
    let starts_history = meta.start_frontiers.is_empty();
    let current = load(conn, wiki_root, title)?;
    let before = current.as_ref().map(TextDoc::text).unwrap_or_default();

    let text = match current {
        Some(text) if starts_history && unrelated(&text.doc, &meta.partial_end_vv) => {
            if hlc <= text.origin {
                return Ok(None);
            }
            TextDoc::new(hlc)?
        }
        Some(text) => text,
        None => TextDoc::new(hlc)?,
    };
    text.doc
        .import(update)
        .map_err(|e| format!("invalid text update: {e}"))?;
    save(conn, wiki_root, title, &text)?;
    let after = text.text();
    Ok((after != before).then_some(after))
}

/// Whether [`apply_remote`] can read the update. It imports it into an empty
/// document, where operations that depend on missing ones only wait.
pub fn check_update(update: &[u8]) -> Result<(), LoroError> {
    LoroDoc::decode_import_blob_meta(update, true)?;
    LoroDoc::new().import(update).map(|_| ())
}

/// Whether the local history has no operations from the update's peers.
fn unrelated(doc: &LoroDoc, update_peers: &loro::VersionVector) -> bool {
    let local = doc.oplog_vv();
    !local.is_empty() && update_peers.keys().all(|peer| !local.contains_key(peer))
}

/// The merged text, or `None` if this device has no history for the tiddler.
pub fn text(conn: &Connection, wiki_root: &str, title: &str) -> StoreResult<Option<String>> {
    Ok(load(conn, wiki_root, title)?.map(|text| text.text()))
}

/// Forgets the tiddler's history, after it is deleted.
pub fn remove(conn: &Connection, wiki_root: &str, title: &str) -> StoreResult<()> {
    conn.execute(
        "DELETE FROM sync_text_docs WHERE wiki_root = ?1 AND title = ?2",
        params![wiki_root, title],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}
