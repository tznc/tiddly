//! Glue between the wiki's write paths and the sync store.
//!
//! - Only wikis linked to a remote wiki (`sync_links`) record changes, so an
//!   unsynced wiki never fills the outbox.
//! - Each device has one id and one HLC (`sync_device`), shared by all wikis.
//! - [`merge_remote`] decides the fields to write to disk for a change pulled
//!   from the server; the caller writes them.

use std::collections::BTreeMap;

use rusqlite::{params, Connection, OptionalExtension};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use super::change::{diff_fields, has_whole_value_text, is_synced, Change, Hlc, HlcClock, Op};
use super::store::{self, Applied, StoreResult};
use super::text;
use super::trash::{self, Entries};
use crate::app_core::{as_filed, tw_timestamp_now};
use crate::{history, TwFields};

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
        // Everything is queued, so a note without hashes is new from now on. A join queues nothing.
        if !tiddlers.is_empty() {
            remember(conn, wiki_root, COMPARED, None, &TwFields::new())?;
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
            let oldest = None::<fn(&Connection) -> StoreResult<Hlc>>;
            for (title, fields) in tiddlers {
                record_save_in(conn, wiki_root, title, None, fields, oldest)?;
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
        let stamp = |conn: &Connection| next_hlc(conn, wall_ms);
        record_save_in(conn, wiki_root, title, old, new, Some(stamp))
    })
}

fn record_save_in(
    conn: &Connection,
    wiki_root: &str,
    title: &str,
    old: Option<&TwFields>,
    new: &TwFields,
    stamp: Option<impl FnOnce(&Connection) -> StoreResult<Hlc>>,
) -> StoreResult<bool> {
    if !is_synced(title, new) || linked_wiki(conn, wiki_root)?.is_none() {
        return Ok(false);
    }
    let mut fields = diff_fields(old, new);
    remember(conn, wiki_root, title, old, new)?;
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
    if stamp.is_none() {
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
    // No stamp means the oldest clock, for a backfill.
    let hlc = match stamp {
        Some(stamp) => stamp(conn)?,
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
        forget(conn, wiki_root, title)?;
        Ok(true)
    })
}

type Hashes = BTreeMap<String, u64>;

/// The `sync_hashes` row of a wiki whose files were all compared once. No note has this title.
const COMPARED: &str = "";

fn hashes(fields: &TwFields) -> Hashes {
    let mut synced = diff_fields(None, &as_filed(fields));
    // An Org file takes its times from the file system.
    if fields.get("type").is_some_and(|kind| kind == "text/x-org") {
        synced.retain(|name, _| name != "created" && name != "modified");
    }
    synced
        .into_iter()
        .map(|(name, value)| {
            let digest = Sha256::digest(value.unwrap_or_default());
            let first = digest[..8].try_into().expect("8 bytes");
            (name, u64::from_be_bytes(first))
        })
        .collect()
}

fn stored_hashes(conn: &Connection, wiki_root: &str, title: &str) -> StoreResult<Option<Hashes>> {
    let row: Option<String> = conn
        .prepare_cached("SELECT fields FROM sync_hashes WHERE wiki_root = ?1 AND title = ?2")
        .and_then(|mut stmt| {
            stmt.query_row(params![wiki_root, title], |row| row.get(0))
                .optional()
        })
        .map_err(|e| e.to_string())?;
    Ok(row.and_then(|row| serde_json::from_str(&row).ok()))
}

/// Stores the hashes of `fields`. With `old`, fields that did not change keep the hash they
/// had, so a change that was never queued is still found.
fn remember(
    conn: &Connection,
    wiki_root: &str,
    title: &str,
    old: Option<&TwFields>,
    fields: &TwFields,
) -> StoreResult<()> {
    let mut row = hashes(fields);
    if let Some(old) = old {
        if let Some(mut stored) = stored_hashes(conn, wiki_root, title)? {
            for name in diff_fields(Some(&as_filed(old)), &as_filed(fields)).keys() {
                match row.get(name) {
                    Some(hash) => stored.insert(name.clone(), *hash),
                    None => stored.remove(name),
                };
            }
            row = stored;
        }
    }
    conn.execute(
        "INSERT OR REPLACE INTO sync_hashes (wiki_root, title, fields) VALUES (?1, ?2, ?3)",
        params![
            wiki_root,
            title,
            serde_json::to_string(&row).expect("hashes serialize")
        ],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

fn forget(conn: &Connection, wiki_root: &str, title: &str) -> StoreResult<()> {
    conn.execute(
        "DELETE FROM sync_hashes WHERE wiki_root = ?1 AND title = ?2",
        params![wiki_root, title],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

/// Updates the hashes after a remote change, from the note as the store now holds it: a
/// file cannot always hold every merged field.
pub fn remember_applied(
    conn: &Connection,
    wiki_root: &str,
    title: &str,
    before: Option<&TwFields>,
    after: Option<&TwFields>,
) -> StoreResult<()> {
    match after {
        Some(after) => remember(conn, wiki_root, title, before, after),
        None => forget(conn, wiki_root, title),
    }
}

/// Gives every note of a link from before there were hashes the hashes of what was synced,
/// so that only an edit differs from them. The `seeded` notes are defaults that opening the
/// wiki wrote, which are no edit.
pub fn baseline<'a>(
    conn: &Connection,
    wiki_root: &str,
    notes: impl Iterator<Item = (&'a String, &'a TwFields)>,
    seeded: &[String],
) -> StoreResult<()> {
    store::atomic(conn, |conn| {
        let compared = stored_hashes(conn, wiki_root, COMPARED)?.is_some();
        for (title, fields) in notes.filter(|(title, fields)| is_synced(title, fields)) {
            if seeded.contains(title) {
                remember(conn, wiki_root, title, None, fields)?;
            } else if !compared && stored_hashes(conn, wiki_root, title)?.is_none() {
                // Field values were not kept, so only changed text can be told. A note never
                // shared may be private: it stays here.
                let mut synced = fields.clone();
                if has_clocks(conn, wiki_root, title)? {
                    keep(conn, wiki_root, title, fields);
                    if !has_whole_value_text(fields) {
                        let floor = store::text_floor(conn, wiki_root, title)?;
                        if let Some(text) = text::text(conn, wiki_root, title, floor)? {
                            synced.insert("text".into(), text);
                        }
                    }
                }
                remember(conn, wiki_root, title, None, &synced)?;
            }
        }
        remember(conn, wiki_root, COMPARED, None, &TwFields::new())
    })
}

fn keep(conn: &Connection, wiki_root: &str, title: &str, fields: &TwFields) {
    let kind = history::CHANGE_TYPE_SAVE;
    let now = tw_timestamp_now();
    let _ = history::record_snapshot(conn, wiki_root, title, fields, kind, &now);
}

/// For a note edited while the wiki was closed, or whose save never reached the queue, its
/// fields without what differs from its hashes. A missing file is no edit.
pub fn outside_edit(
    conn: &Connection,
    wiki_root: &str,
    title: &str,
    fields: &TwFields,
) -> StoreResult<Option<TwFields>> {
    if !is_synced(title, fields) {
        return Ok(None);
    }
    let stored = stored_hashes(conn, wiki_root, title)?.unwrap_or_default();
    let now = hashes(fields);
    if stored == now {
        return Ok(None);
    }
    let mut old = fields.clone();
    for name in stored.keys().chain(now.keys()) {
        if stored.get(name) == now.get(name) {
            continue;
        }
        if now.contains_key(name) {
            old.remove(name);
        } else {
            old.insert(name.clone(), String::new());
        }
    }
    Ok(Some(old))
}

/// Queues an edit made outside the app's saves as of `wall_ms`, its file's time. The device
/// clock has moved past that, with later notes or pulled changes, so the stamp only has to
/// follow what this note already had.
fn record_outside(
    conn: &Connection,
    wiki_root: &str,
    title: &str,
    old: &TwFields,
    fields: &TwFields,
    wall_ms: u64,
) -> StoreResult<()> {
    store::atomic(conn, |conn| {
        let stamp = |conn: &Connection| {
            let (wall_ms, counter) = match store::newest_clock(conn, wiki_root, title)? {
                Some(newest) if newest.wall_ms >= wall_ms => (newest.wall_ms, newest.counter + 1),
                _ => (wall_ms, 0),
            };
            let hlc = Hlc {
                wall_ms,
                counter,
                device: load_clock(conn)?.device,
            };
            observe(conn, hlc)?;
            Ok(hlc)
        };
        record_save_in(conn, wiki_root, title, Some(old), fields, Some(stamp))
    })
    .map(|_| ())
}

/// Queues such an edit before the pulled `changes` to the note are written over it. The file
/// may already hold them, or an earlier state of them: after a crash before the commit, or
/// when git or a folder sync brought it. Queueing that would repeat the text on every device,
/// so such a file is only kept in history.
pub fn settle_outside_edit(
    conn: &Connection,
    wiki_root: &str,
    title: &str,
    fields: &TwFields,
    wall_ms: u64,
    changes: &[&Change],
) -> StoreResult<()> {
    let Some(old) = outside_edit(conn, wiki_root, title, fields)? else {
        return Ok(());
    };
    let mut base = old.clone();
    if !base.contains_key("text") {
        let floor = store::text_floor(conn, wiki_root, title)?;
        if let Some(text) = text::text(conn, wiki_root, title, floor)? {
            base.insert("text".into(), text);
        }
    }
    // Each state the remote side alone would give, merged and then rolled back.
    let mut delivered = None;
    let rolled_back = store::atomic(conn, |conn| {
        let (mut merged, mut found) = (Some(base.clone()), false);
        for change in changes {
            match merge_remote(conn, wiki_root, change, merged.as_ref())? {
                Merge::Unchanged => {}
                Merge::Write(state) => {
                    found = found || holds_only(&old, &base, fields, &state);
                    merged = Some(state);
                }
                Merge::Delete => merged = None,
            }
        }
        delivered = Some(found);
        Err::<(), _>("dry run".to_string())
    });
    let Some(delivered) = delivered else {
        return rolled_back;
    };
    // A newer change wins over the edit, so history keeps a copy.
    keep(conn, wiki_root, title, fields);
    if delivered {
        return remember(conn, wiki_root, title, None, fields);
    }
    record_outside(conn, wiki_root, title, &old, fields, wall_ms)
}

/// Whether the edit from `old` to `file` has nothing that `remote` lacks. `modified` only
/// says when.
fn holds_only(old: &TwFields, base: &TwFields, file: &TwFields, remote: &TwFields) -> bool {
    let (in_file, in_remote) = (hashes(file), hashes(remote));
    diff_fields(Some(old), file).keys().all(|name| {
        name == "modified"
            || in_file.get(name) == in_remote.get(name)
            || name == "text" && !has_whole_value_text(file) && is_part(base, file, remote)
    })
}

/// Whether `file` is `base` with only some of the lines that `remote` added or removed.
fn is_part(base: &TwFields, file: &TwFields, remote: &TwFields) -> bool {
    let [base, file, remote] = [base, file, remote].map(|fields| text_of(Some(fields)));
    let count = |text: &str, line: &str| text.lines().filter(|other| *other == line).count();
    let mut rest = remote.lines();
    file.lines().all(|line| rest.any(|other| other == line))
        && base
            .lines()
            .all(|line| count(file, line) >= count(base, line).min(count(remote, line)))
}

fn has_clocks(conn: &Connection, wiki_root: &str, title: &str) -> StoreResult<bool> {
    conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM sync_field_clocks WHERE wiki_root = ?1 AND title = ?2)",
        params![wiki_root, title],
        |row| row.get(0),
    )
    .map_err(|e| e.to_string())
}

/// Each title to look at, with a change for each saved copy of it that is still
/// to be made. The caller writes and queues them and clears the title in one
/// transaction. A copy keeps a text that another note of the same title hides.
/// Its title and text come from that text alone, so each device makes the same
/// copy. A copy that was deleted stays deleted.
pub fn saved_copies(conn: &Connection, wiki_root: &str) -> StoreResult<Vec<(String, Vec<Change>)>> {
    let mut pending = Vec::new();
    for title in text::copy_pending(conn, wiki_root)? {
        let floor = store::text_floor(conn, wiki_root, &title)?;
        let hidden = if title.starts_with("$:/") {
            Vec::new()
        } else {
            text::hidden_texts(conn, wiki_root, &title, floor)?
        };
        let mut copies = Vec::new();
        for (lost, hlc) in hidden {
            let hash = Sha256::digest(lost.as_bytes());
            let id = u32::from_be_bytes([hash[0], hash[1], hash[2], hash[3]]);
            let copy = format!("{title} (saved copy {id:08x})");
            if store::is_known(conn, wiki_root, &copy)? {
                continue;
            }
            let op = Op::Put {
                fields: BTreeMap::new(),
                text: Some(text::first_update(&lost)?),
                asset: None,
                text_asset: None,
                entries: Entries::new(),
            };
            let change = Change {
                title: copy,
                hlc,
                op,
            };
            copies.push(change);
        }
        pending.push((title, copies));
    }
    Ok(pending)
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
