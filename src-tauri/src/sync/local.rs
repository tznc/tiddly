//! Glue between the wiki's write paths and the sync store.
//!
//! - Only wikis linked to a remote wiki (`sync_links`) record changes, so an
//!   unsynced wiki never fills the outbox.
//! - Each device has one id and one HLC (`sync_device`), shared by all wikis.
//! - [`merge_remote`] decides the fields to write to disk for a change pulled
//!   from the server; the caller writes them.

use std::collections::BTreeMap;

use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

use super::change::{diff_fields, has_whole_value_text, is_synced, Change, Hlc, HlcClock, Op};
use super::store::{self, Applied, StoreResult};
use super::text;
use super::trash::{self, Entries};
use crate::TwFields;

pub fn init_schema(conn: &Connection) -> StoreResult<()> {
    store::init_schema(conn)?;
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS sync_links (
            wiki_root TEXT PRIMARY KEY,
            remote_wiki_id TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sync_device (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            device_id TEXT NOT NULL,
            last_hlc TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sync_backfilled (
            wiki_root TEXT PRIMARY KEY
        );
        ",
    )
    .map_err(|e| e.to_string())
}

pub fn linked_wiki(conn: &Connection, wiki_root: &str) -> StoreResult<Option<Uuid>> {
    let id: Option<String> = conn
        .query_row(
            "SELECT remote_wiki_id FROM sync_links WHERE wiki_root = ?1",
            params![wiki_root],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    id.map(|id| Uuid::parse_str(&id).map_err(|e| e.to_string()))
        .transpose()
}

/// The local folder linked to `remote_wiki_id` on this device, if any.
pub fn wiki_root_for_remote(
    conn: &Connection,
    remote_wiki_id: Uuid,
) -> StoreResult<Option<String>> {
    conn.query_row(
        "SELECT wiki_root FROM sync_links WHERE remote_wiki_id = ?1 LIMIT 1",
        params![remote_wiki_id.to_string()],
        |row| row.get(0),
    )
    .optional()
    .map_err(|e| e.to_string())
}

/// Links a local wiki to a remote one and queues every synced tiddler for
/// upload, all or nothing. Returns the number queued.
pub fn link_wiki(
    conn: &Connection,
    wiki_root: &str,
    remote_wiki_id: Uuid,
    tiddlers: &[(String, TwFields)],
    wall_ms: u64,
) -> StoreResult<usize> {
    store::atomic(conn, |conn| {
        conn.execute(
            "INSERT INTO sync_links (wiki_root, remote_wiki_id) VALUES (?1, ?2)
             ON CONFLICT (wiki_root) DO UPDATE SET remote_wiki_id = excluded.remote_wiki_id",
            params![wiki_root, remote_wiki_id.to_string()],
        )
        .map_err(|e| e.to_string())?;
        mark_backfilled(conn, wiki_root)?;
        let mut queued = 0;
        for (title, fields) in tiddlers {
            if record_save(conn, wiki_root, title, None, fields, wall_ms)? {
                queued += 1;
            }
        }
        Ok(queued)
    })
}

/// Whether an older version linked this folder, so notes may never have been
/// queued. Not if another folder here syncs the same wiki: both have this
/// device's id, so nothing tells which one enabled sync.
pub fn needs_backfill(conn: &Connection, wiki_root: &str) -> StoreResult<bool> {
    conn.query_row(
        "SELECT NOT EXISTS (SELECT 1 FROM sync_backfilled WHERE wiki_root = ?1)
             AND NOT EXISTS (SELECT 1 FROM sync_links a JOIN sync_links b
                 ON a.remote_wiki_id = b.remote_wiki_id AND a.wiki_root <> b.wiki_root
                 WHERE a.wiki_root = ?1)",
        params![wiki_root],
        |row| row.get(0),
    )
    .map_err(|e| e.to_string())
}

fn mark_backfilled(conn: &Connection, wiki_root: &str) -> StoreResult<()> {
    conn.execute(
        "INSERT OR IGNORE INTO sync_backfilled (wiki_root) VALUES (?1)",
        params![wiki_root],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

/// Settles, once, a folder an older version linked. Only the device that wrote
/// the server's first row enabled sync: a joined folder's own notes must not
/// upload. For the enabler, queues every synced field and text that has no
/// clock. Call it only after a full pull, so that notes deleted elsewhere have
/// a clock. The changes carry the oldest clock: any other edit beats them.
pub fn backfill(
    conn: &Connection,
    wiki_root: &str,
    first_writer: Uuid,
    tiddlers: &[(String, TwFields)],
) -> StoreResult<()> {
    store::atomic(conn, |conn| {
        if first_writer == device_id(conn)? {
            for (title, fields) in tiddlers {
                record_save_in(conn, wiki_root, title, None, fields, None)?;
            }
        }
        mark_backfilled(conn, wiki_root)
    })
}

/// Queues the fields a local save changed. Returns whether anything was
/// queued. The text history, field clocks, device clock and outbox change
/// together or not at all: a text edit kept without its outbox entry would
/// never be sent, and later edits that build on it could not merge elsewhere.
pub fn record_save(
    conn: &Connection,
    wiki_root: &str,
    title: &str,
    old: Option<&TwFields>,
    new: &TwFields,
    wall_ms: u64,
) -> StoreResult<bool> {
    store::atomic(conn, |conn| {
        record_save_in(conn, wiki_root, title, old, new, Some(wall_ms))
    })
}

fn record_save_in(
    conn: &Connection,
    wiki_root: &str,
    title: &str,
    old: Option<&TwFields>,
    new: &TwFields,
    wall_ms: Option<u64>,
) -> StoreResult<bool> {
    if !is_synced(title, new) || linked_wiki(conn, wiki_root)?.is_none() {
        return Ok(false);
    }
    let mut fields = diff_fields(old, new);
    let mut entries = Entries::new();
    if title == trash::TITLE && fields.contains_key("text") {
        match trash::diff(text_of(old), text_of(Some(new))) {
            trash::Diff::WholeText => {}
            trash::Diff::Entries(changed) => entries = changed,
            trash::Diff::Nothing => drop(fields.remove("text")),
        }
    }
    let mut new_text = if has_whole_value_text(new) {
        None
    } else {
        fields.remove("text")
    };
    // A backfill only fills what no device has written.
    if wall_ms.is_none() {
        let clocks = store::field_clocks(conn, wiki_root, title)?;
        // A delete beats the oldest clock, and a text history started for
        // nothing would keep later text from being sent. Trash entries have
        // their own clocks inside one text.
        if clocks.contains_key(store::TOMBSTONE) || title == trash::TITLE && !clocks.is_empty() {
            return Ok(false);
        }
        fields.retain(|name, _| !clocks.contains_key(name));
        if clocks.contains_key("text") || text::text(conn, wiki_root, title, None)?.is_some() {
            new_text = None;
        }
    }
    if fields.is_empty() && new_text.is_none() {
        return Ok(false);
    }
    // No time means the oldest clock, for a backfill.
    let hlc = match wall_ms {
        Some(wall_ms) => next_hlc(conn, wall_ms)?,
        None => Hlc {
            wall_ms: 0,
            counter: 0,
            device: device_id(conn)?,
        },
    };
    let text = match new_text {
        Some(value) => {
            let floor = store::text_floor(conn, wiki_root, title)?;
            let new_text = value.as_deref().unwrap_or("");
            let update = text::local_edit(conn, wiki_root, title, new_text, hlc, floor)?;
            // An empty text cannot start a history, so it replaces a whole value as one.
            if update.is_none()
                && floor.is_some()
                && text::text(conn, wiki_root, title, floor)?.is_none()
            {
                fields.insert("text".into(), value);
            }
            update
        }
        None => None,
    };
    if fields.is_empty() && text.is_none() {
        return Ok(false);
    }
    let change = Change {
        title: title.into(),
        hlc,
        op: Op::Put {
            fields,
            text,
            asset: None,
            text_asset: None,
            entries,
        },
    };
    store::record_local(conn, wiki_root, &change)?;
    Ok(true)
}

fn text_of(fields: Option<&TwFields>) -> &str {
    fields
        .and_then(|fields| fields.get("text"))
        .map_or("", String::as_str)
}

/// `old` tells a draft, which never syncs, from a note.
pub fn record_delete(
    conn: &Connection,
    wiki_root: &str,
    title: &str,
    old: &TwFields,
    wall_ms: u64,
) -> StoreResult<bool> {
    if !is_synced(title, old) || linked_wiki(conn, wiki_root)?.is_none() {
        return Ok(false);
    }
    store::atomic(conn, |conn| {
        let change = Change {
            title: title.into(),
            hlc: next_hlc(conn, wall_ms)?,
            op: Op::Delete,
        };
        store::record_local(conn, wiki_root, &change)?;
        Ok(true)
    })
}

/// What to do on disk after merging a remote change.
#[derive(Debug, PartialEq, Eq)]
pub enum Merge {
    Unchanged,
    /// Write these fields verbatim (no fresh `modified` stamp).
    Write(TwFields),
    Delete,
}

pub fn merge_remote(
    conn: &Connection,
    wiki_root: &str,
    change: &Change,
    current: Option<&TwFields>,
) -> StoreResult<Merge> {
    observe(conn, change.hlc)?;
    let mut updates = match store::apply(conn, wiki_root, change)? {
        Applied::Nothing => return Ok(Merge::Unchanged),
        Applied::Delete => {
            return Ok(if current.is_some() {
                Merge::Delete
            } else {
                Merge::Unchanged
            });
        }
        Applied::Fields(updates) => updates,
    };
    let mut fields = current.cloned().unwrap_or_default();
    if change.title == trash::TITLE {
        merge_trash(conn, wiki_root, change.hlc, &mut updates, &mut fields)?;
    }
    for (name, value) in updates {
        match value {
            Some(value) => fields.insert(name, value),
            None => fields.remove(&name),
        };
    }
    fields.insert("title".into(), change.title.clone());
    let has_content = fields
        .keys()
        .any(|name| !matches!(name.as_str(), "title" | "revision" | "bag" | "org-path"));
    Ok(match (has_content, current.is_some()) {
        (true, _) => Merge::Write(fields),
        (false, true) => Merge::Delete,
        (false, false) => Merge::Unchanged,
    })
}

/// Takes the text and the entries of the Trash out of `updates` and merges them into its text.
fn merge_trash(
    conn: &Connection,
    wiki_root: &str,
    hlc: Hlc,
    updates: &mut BTreeMap<String, Option<String>>,
    fields: &mut TwFields,
) -> StoreResult<()> {
    let current = text_of(Some(fields));
    let mut entries = match updates.remove("text") {
        Some(whole) => {
            let clocks = store::trash_clocks(conn, wiki_root)?;
            trash::replace(current, whole.as_deref().unwrap_or(""), &clocks, hlc)
        }
        None => Entries::new(),
    };
    updates.retain(|name, entry| {
        let Some(id) = name.strip_prefix(store::TRASH_ENTRY) else {
            return true;
        };
        entries.insert(id.to_string(), entry.take());
        false
    });
    if let Some(text) = trash::apply(current, &entries) {
        fields.insert("text".into(), text);
    }
    Ok(())
}

pub fn device_id(conn: &Connection) -> StoreResult<Uuid> {
    Ok(load_clock(conn)?.device)
}

fn load_clock(conn: &Connection) -> StoreResult<Hlc> {
    let stored: Option<String> = conn
        .query_row("SELECT last_hlc FROM sync_device WHERE id = 1", [], |row| {
            row.get(0)
        })
        .optional()
        .map_err(|e| e.to_string())?;
    match stored {
        Some(hlc) => serde_json::from_str(&hlc).map_err(|e| format!("invalid stored HLC: {e}")),
        None => {
            let hlc = Hlc {
                wall_ms: 0,
                counter: 0,
                device: Uuid::new_v4(),
            };
            save_clock(conn, hlc)?;
            Ok(hlc)
        }
    }
}

fn save_clock(conn: &Connection, hlc: Hlc) -> StoreResult<()> {
    conn.execute(
        "INSERT INTO sync_device (id, device_id, last_hlc) VALUES (1, ?1, ?2)
         ON CONFLICT (id) DO UPDATE SET last_hlc = excluded.last_hlc",
        params![
            hlc.device.to_string(),
            serde_json::to_string(&hlc).expect("Hlc always serializes")
        ],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

fn next_hlc(conn: &Connection, wall_ms: u64) -> StoreResult<Hlc> {
    let mut clock = HlcClock::resume(load_clock(conn)?);
    let hlc = clock.now(wall_ms);
    save_clock(conn, hlc)?;
    Ok(hlc)
}

fn observe(conn: &Connection, remote: Hlc) -> StoreResult<()> {
    let mut clock = HlcClock::resume(load_clock(conn)?);
    clock.observe(remote, 0);
    save_clock(conn, clock.last())
}
