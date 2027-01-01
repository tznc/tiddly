//! Writes changes pulled from the sync server into the wiki folder.

use rusqlite::Connection;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};

use super::{
    org, outside_copies, tw_timestamp_now, AppCore, AppResult, DiskStamp, StoredTiddler,
    WikiFormat, WikiStore,
};
use crate::sync::change::{Change, Op};
use crate::sync::engine::{encrypt_outbox, LocalSide, PushBatch, SyncError, WikiCrypto};
#[cfg(test)]
use crate::sync::engine::{run_round, Remote, SyncReport};
use crate::sync::local::{self, Merge};
use crate::sync::{store, text, trash};
use crate::{graph, history, rag, TwFields};
use uuid::Uuid;

/// Rows per push or pull request.
pub(crate) const SYNC_BATCH_SIZE: usize = 200;

pub(crate) type Snapshot = std::collections::BTreeMap<String, TwFields>;

#[cfg(test)]
thread_local!(static COPIES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) });

/// A `.tid` file always reads back with a `text` field, so compare as if
/// every tiddler had one.
fn normalized(fields: &TwFields) -> TwFields {
    #[cfg(test)]
    COPIES.set(COPIES.get() + 1);
    let mut fields = fields.clone();
    fields.entry("text".into()).or_default();
    fields
}

/// Whether a file was edited. An Org file takes its times from the file system, so they are no edit.
fn is_edit(old: &Option<TwFields>, new: &Option<TwFields>) -> bool {
    let is_org = |note: &TwFields| note.get("type").map(String::as_str) == Some(org::ORG_TYPE);
    let in_file = |note: &TwFields| -> TwFields {
        let mut note = note.clone();
        note.retain(|name, _| !["created", "modified", "revision"].contains(&name.as_str()));
        note
    };
    match (old, new) {
        (Some(old), Some(new)) if is_org(old) && is_org(new) => in_file(old) != in_file(new),
        _ => old != new,
    }
}

/// Fields an Obsidian or Logseq note gets when it is loaded, not from its file.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
const DERIVED_FIELDS: [&str; 5] = ["bag", "created", "modified", "revision", "type"];

/// The fields that come from the note's file.
#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn in_file(format: WikiFormat, fields: &Option<TwFields>) -> Option<TwFields> {
    fields.clone().map(|mut fields| {
        if format != WikiFormat::Native {
            fields.retain(|name, value| {
                !value.is_empty() && !DERIVED_FIELDS.contains(&name.as_str())
            });
        }
        fields
    })
}

/// A tiddler changed outside the app: its fields before and after, `None`
/// where it did not exist.
pub(crate) type ExternalEdit = (String, Option<TwFields>, Option<TwFields>);

fn record_edits(conn: &Connection, wiki_root: &str, edits: Vec<ExternalEdit>) -> AppResult<usize> {
    let wall_ms = chrono::Utc::now().timestamp_millis().max(0) as u64;
    let mut queued = 0;
    for (title, old, new) in edits {
        let recorded = match new {
            Some(new) => local::record_save(conn, wiki_root, &title, old.as_ref(), &new, wall_ms)?,
            None => {
                local::record_delete(conn, wiki_root, &title, &old.unwrap_or_default(), wall_ms)?
            }
        };
        queued += usize::from(recorded);
    }
    Ok(queued)
}

impl AppCore {
    /// Rescans the wiki folder for the window and queues any edits made
    /// outside the app, such as another editor writing `.tid` files, for
    /// sync. Returns the number queued.
    pub(crate) fn reload_and_record_external_edits(
        &mut self,
        webview_label: &str,
    ) -> AppResult<usize> {
        let wiki_id = self.wiki_id_for_invocation(webview_label)?;
        self.reload_wiki_and_record_external_edits(&wiki_id)
    }

    /// Same for a cached wiki that no window has to show yet.
    pub(super) fn reload_wiki_and_record_external_edits(
        &mut self,
        wiki_id: &str,
    ) -> AppResult<usize> {
        self.reload_wiki_visiting(wiki_id, |_, _| {})
    }

    /// `visit` gets the fields before and after of each tiddler that was read again,
    /// removed or moved to the Trash.
    fn reload_wiki_visiting(
        &mut self,
        wiki_id: &str,
        mut visit: impl FnMut(&Option<TwFields>, &Option<TwFields>),
    ) -> AppResult<usize> {
        let store = self.wiki_store_by_id_mut(wiki_id)?;
        let mut edits = store.reload_visiting(&mut visit)?;
        let wiki_root = store.wiki_root().display().to_string();
        // A held delete needs a rescan with no edits too.
        if !edits.is_empty() || !store.held.is_empty() {
            let conn = self.connection()?;
            let read = edits.len();
            outside_copies::keep(&conn, self.wiki_store_by_id_mut(wiki_id)?, &mut edits);
            for (_, old, new) in &edits[read..] {
                visit(old, new);
            }
        }
        self.record_edits(&wiki_root, edits)
    }

    /// The folder and the notes of the window's wiki as they are on disk now,
    /// for commands that read the whole wiki.
    pub(crate) fn notes_on_disk(
        &mut self,
        webview_label: &str,
    ) -> AppResult<(std::path::PathBuf, Vec<(String, TwFields)>)> {
        self.reload_and_record_external_edits(webview_label)?;
        let store = self.wiki_store_for_invocation(webview_label)?;
        Ok((store.wiki_root().to_path_buf(), store.note_snapshot()))
    }

    /// `notes_on_disk` for the search index, which also lists images and PDFs.
    pub(crate) fn search_notes_on_disk(
        &mut self,
        webview_label: &str,
    ) -> AppResult<(std::path::PathBuf, Vec<(String, TwFields)>)> {
        self.reload_and_record_external_edits(webview_label)?;
        let store = self.wiki_store_for_invocation(webview_label)?;
        Ok((store.wiki_root().to_path_buf(), store.search_snapshot()))
    }

    /// Runs a workflow in the window's wiki and queues the tiddlers it
    /// changed for sync.
    pub(crate) fn run_workflow_for_window(
        &mut self,
        webview_label: &str,
        title: &str,
        now_ts: &str,
    ) -> AppResult<crate::workflows::WorkflowRunOutcome> {
        let store = self.wiki_store_for_invocation_mut(webview_label)?;
        let before = store.snapshot();
        let outcome = crate::workflows::run_workflow(store, title, now_ts)?;
        let edits = store.edits_since(before);
        let wiki_root = store.wiki_root().display().to_string();
        self.record_edits(&wiki_root, edits)?;
        Ok(outcome)
    }

    pub(super) fn record_edits(
        &self,
        wiki_root: &str,
        edits: Vec<ExternalEdit>,
    ) -> AppResult<usize> {
        record_edits(&self.connection()?, wiki_root, edits)
    }

    /// Links the wiki open in `webview_label` to a remote wiki that already
    /// has content, without uploading local tiddlers: a second device usually
    /// starts from a new folder, and its seeded defaults must not overwrite
    /// the remote ones. Local tiddlers upload once they are edited.
    pub(crate) fn join_wiki_for_window(
        &mut self,
        webview_label: &str,
        wiki_id: Uuid,
    ) -> AppResult<()> {
        let conn = self.connection()?;
        let wiki_root = self
            .wiki_store_for_invocation(webview_label)?
            .wiki_root()
            .display()
            .to_string();
        local::link_wiki(&conn, &wiki_root, wiki_id, &[], 0).map(|_| ())
    }

    /// Folders of the wikis open in a window.
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    pub(crate) fn open_wiki_roots(&self) -> HashSet<PathBuf> {
        self.window_wiki
            .values()
            .filter_map(|id| Some(self.wiki_stores.get(id)?.wiki_root().to_path_buf()))
            .collect()
    }

    /// Rescans the wiki at `root`, queues outside edits for sync, and returns
    /// the windows to refresh: none when the files hold what the app already
    /// has, as after its own saves.
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    pub(crate) fn windows_with_outside_edits(&mut self, root: &Path) -> AppResult<Vec<String>> {
        let windows: Vec<String> = self
            .window_wiki
            .iter()
            .filter(|(_, id)| {
                self.wiki_stores
                    .get(*id)
                    .is_some_and(|store| store.wiki_root() == root)
            })
            .map(|(label, _)| label.clone())
            .collect();
        let Some(window) = windows.first() else {
            return Ok(windows);
        };
        let wiki_id = self.wiki_id_for_invocation(window)?;
        let store = self.wiki_store_by_id_mut(&wiki_id)?;
        let format = store.format;
        let titles: Vec<String> = store.tiddlers.keys().cloned().collect();
        let mut changed = false;
        self.reload_wiki_visiting(&wiki_id, |old, new| {
            changed |= in_file(format, old) != in_file(format, new);
        })?;
        // A vault or graph attachment can get another title without being read again.
        changed |= !self
            .wiki_store_by_id_mut(&wiki_id)?
            .tiddlers
            .keys()
            .eq(&titles);
        Ok(if changed { windows } else { Vec::new() })
    }

    /// Opens the local folder linked to the remote wiki `wiki_id`, for a
    /// tiddly://wiki/<id> link from the tiddly.app dashboard.
    pub(crate) fn open_synced_wiki_for_window(
        &mut self,
        wiki_id: Uuid,
        webview_label: &str,
    ) -> AppResult<()> {
        let conn = self.connection()?;
        let root = local::wiki_root_for_remote(&conn, wiki_id)?.ok_or_else(|| {
            "This wiki is not on this device yet. Open a folder, then join it from the Sync panel.".to_string()
        })?;
        self.open_desktop_path_for_window(root.into(), webview_label)
    }

    /// Links the wiki open in `webview_label` to a remote wiki and queues
    /// every synced tiddler for upload. Returns the number queued.
    pub(crate) fn link_wiki_for_window(
        &mut self,
        webview_label: &str,
        wiki_id: Uuid,
    ) -> AppResult<usize> {
        let conn = self.connection()?;
        let store = self.wiki_store_for_invocation(webview_label)?;
        let tiddlers = every_tiddler(store);
        let wiki_root = store.wiki_root().display().to_string();
        let wall_ms = chrono::Utc::now().timestamp_millis().max(0) as u64;
        local::link_wiki(&conn, &wiki_root, wiki_id, &tiddlers, wall_ms)
    }

    /// Runs one sync round for the wiki open in `webview_label`, holding
    /// `&mut self` throughout. The app instead drives [`run_round`] through a
    /// lock-per-step wrapper around [`CoreLocal`].
    #[cfg(test)]
    pub(crate) fn sync_wiki_for_window(
        &mut self,
        webview_label: &str,
        remote: &dyn Remote,
        crypto: &WikiCrypto,
    ) -> Result<SyncReport, SyncError> {
        let mut local_side = CoreLocal {
            core: self,
            webview_label,
            wiki_id: crypto.wiki_id,
        };
        run_round(&mut local_side, remote, crypto, SYNC_BATCH_SIZE)
    }
}

fn every_tiddler(store: &WikiStore) -> Vec<(String, TwFields)> {
    store
        .get_skinny_tiddlers()
        .into_iter()
        .filter_map(|skinny| {
            let title = skinny.get("title")?.clone();
            store.get_tiddler(&title).ok().map(|fields| (title, fields))
        })
        .collect()
}

/// The local steps of a round against the wiki open in one window. Remote
/// writes update the search, graph and history indexes like local saves.
pub(crate) struct CoreLocal<'a> {
    pub(crate) core: &'a mut AppCore,
    pub(crate) webview_label: &'a str,
    pub(crate) wiki_id: Uuid,
}

impl CoreLocal<'_> {
    /// The wiki root, after checking it is still linked to `wiki_id`: the
    /// window may have switched wikis between steps.
    fn linked_root(&mut self, conn: &Connection) -> Result<String, SyncError> {
        let store = self
            .core
            .wiki_store_for_invocation_mut(self.webview_label)?;
        let wiki_root = store.wiki_root().display().to_string();
        store.readable_for_sync()?;
        if local::linked_wiki(conn, &wiki_root)? != Some(self.wiki_id) {
            return Err(SyncError::Local(
                "this wiki is not linked to that remote wiki".into(),
            ));
        }
        Ok(wiki_root)
    }
}

impl CoreLocal<'_> {
    /// Runs one local step on the window's wiki once it is checked to still be linked.
    fn with<T>(
        &mut self,
        step: impl FnOnce(&mut WikiLocal<'_>) -> Result<T, SyncError>,
    ) -> Result<T, SyncError> {
        let conn = self.core.connection()?;
        let wiki_root = self.linked_root(&conn)?;
        let store = self
            .core
            .wiki_store_for_invocation_mut(self.webview_label)?;
        step(&mut WikiLocal {
            conn: &conn,
            store,
            wiki_root,
        })
    }
}

impl LocalSide for CoreLocal<'_> {
    fn needs_backfill(&mut self) -> Result<bool, SyncError> {
        self.with(|wiki| wiki.needs_backfill())
    }
    fn pulled_all(&mut self, first_writer: Uuid) -> Result<(), SyncError> {
        self.with(|wiki| wiki.pulled_all(first_writer))
    }
    fn device_id(&mut self) -> Result<Uuid, SyncError> {
        Ok(local::device_id(&self.core.connection()?)?)
    }
    fn next_push_batch(
        &mut self,
        crypto: &WikiCrypto,
        limit: usize,
    ) -> Result<Option<PushBatch>, SyncError> {
        self.with(|wiki| wiki.next_push_batch(crypto, limit))
    }
    fn ack(&mut self, last_outbox_id: i64) -> Result<(), SyncError> {
        self.with(|wiki| wiki.ack(last_outbox_id))
    }
    fn cursor(&mut self) -> Result<i64, SyncError> {
        self.with(|wiki| wiki.cursor())
    }
    fn apply(&mut self, changes: &[(i64, Uuid, Change)]) -> Result<(), SyncError> {
        self.with(|wiki| wiki.apply(changes))
    }
    fn skip(&mut self, sync_id: i64, reason: &str) -> Result<(), SyncError> {
        self.with(|wiki| wiki.skip(sync_id, reason))
    }
    fn waiting(&mut self) -> Result<Vec<String>, SyncError> {
        self.with(|wiki| wiki.waiting())
    }
    fn settle(&mut self, changes: &[Change]) -> Result<(), SyncError> {
        self.with(|wiki| wiki.settle(changes))
    }
    fn keep_saved_copies(&mut self) -> Result<usize, SyncError> {
        self.with(|wiki| wiki.keep_saved_copies())
    }
}

/// The local steps of a round against one linked wiki: its store and the sync
/// database. The desktop reaches it through [`CoreLocal`]; the web core uses it directly.
pub(crate) struct WikiLocal<'a> {
    pub(crate) conn: &'a Connection,
    pub(crate) store: &'a mut WikiStore,
    pub(crate) wiki_root: String,
}

impl LocalSide for WikiLocal<'_> {
    fn needs_backfill(&mut self) -> Result<bool, SyncError> {
        Ok(local::needs_backfill(self.conn, &self.wiki_root)?)
    }

    fn pulled_all(&mut self, first_writer: Uuid) -> Result<(), SyncError> {
        let tiddlers = every_tiddler(self.store);
        Ok(local::backfill(
            self.conn,
            &self.wiki_root,
            first_writer,
            &tiddlers,
        )?)
    }

    fn device_id(&mut self) -> Result<Uuid, SyncError> {
        Ok(local::device_id(self.conn)?)
    }

    fn next_push_batch(
        &mut self,
        crypto: &WikiCrypto,
        limit: usize,
    ) -> Result<Option<PushBatch>, SyncError> {
        self.store.catch_up(self.conn, &self.wiki_root)?;
        if self.store.pull_first {
            return Ok(None);
        }
        encrypt_outbox(self.conn, &self.wiki_root, crypto, limit)
    }

    fn ack(&mut self, last_outbox_id: i64) -> Result<(), SyncError> {
        Ok(store::ack(self.conn, &self.wiki_root, last_outbox_id)?)
    }

    fn cursor(&mut self) -> Result<i64, SyncError> {
        Ok(store::cursor(self.conn, &self.wiki_root)?)
    }

    fn apply(&mut self, changes: &[(i64, Uuid, Change)]) -> Result<(), SyncError> {
        self.store.pull_first = false;
        for (sync_id, author, change) in changes {
            // Another program saved the file: queue its edit first, then merge.
            if self.store.changed_on_disk(&change.title) {
                let mut edits = self.store.reload_with_external_edits()?;
                outside_copies::keep(self.conn, self.store, &mut edits);
                record_edits(self.conn, &self.wiki_root, edits)?;
                self.store.readable_for_sync()?;
            }
            let before = self.store.get_tiddler(&change.title).ok();
            let merge = self.store.apply_remote_change(self.conn, change)?;
            reindex(
                self.conn,
                self.store,
                &self.wiki_root,
                &change.title,
                &merge,
                before.as_ref(),
                &author.to_string(),
            );
            store::set_cursor(self.conn, &self.wiki_root, *sync_id)?;
        }
        Ok(())
    }

    fn skip(&mut self, sync_id: i64, reason: &str) -> Result<(), SyncError> {
        eprintln!("[tiddly] sync: skipped server row {sync_id}: {reason}");
        Ok(store::record_skipped(
            self.conn,
            &self.wiki_root,
            sync_id,
            reason,
        )?)
    }

    fn waiting(&mut self) -> Result<Vec<String>, SyncError> {
        self.store.catch_up(self.conn, &self.wiki_root)?;
        if self.store.format != WikiFormat::Native || self.store.unchecked.is_none() {
            return Ok(Vec::new());
        }
        let titles: Vec<&String> = self.store.tiddlers.keys().collect();
        if titles.iter().any(|title| self.store.changed_on_disk(title)) {
            // Only deletions are queued here. The other edits wait too.
            let mut edits = self.store.reload_with_external_edits()?;
            outside_copies::keep(self.conn, self.store, &mut edits);
            edits.retain(|(title, _, new)| title == trash::TITLE || new.is_none());
            record_edits(self.conn, &self.wiki_root, edits)?;
            self.store.readable_for_sync()?;
        }
        let mut waiting = Vec::new();
        for (title, stored) in &self.store.tiddlers {
            let edit = local::outside_edit(self.conn, &self.wiki_root, title, &stored.fields)?;
            if edit.is_some() {
                waiting.push(title.clone());
            }
        }
        Ok(waiting)
    }

    /// A crash or a failed pull before this leaves the edits to be found at the next open.
    fn settle(&mut self, changes: &[Change]) -> Result<(), SyncError> {
        let store = &mut *self.store;
        if store.format == WikiFormat::Native && store.unchecked.is_some() {
            for (title, stored) in &store.tiddlers {
                let time = store.file_time(&stored.path);
                let later: Vec<&Change> = changes.iter().filter(|c| &c.title == title).collect();
                let (conn, root, fields) = (self.conn, &self.wiki_root, &stored.fields);
                local::settle_outside_edit(conn, root, title, fields, time, &later)?;
            }
        }
        store.unchecked = None;
        Ok(())
    }

    fn keep_saved_copies(&mut self) -> Result<usize, SyncError> {
        let mut made = 0;
        for (of, mut copies) in local::saved_copies(self.conn, &self.wiki_root)? {
            let note = self.store.get_tiddler(&of).ok();
            let kind = note.and_then(|fields| fields.get("type").cloned());
            for change in &mut copies {
                if let (Op::Put { fields, .. }, Some(kind)) = (&mut change.op, &kind) {
                    fields.insert("type".into(), Some(kind.clone()));
                }
            }
            let merges = store::atomic(self.conn, |conn| {
                let mut merges = Vec::new();
                for change in &copies {
                    merges.push(self.store.apply_remote_change(conn, change)?);
                    store::record_local(conn, &self.wiki_root, change)?;
                }
                text::clear_copy_pending(conn, &self.wiki_root, &of)?;
                Ok(merges)
            })?;
            for (change, merge) in copies.iter().zip(&merges) {
                reindex(
                    self.conn,
                    self.store,
                    &self.wiki_root,
                    &change.title,
                    merge,
                    None,
                    "",
                );
            }
            made += copies.len();
        }
        Ok(made)
    }
}

/// Best-effort, as for local saves: an index failure never fails the sync.
fn reindex(
    conn: &Connection,
    store: &WikiStore,
    wiki_root: &str,
    title: &str,
    merge: &Merge,
    before: Option<&TwFields>,
    author: &str,
) {
    let now = tw_timestamp_now();
    match merge {
        Merge::Unchanged => {}
        Merge::Write(fields) => {
            let _ = rag::incremental_upsert(store.wiki_root(), title, fields, &now);
            let _ = graph::incremental_upsert(conn, wiki_root, title, fields, &now);
            let _ = history::record_remote_snapshot(
                conn,
                wiki_root,
                title,
                fields,
                history::CHANGE_TYPE_SAVE,
                &now,
                author,
            );
        }
        Merge::Delete => {
            let _ = rag::incremental_delete(store.wiki_root(), title, &now);
            let _ = graph::incremental_delete(conn, wiki_root, title, &now);
            if let Some(before) = before {
                let _ = history::record_remote_snapshot(
                    conn,
                    wiki_root,
                    title,
                    before,
                    history::CHANGE_TYPE_DELETE,
                    &now,
                    author,
                );
            }
        }
    }
}

impl WikiStore {
    /// No round runs while a file cannot be read: a remote change could be merged into what
    /// the app last read, or into nothing, and overwrite the file.
    pub(crate) fn readable_for_sync(&self) -> Result<(), SyncError> {
        match self.unreadable_file() {
            Some(file) => Err(SyncError::Local(format!(
                "Sync waits because {file} cannot be read."
            ))),
            None => Ok(()),
        }
    }

    /// Before the first round writes anything: see [`local::baseline`]. Only native wikis
    /// report outside edits.
    fn catch_up(&mut self, conn: &Connection, wiki_root: &str) -> Result<(), SyncError> {
        if let (WikiFormat::Native, Some(seeded)) = (self.format, &mut self.unchecked) {
            let notes = self.tiddlers.iter();
            let notes = notes.map(|(title, stored)| (title, &stored.fields));
            local::baseline(conn, wiki_root, notes, seeded)?;
            seeded.clear();
        }
        Ok(())
    }

    /// When the file or its `.meta` was last written, in milliseconds, and never in the future.
    fn file_time(&self, path: &Path) -> u64 {
        let now = chrono::Utc::now().timestamp_millis().max(0) as u64;
        let time = self.file_stamps.get(path.as_os_str()).and_then(|stamp| {
            let written = stamp
                .meta
                .map_or(stamp.file.1, |meta| meta.1.max(stamp.file.1));
            written.duration_since(std::time::UNIX_EPOCH).ok()
        });
        time.map_or(now, |time| now.min(time.as_millis() as u64))
    }

    /// Whether the note's file is not as the app last read or wrote it.
    fn changed_on_disk(&self, title: &str) -> bool {
        self.tiddlers.get(title).is_some_and(|stored| {
            let known = self.file_stamps.get(stored.path.as_os_str()).copied();
            DiskStamp::of(self.fs.as_ref(), &stored.path) != known
        })
    }

    /// Reloads from disk and returns the tiddlers that changed since the last
    /// load or save. Only native wikis report edits: Obsidian and Logseq
    /// notes are re-derived on load, so their fields can differ from the
    /// saved ones without any edit.
    pub(crate) fn reload_with_external_edits(&mut self) -> AppResult<Vec<ExternalEdit>> {
        self.reload_visiting(|_, _| {})
    }

    /// [`Self::reload_with_external_edits`], which also shows `visit` every tiddler
    /// read again or removed, whether or not it is an edit.
    fn reload_visiting(
        &mut self,
        mut visit: impl FnMut(&Option<TwFields>, &Option<TwFields>),
    ) -> AppResult<Vec<ExternalEdit>> {
        let native = self.format == WikiFormat::Native;
        let known = self.unreadable.clone();
        let reloaded = self.reload()?;
        let edits = reloaded
            .reread
            .into_iter()
            .filter_map(|title| {
                let old = reloaded
                    .previous
                    .get(&title)
                    .map(|stored| normalized(&stored.fields));
                let new = self
                    .tiddlers
                    .get(&title)
                    .map(|stored| normalized(&stored.fields));
                visit(&old, &new);
                // A missing title may be in an unreadable file. A first read is no edit.
                let unsure = match self.tiddlers.get(&title) {
                    None => !self.unreadable.is_empty(),
                    Some(stored) => old.is_none() && known.contains_key(&stored.path),
                };
                (native && !unsure && is_edit(&old, &new)).then_some((title, old, new))
            })
            .collect();
        Ok(edits)
    }

    /// Every tiddler's fields, to compare against later with
    /// [`Self::edits_since`].
    pub(crate) fn snapshot(&self) -> Snapshot {
        self.tiddlers
            .iter()
            .map(|(title, stored)| (title.clone(), normalized(&stored.fields)))
            .collect()
    }

    /// Tiddlers created, changed or removed since `before` was taken.
    pub(crate) fn edits_since(&self, mut before: Snapshot) -> Vec<ExternalEdit> {
        let mut edits = Vec::new();
        for (title, stored) in &self.tiddlers {
            let old = before.remove(title);
            let new = normalized(&stored.fields);
            if old.as_ref() != Some(&new) {
                edits.push((title.clone(), old, Some(new)));
            }
        }
        edits.extend(
            before
                .into_iter()
                .map(|(title, old)| (title, Some(old), None)),
        );
        edits
    }

    /// Merges a pulled change and writes the result to disk. Unlike
    /// `save_tiddler`, keeps the remote `modified` stamp, and the caller must
    /// not record the write for upload. `revision` still increases, so the
    /// iframe syncer picks the tiddler up on its next poll.
    pub(crate) fn apply_remote_change(
        &mut self,
        conn: &Connection,
        change: &Change,
    ) -> AppResult<Merge> {
        if change.title == trash::TITLE {
            self.remember_trash();
        }
        // Before the merge, which records the change as applied.
        self.check_folder()?;
        let wiki_root = self.wiki_root().display().to_string();
        let before = self.tiddlers.get(&change.title).cloned();
        let current = before.as_ref().map(|stored| stored.fields.clone());
        // Clocks and text history commit only once the file is written, so a change that
        // cannot be written still applies when it is pulled again.
        let applied = store::atomic(conn, |conn| {
            let merge = local::merge_remote(conn, &wiki_root, change, current.as_ref())?;
            match &merge {
                Merge::Unchanged => {}
                Merge::Delete => self.delete_tiddler(&change.title)?,
                Merge::Write(fields) => self.write_remote_fields(&change.title, fields.clone())?,
            }
            if merge != Merge::Unchanged {
                let after = self
                    .tiddlers
                    .get(&change.title)
                    .map(|stored| &stored.fields);
                local::remember_applied(conn, &wiki_root, &change.title, current.as_ref(), after)?;
            }
            Ok(merge)
        });
        // A failed delete has already dropped the note from memory.
        if let (Err(_), Some(before)) = (&applied, before) {
            self.tiddlers.insert(change.title.clone(), before);
        }
        applied
    }

    fn write_remote_fields(&mut self, title: &str, mut fields: TwFields) -> AppResult<()> {
        let existing = self.tiddlers.get(title);
        let revision = existing
            .and_then(|stored| stored.fields.get("revision"))
            .and_then(|revision| revision.parse::<u64>().ok())
            .unwrap_or(0)
            + 1;
        fields.insert("revision".into(), revision.to_string());
        let (path, replaced_path) = self.path_for_write(title, &fields);
        for file in replaced_path.iter().chain([&path]) {
            self.keep_unreadable(file)?;
        }
        if self.format == WikiFormat::Native && org::is_org_path(&path) {
            let previous = self
                .tiddlers
                .get(title)
                .filter(|stored| stored.path == path)
                .map(|stored| stored.fields.clone());
            (fields, _) = self.write_org_tiddler(&path, &fields, previous.as_ref(), false)?;
        } else {
            self.write_tiddler_file(title, &path, &fields)?;
        }
        if let Some(old) = replaced_path {
            super::remove_note_files(self.fs.as_ref(), &old)?;
        }
        self.stamp(&path);
        self.tiddlers
            .insert(title.to_string(), StoredTiddler { fields, path });
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::change::{Hlc, Op};
    use tempfile::tempdir;
    use uuid::Uuid;

    fn conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        local::init_schema(&conn).unwrap();
        conn
    }

    fn change(title: &str, wall_ms: u64, op: Op) -> Change {
        let hlc = Hlc {
            wall_ms,
            counter: 0,
            device: Uuid::from_u128(9),
        };
        Change {
            title: title.into(),
            hlc,
            op,
        }
    }

    fn put(pairs: &[(&str, &str)]) -> Op {
        let fields = pairs
            .iter()
            .map(|(k, v)| (k.to_string(), Some(v.to_string())))
            .collect();
        Op::Put {
            fields,
            text: None,
            asset: None,
            text_asset: None,
            entries: Default::default(),
        }
    }

    #[test]
    fn remote_put_writes_a_tid_file_with_remote_fields_and_a_new_revision() {
        let temp = tempdir().unwrap();
        let mut store = WikiStore::new(temp.path().join("wiki")).unwrap();
        let conn = conn();
        let op = put(&[("text", "from phone"), ("modified", "20261201000000000")]);
        store
            .apply_remote_change(&conn, &change("Remote Note", 50, op))
            .unwrap();

        let fields = store.get_tiddler("Remote Note").unwrap();
        assert_eq!(fields["text"], "from phone");
        assert_eq!(fields["modified"], "20261201000000000");
        assert_eq!(fields["revision"], "1");
        let on_disk =
            std::fs::read_to_string(temp.path().join("wiki/tiddlers/Remote Note.tid")).unwrap();
        assert!(on_disk.contains("from phone"));

        store
            .apply_remote_change(
                &conn,
                &change("Remote Note", 60, put(&[("text", "edited")])),
            )
            .unwrap();
        assert_eq!(store.get_tiddler("Remote Note").unwrap()["revision"], "2");
    }

    #[test]
    fn a_remote_note_replaces_an_unreadable_file_after_copying_it() {
        let temp = tempdir().unwrap();
        let file = temp.path().join("wiki/tiddlers/A.tid");
        let mut store = WikiStore::new(temp.path().join("wiki")).unwrap();
        std::fs::write(&file, [0xff]).unwrap();
        store.reload_from_disk().unwrap();
        let remote = change("A", 50, put(&[("text", "REMOTE")]));
        store.apply_remote_change(&conn(), &remote).unwrap();
        assert!(std::fs::read_to_string(&file).unwrap().contains("REMOTE"));
        let copy = temp.path().join("wiki/conflicts/A.tid.1.unreadable");
        assert_eq!(std::fs::read(copy).unwrap(), [0xff]);
    }

    #[test]
    fn a_remote_change_that_cannot_be_written_applies_when_it_is_pulled_again() {
        let temp = tempdir().unwrap();
        let mut store = WikiStore::new(temp.path().join("wiki")).unwrap();
        let conn = conn();
        let file = temp.path().join("wiki/tiddlers/A.tid");
        let first = change("A", 50, put(&[("text", "first")]));
        store.apply_remote_change(&conn, &first).unwrap();
        let second = change("A", 60, put(&[("text", "second")]));
        for change in [second, change("A", 70, Op::Delete)] {
            let written = std::fs::read(&file).unwrap();
            // A folder in the file's place refuses the write and the delete.
            std::fs::remove_file(&file).unwrap();
            std::fs::create_dir(&file).unwrap();
            assert!(store.apply_remote_change(&conn, &change).is_err());
            std::fs::remove_dir(&file).unwrap();
            std::fs::write(&file, written).unwrap();
            let again = store.apply_remote_change(&conn, &change).unwrap();
            assert_ne!(again, Merge::Unchanged, "{:?}", change.op);
        }
        assert!(!file.exists());
    }

    #[test]
    fn remote_org_notes_stay_plain_org_files() {
        let temp = tempdir().unwrap();
        let mut store = WikiStore::new(temp.path().join("wiki")).unwrap();
        let conn = conn();
        let path = temp.path().join("wiki/tiddlers/Plan.org");
        for (wall_ms, body) in [(50, "* First\n"), (60, "* Second\n")] {
            let text = format!("#+TITLE: Plan\n\n{body}");
            let op = put(&[("type", "text/x-org"), ("text", &text)]);
            store
                .apply_remote_change(&conn, &change("Plan", wall_ms, op))
                .unwrap();
            assert_eq!(std::fs::read_to_string(&path).unwrap(), text);
            assert!(store.reload_with_external_edits().unwrap().is_empty());
            assert_eq!(store.get_tiddler("Plan").unwrap()["text"], text);
        }
        std::fs::write(&path, "#+TITLE: Plan\n\n* Edited in Emacs\n").unwrap();
        assert_eq!(store.reload_with_external_edits().unwrap().len(), 1);
    }

    #[test]
    fn remote_delete_removes_the_file_and_older_puts_do_not_restore_it() {
        let temp = tempdir().unwrap();
        let mut store = WikiStore::new(temp.path().join("wiki")).unwrap();
        let conn = conn();
        store
            .save_tiddler("Note", [("text".to_string(), "hi".to_string())].into())
            .unwrap();
        let path = temp.path().join("wiki/tiddlers/Note.tid");
        assert!(path.exists());

        let merge = store
            .apply_remote_change(&conn, &change("Note", 50, Op::Delete))
            .unwrap();
        assert_eq!(merge, Merge::Delete);
        assert!(!path.exists());
        assert!(store.get_tiddler("Note").is_err());

        let merge = store
            .apply_remote_change(&conn, &change("Note", 40, put(&[("text", "old")])))
            .unwrap();
        assert_eq!(merge, Merge::Unchanged);
        assert!(!path.exists());
    }
    #[test]
    fn external_tid_edits_are_found_on_reload() {
        let temp = tempdir().unwrap();
        let mut store = WikiStore::new(temp.path().join("wiki")).unwrap();
        store
            .save_tiddler(
                "Kept",
                crate::app_core::btree_map([("title", "Kept"), ("text", "same")]),
            )
            .unwrap();
        store
            .save_tiddler(
                "Gone",
                crate::app_core::btree_map([("title", "Gone"), ("text", "bye")]),
            )
            .unwrap();
        assert!(store.reload_with_external_edits().unwrap().is_empty());

        let dir = temp.path().join("wiki/tiddlers");
        std::fs::write(dir.join("Kept.tid"), "title: Kept\n\nedited elsewhere").unwrap();
        std::fs::write(dir.join("New.tid"), "title: New\n\nfrom an editor").unwrap();
        std::fs::remove_file(dir.join("Gone.tid")).unwrap();

        let mut edits = store.reload_with_external_edits().unwrap();
        edits.sort_by(|a, b| a.0.cmp(&b.0));
        let summary: Vec<_> = edits
            .iter()
            .map(|(title, old, new)| {
                let text = |f: &Option<TwFields>| f.as_ref().map(|f| f["text"].clone());
                (title.as_str(), text(old), text(new))
            })
            .collect();
        assert_eq!(
            summary,
            vec![
                ("Gone", Some("bye".into()), None),
                ("Kept", Some("same".into()), Some("edited elsewhere".into())),
                ("New", None, Some("from an editor".into())),
            ]
        );
        assert!(store.reload_with_external_edits().unwrap().is_empty());
    }

    #[test]
    fn remote_writes_are_not_reported_as_external_edits() {
        let temp = tempdir().unwrap();
        let mut store = WikiStore::new(temp.path().join("wiki")).unwrap();
        let conn = conn();
        store
            .apply_remote_change(&conn, &change("Remote", 50, put(&[("text", "from phone")])))
            .unwrap();
        assert!(store.reload_with_external_edits().unwrap().is_empty());
    }
}

#[cfg(test)]
mod round_tests {
    use super::*;
    use crate::sync::change::Op;
    use crate::sync::crypto::WikiKey;
    use crate::sync::engine::memory::MemoryRemote;
    use crate::sync::engine::{sync_wiki, WikiCrypto};
    use crate::sync::store;
    use crate::{AppCore, PlatformMode};
    use tempfile::tempdir;
    use uuid::Uuid;

    const LABEL: &str = super::super::DEFAULT_DESKTOP_WINDOW_LABEL;

    /// A second device that shares the remote, with no wiki folder.
    fn other_device(wiki_id: Uuid) -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        local::init_schema(&conn).unwrap();
        local::link_wiki(&conn, "/phone", wiki_id, &[], 1).unwrap();
        conn
    }

    fn other_device_saves(
        conn: &Connection,
        remote: &MemoryRemote,
        crypto: &WikiCrypto,
        title: &str,
        text: &str,
    ) {
        let fields: TwFields = [
            ("title".to_string(), title.to_string()),
            ("text".to_string(), text.to_string()),
        ]
        .into();
        local::record_save(conn, "/phone", title, None, &fields, 4_000_000_000_000).unwrap();
        sync_wiki(conn, "/phone", remote, crypto, 50, &mut |_| Ok(())).unwrap();
    }

    fn setup() -> (tempfile::TempDir, AppCore, String, WikiCrypto) {
        let temp = tempdir().unwrap();
        let mut core = AppCore::new(temp.path().join("data"), PlatformMode::Desktop).unwrap();
        core.open_desktop_path(temp.path().join("wiki")).unwrap();
        let root = core
            .wiki_store_for_invocation(LABEL)
            .unwrap()
            .wiki_root()
            .display()
            .to_string();
        let mut crypto = WikiCrypto::new(Uuid::from_u128(5), WikiKey::generate(), 1);
        let device = std::sync::Arc::new(crate::sync::identity::DeviceKeys::generate());
        crypto.signers.insert(
            Uuid::from_u128(6),
            (Uuid::from_u128(1), device.public().signing),
        );
        crypto.signer = Some((Uuid::from_u128(6), device));
        crypto.signers_fresh = true;
        (temp, core, root, crypto)
    }

    #[test]
    fn only_outside_edits_refresh_the_windows_of_a_wiki() {
        for marker in ["tiddlers", ".obsidian", "logseq"] {
            let temp = tempdir().unwrap();
            let root = temp.path().canonicalize().unwrap().join("wiki");
            std::fs::create_dir_all(root.join(marker)).unwrap();
            let mut core = AppCore::new(temp.path().join("data"), PlatformMode::Desktop).unwrap();
            core.open_desktop_path(root.clone()).unwrap();
            assert!(core.open_wiki_roots().contains(&root));

            let store = core.wiki_store_for_invocation_mut(LABEL).unwrap();
            let fields = crate::app_core::btree_map([
                ("text", "a note\n\nwith two parts"),
                ("tags", "plan [[two words]]"),
                ("caption", ""),
                ("type", "text/x-markdown"),
            ]);
            store.save_tiddler("Mine", fields).unwrap();
            let state = crate::app_core::btree_map([("list", "Mine")]);
            store.save_tiddler("$:/StoryList", state).unwrap();
            let path = store.tiddlers["Mine"].path.clone();
            assert!(
                core.windows_with_outside_edits(&root).unwrap().is_empty(),
                "own saves in a {marker} wiki"
            );

            let written = std::fs::read_to_string(&path).unwrap();
            std::fs::write(&path, written.replace("a note", "their note")).unwrap();
            let windows = core.windows_with_outside_edits(&root).unwrap();
            assert_eq!(windows, [LABEL], "outside edit in a {marker} wiki");
            assert!(core.windows_with_outside_edits(&root).unwrap().is_empty());
            let elsewhere = temp.path().join("other");
            assert!(core
                .windows_with_outside_edits(&elsewhere)
                .unwrap()
                .is_empty());
        }
    }

    #[test]
    fn the_watcher_does_not_copy_unchanged_notes() {
        for marker in ["tiddlers", ".obsidian", "logseq"] {
            let temp = tempdir().unwrap();
            let root = temp.path().canonicalize().unwrap().join("wiki");
            std::fs::create_dir_all(root.join(marker)).unwrap();
            let mut core = AppCore::new(temp.path().join("data"), PlatformMode::Desktop).unwrap();
            core.open_desktop_path(root.clone()).unwrap();
            let store = core.wiki_store_for_invocation_mut(LABEL).unwrap();
            for index in 0..20 {
                let fields = crate::app_core::btree_map([("text", "unchanged")]);
                store
                    .save_tiddler(&format!("Note {index}"), fields)
                    .unwrap();
            }
            core.windows_with_outside_edits(&root).unwrap();

            let store = core.wiki_store_for_invocation_mut(LABEL).unwrap();
            let typed = crate::app_core::btree_map([("text", "typed")]);
            store.save_tiddler("Typed", typed).unwrap();
            let before = COPIES.get();
            assert!(core.windows_with_outside_edits(&root).unwrap().is_empty());
            // The saved note, before and after.
            assert_eq!(COPIES.get() - before, 2, "in a {marker} wiki");
        }
    }

    #[test]
    fn a_changed_date_format_that_swaps_two_days_tells_the_window() {
        let temp = tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap().join("wiki");
        for folder in ["logseq", "journals"] {
            std::fs::create_dir_all(root.join(folder)).unwrap();
        }
        std::fs::write(root.join("journals/2024_01_02.md"), "- January").unwrap();
        std::fs::write(root.join("journals/2024_02_01.md"), "- February").unwrap();
        let mut core = AppCore::new(temp.path().join("data"), PlatformMode::Desktop).unwrap();
        core.open_desktop_path(root.clone()).unwrap();
        assert!(core.windows_with_outside_edits(&root).unwrap().is_empty());

        let config = "{:journal/file-name-format \"yyyy_dd_MM\"}";
        std::fs::write(root.join("logseq/config.edn"), config).unwrap();
        assert_eq!(core.windows_with_outside_edits(&root).unwrap(), [LABEL]);
    }

    /// What the watcher did before it looked only at the files read again: it compared
    /// every tiddler. The two must tell windows and record edits alike.
    fn compare_everything(core: &mut AppCore) -> AppResult<bool> {
        let store = core.wiki_store_for_invocation(LABEL)?;
        let (before, format) = (store.snapshot(), store.format);
        core.reload_and_record_external_edits(LABEL)?;
        let edits = core.wiki_store_for_invocation(LABEL)?.edits_since(before);
        Ok(edits
            .iter()
            .any(|(_, old, new)| in_file(format, old) != in_file(format, new)))
    }

    struct Twin {
        _temp: tempfile::TempDir,
        core: AppCore,
        root: std::path::PathBuf,
    }

    /// Whether the windows were told, and everything that was recorded or kept.
    type Seen = (Result<bool, ()>, Vec<String>, Vec<String>, Option<usize>);

    impl Twin {
        fn new(marker: &str, files: &[(String, String)]) -> Self {
            let temp = tempdir().unwrap();
            let root = temp.path().canonicalize().unwrap().join("wiki");
            std::fs::create_dir_all(root.join(marker)).unwrap();
            for (name, text) in files {
                let path = root.join(name);
                std::fs::create_dir_all(path.parent().unwrap()).unwrap();
                std::fs::write(path, text).unwrap();
            }
            let mut core = AppCore::new(temp.path().join("data"), PlatformMode::Desktop).unwrap();
            core.open_desktop_path(root.clone()).unwrap();
            core.link_wiki_for_window(LABEL, Uuid::from_u128(5))
                .unwrap();
            Self {
                _temp: temp,
                core,
                root,
            }
        }

        fn seen(&mut self, told: AppResult<bool>) -> Seen {
            let conn = self.core.connection().unwrap();
            let root = self.root.display().to_string();
            let queued = crate::sync::store::outbox(&conn, &root, 1000)
                .unwrap()
                .into_iter()
                .map(|(_, change)| match change.op {
                    Op::Delete => format!("delete {}", change.title),
                    Op::Put { fields, .. } => {
                        let names: Vec<_> = fields.keys().collect();
                        format!("put {} {names:?}", change.title)
                    }
                })
                .collect();
            let store = self.core.wiki_store_for_invocation(LABEL).unwrap();
            let titles = store.tiddlers.keys().cloned().collect();
            let trash = store.get_tiddler(trash::TITLE).ok();
            let trash = trash.map(|fields| fields["text"].matches("trashedAt").count());
            (told.map_err(drop), queued, titles, trash)
        }
    }

    #[test]
    fn the_watcher_matches_a_compare_of_every_tiddler() {
        type Step = (&'static str, Box<dyn Fn(&mut Twin)>);
        for (marker, dir, extension, assets) in [
            ("tiddlers", "tiddlers/", "tid", "tiddlers/"),
            (".obsidian", "", "md", ""),
            ("logseq", "pages/", "md", "assets/"),
        ] {
            let native = marker == "tiddlers";
            let name = move |title: &str| format!("{dir}{title}.{extension}");
            let text = move |title: &str, body: &str| {
                if native {
                    format!("title: {title}\n\n{body}")
                } else {
                    body.to_string()
                }
            };
            let mut files: Vec<(String, String)> = ["A", "B", "C"]
                .map(|title| (name(title), text(title, title)))
                .into();
            if !native {
                files.push((format!("{assets}a/pic.png"), "same".into()));
                files.push((format!("{assets}b/pic.png"), "same".into()));
            }
            let put = move |file: String, bytes: Vec<u8>| -> Box<dyn Fn(&mut Twin)> {
                Box::new(move |wiki| std::fs::write(wiki.root.join(&file), &bytes).unwrap())
            };
            let rename = |from: String, to: String| -> Box<dyn Fn(&mut Twin)> {
                Box::new(move |wiki| {
                    std::fs::rename(wiki.root.join(&from), wiki.root.join(&to)).unwrap()
                })
            };
            let remove = |file: String| -> Box<dyn Fn(&mut Twin)> {
                Box::new(move |wiki| std::fs::remove_file(wiki.root.join(&file)).unwrap())
            };
            let save = |title: &'static str, body: &'static str| -> Box<dyn Fn(&mut Twin)> {
                Box::new(move |wiki| {
                    let store = wiki.core.wiki_store_for_invocation_mut(LABEL).unwrap();
                    let fields = crate::app_core::btree_map([("text", body), ("tags", "t")]);
                    store.save_tiddler(title, fields).unwrap();
                })
            };
            let due = || -> Box<dyn Fn(&mut Twin)> {
                Box::new(|wiki| {
                    let store = wiki.core.wiki_store_for_invocation_mut(LABEL).unwrap();
                    for (_, from) in store.held.values_mut() {
                        *from = std::time::Instant::now();
                    }
                })
            };
            let mut steps: Vec<Step> = vec![
                ("nothing", Box::new(|_| {})),
                ("own new note", save("Mine", "mine")),
                ("own save", save("A", "typed")),
                ("own state", save("$:/StoryList", "")),
                (
                    "own delete",
                    Box::new(|wiki| {
                        let store = wiki.core.wiki_store_for_invocation_mut(LABEL).unwrap();
                        store.delete_tiddler("Mine").unwrap();
                    }),
                ),
                ("new file", put(name("D"), text("D", "d").into())),
                ("same bytes", put(name("B"), text("B", "B").into())),
                ("edit", put(name("B"), text("B", "theirs").into())),
                ("rename", rename(name("B"), name("E"))),
                ("unreadable", put(name("C"), vec![0xff, 0xfe])),
                ("still unreadable", Box::new(|_| {})),
                ("readable, unchanged", put(name("C"), text("C", "C").into())),
                ("unreadable again", put(name("C"), vec![0xff])),
                ("readable, changed", put(name("C"), text("C", "new").into())),
                ("renamed, unreadable", rename(name("C"), name("F"))),
                ("and broken", put(name("F"), vec![0xff])),
                ("first read", put(name("F"), text("C", "back").into())),
                ("removed", remove(name("D"))),
                ("trash is due", due()),
                ("removed again", remove(name("E"))),
                ("trash grows", due()),
            ];
            if !native {
                steps.push(("retitled", remove(format!("{assets}a/pic.png"))));
            }
            steps.push((
                "folder gone",
                Box::new(|wiki| {
                    std::fs::rename(&wiki.root, wiki.root.with_extension("gone")).unwrap()
                }),
            ));
            steps.push((
                "folder back",
                Box::new(|wiki| {
                    std::fs::rename(wiki.root.with_extension("gone"), &wiki.root).unwrap()
                }),
            ));

            let mut new = Twin::new(marker, &files);
            let mut old = Twin::new(marker, &files);
            let mut told = 0;
            for (step, change) in &steps {
                change(&mut new);
                change(&mut old);
                let windows = new.core.windows_with_outside_edits(&new.root);
                let windows = windows.map(|windows| !windows.is_empty());
                let before = compare_everything(&mut old.core);
                let (new, old) = (new.seen(windows), old.seen(before));
                told += usize::from(new.0 == Ok(true));
                assert_eq!(new, old, "{step} in a {marker} wiki");
            }
            assert!(told > 5, "{told} in a {marker} wiki");
            let trash = new.seen(Ok(false)).3;
            assert_eq!(trash, native.then_some(2), "in a {marker} wiki");
        }
    }

    #[test]
    fn a_synced_wiki_opens_by_its_remote_id() {
        let (temp, mut core, root, crypto) = setup();
        core.link_wiki_for_window(LABEL, crypto.wiki_id).unwrap();
        core.open_desktop_path(temp.path().join("other")).unwrap();

        core.open_synced_wiki_for_window(crypto.wiki_id, LABEL)
            .unwrap();
        let open = core
            .wiki_store_for_invocation(LABEL)
            .unwrap()
            .wiki_root()
            .display()
            .to_string();
        assert_eq!(open, root);

        let missing = core
            .open_synced_wiki_for_window(Uuid::from_u128(99), LABEL)
            .unwrap_err();
        assert!(missing.contains("not on this device"), "{missing}");
    }

    #[test]
    fn round_refuses_a_wiki_that_is_not_linked() {
        let (_temp, mut core, _root, crypto) = setup();
        let result = core.sync_wiki_for_window(LABEL, &MemoryRemote::default(), &crypto);
        assert!(matches!(result, Err(SyncError::Local(_))));
    }

    #[test]
    fn a_wiki_with_an_unreadable_file_neither_pushes_nor_pulls() {
        let (_temp, mut core, root, crypto) = setup();
        let remote = MemoryRemote::default();
        core.link_wiki_for_window(LABEL, crypto.wiki_id).unwrap();
        core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();
        let phone = other_device(crypto.wiki_id);
        other_device_saves(&phone, &remote, &crypto, "From Phone", "hello");
        let tiddlers = std::path::Path::new(&root).join("tiddlers");
        std::fs::write(tiddlers.join("Mine.tid"), "title: Mine\n\nmine").unwrap();
        core.reload_and_record_external_edits(LABEL).unwrap();
        let file = tiddlers.join("GettingStarted.tid");
        let readable = std::fs::read(&file).unwrap();
        std::fs::write(&file, [0xff]).unwrap();
        let _ = core.reload_and_record_external_edits(LABEL);

        let sent = remote.rows.borrow().len();
        let error = core.sync_wiki_for_window(LABEL, &remote, &crypto);
        assert!(format!("{error:?}").contains("GettingStarted.tid"));
        assert_eq!(remote.rows.borrow().len(), sent);
        assert!(core.get_tiddler("From Phone").is_err());

        // After the pause, the first round only pulls.
        std::fs::write(&file, readable).unwrap();
        core.reload_and_record_external_edits(LABEL).unwrap();
        let report = core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();
        assert_eq!(report.pushed, 0);
        assert!(core.get_tiddler("From Phone").is_ok());
        let report = core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();
        assert_eq!(report.pushed, 1);
    }

    #[test]
    fn round_uploads_the_wiki_and_writes_remote_changes_with_history() {
        let (_temp, mut core, root, crypto) = setup();
        let remote = MemoryRemote::default();
        let conn = core.connection().unwrap();
        let seeded = core.link_wiki_for_window(LABEL, crypto.wiki_id).unwrap();
        assert!(seeded > 0, "the seeded GettingStarted tiddler is queued");

        let phone = other_device(crypto.wiki_id);
        other_device_saves(&phone, &remote, &crypto, "From Phone", "hello desktop");

        let report = core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();
        assert_eq!(report.pushed, seeded);
        assert!(store::outbox(&conn, &root, 10).unwrap().is_empty());

        let store = core.wiki_store_for_invocation(LABEL).unwrap();
        assert_eq!(
            store.get_tiddler("From Phone").unwrap()["text"],
            "hello desktop"
        );
        assert!(std::path::Path::new(&root)
            .join("tiddlers/From Phone.tid")
            .exists());
        let versions = crate::history::list_versions(&conn, &root, "From Phone").unwrap();
        assert_eq!(
            versions.len(),
            1,
            "remote writes are kept in version history"
        );
        let author = Uuid::from_u128(1).to_string();
        assert_eq!(
            versions[0].author.as_deref(),
            Some(author.as_str()),
            "by the account that signed them"
        );
    }
    #[test]
    fn a_round_writes_a_saved_copy_of_a_note_that_another_device_also_created() {
        let (_temp, mut core, root, crypto) = setup();
        let remote = MemoryRemote::default();
        core.link_wiki_for_window(LABEL, crypto.wiki_id).unwrap();
        let tid = std::path::Path::new(&root).join("tiddlers/Day.tid");
        std::fs::write(tid, "title: Day\ntype: text/x-markdown\n\nlaptop notes").unwrap();
        core.reload_and_record_external_edits(LABEL).unwrap();
        other_device_saves(
            &other_device(crypto.wiki_id),
            &remote,
            &crypto,
            "Day",
            "phone",
        );

        core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();
        core.reload_and_record_external_edits(LABEL).unwrap();
        let store = core.wiki_store_for_invocation(LABEL).unwrap();
        let mut titles = store.tiddlers.keys();
        let copy = titles.find(|title| title.starts_with("Day (saved copy "));
        let copy = store.get_tiddler(copy.unwrap()).unwrap();
        assert_eq!(copy["text"], "laptop notes");
        assert_eq!(copy["type"], "text/x-markdown");
        assert_eq!(store.get_tiddler("Day").unwrap()["text"], "phone");
        let report = core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();
        assert_eq!((report.pushed, report.pulled), (1, 1));
    }

    #[test]
    fn a_saved_copy_that_cannot_be_queued_is_made_by_a_later_round() {
        let (_temp, mut core, root, crypto) = setup();
        let remote = MemoryRemote::default();
        core.link_wiki_for_window(LABEL, crypto.wiki_id).unwrap();
        let tid = std::path::Path::new(&root).join("tiddlers/Day.tid");
        std::fs::write(tid, "title: Day\n\nlaptop notes").unwrap();
        core.reload_and_record_external_edits(LABEL).unwrap();
        let phone = other_device(crypto.wiki_id);
        other_device_saves(&phone, &remote, &crypto, "Day", "phone");
        let conn = core.connection().unwrap();
        conn.execute_batch(
            "CREATE TRIGGER full BEFORE INSERT ON sync_outbox
             BEGIN SELECT RAISE(ABORT, 'full'); END",
        )
        .unwrap();
        core.sync_wiki_for_window(LABEL, &remote, &crypto)
            .unwrap_err();
        conn.execute_batch("DROP TRIGGER full").unwrap();

        let report = core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();
        assert_eq!((report.pulled, report.copied), (0, 1));
        assert_eq!(store::outbox(&conn, &root, 10).unwrap().len(), 1);
    }

    #[test]
    fn a_link_cut_short_queues_nothing_and_the_next_one_queues_every_note() {
        let (_temp, mut core, root, crypto) = setup();
        let store = core.wiki_store_for_invocation_mut(LABEL).unwrap();
        for title in ["A", "B", "C"] {
            let fields = crate::app_core::btree_map([("text", "body")]);
            store.save_tiddler(title, fields).unwrap();
        }
        let conn = core.connection().unwrap();
        conn.execute_batch(
            "CREATE TRIGGER full BEFORE INSERT ON sync_outbox
             WHEN (SELECT COUNT(*) FROM sync_outbox) >= 2
             BEGIN SELECT RAISE(ABORT, 'disk is full'); END;",
        )
        .unwrap();
        assert!(core.link_wiki_for_window(LABEL, crypto.wiki_id).is_err());
        assert_eq!(local::linked_wiki(&conn, &root).unwrap(), None);
        assert_eq!(store::outbox_len(&conn, &root).unwrap(), 0);

        conn.execute_batch("DROP TRIGGER full").unwrap();
        let queued = core.link_wiki_for_window(LABEL, crypto.wiki_id).unwrap();
        assert_eq!(queued, 6);
    }

    /// What an older version left after a join, or an enable cut short.
    fn old_link(core: &AppCore, root: &str, wiki_id: Uuid) -> Connection {
        let conn = core.connection().unwrap();
        conn.execute(
            "INSERT INTO sync_links (wiki_root, remote_wiki_id) VALUES (?1, ?2)",
            [root, &wiki_id.to_string()],
        )
        .unwrap();
        conn
    }

    /// The notes a new device ends up with.
    fn replay(
        remote: &MemoryRemote,
        crypto: &WikiCrypto,
    ) -> std::collections::BTreeMap<String, TwFields> {
        let fresh = other_device(crypto.wiki_id);
        let mut notes = std::collections::BTreeMap::new();
        sync_wiki(&fresh, "/phone", remote, crypto, 50, &mut |change| {
            let current = notes.get(&change.title);
            match local::merge_remote(&fresh, "/phone", change, current)? {
                Merge::Write(fields) => drop(notes.insert(change.title.clone(), fields)),
                Merge::Delete => drop(notes.remove(&change.title)),
                Merge::Unchanged => {}
            }
            Ok(())
        })
        .unwrap();
        notes
    }

    #[test]
    fn a_repair_skips_a_deleted_title_and_its_next_save_sends_the_text() {
        let (_temp, mut core, root, crypto) = setup();
        let remote = MemoryRemote::default();
        let conn = old_link(&core, &root, crypto.wiki_id);
        let queued = crate::app_core::btree_map([("title", "Queued"), ("text", "q")]);
        local::record_save(&conn, &root, "Queued", None, &queued, 5).unwrap();
        local::record_delete(&conn, &root, "Gone", &TwFields::new(), 6).unwrap();
        sync_wiki(&conn, &root, &remote, &crypto, 50, &mut |_| Ok(())).unwrap();
        let store = core.wiki_store_for_invocation_mut(LABEL).unwrap();
        let fields = crate::app_core::btree_map([("text", "stale")]);
        store.save_tiddler("Gone", fields).unwrap();
        core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();

        let old = crate::app_core::btree_map([("title", "Gone"), ("text", "stale")]);
        let new = crate::app_core::btree_map([("title", "Gone"), ("text", "again")]);
        local::record_save(&conn, &root, "Gone", Some(&old), &new, 7).unwrap();
        core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();
        assert_eq!(replay(&remote, &crypto)["Gone"]["text"], "again");
    }

    #[test]
    fn a_repair_queues_nothing_for_a_folder_already_queued_in_full() {
        let (_temp, mut core, root, crypto) = setup();
        let remote = MemoryRemote::default();
        let conn = old_link(&core, &root, crypto.wiki_id);
        let store = core.wiki_store_for_invocation(LABEL).unwrap();
        for (title, fields) in super::every_tiddler(store) {
            local::record_save(&conn, &root, &title, None, &fields, 5).unwrap();
        }
        sync_wiki(&conn, &root, &remote, &crypto, 50, &mut |_| Ok(())).unwrap();
        core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();
        assert!(!local::needs_backfill(&conn, &root).unwrap());
        assert_eq!(store::outbox_len(&conn, &root).unwrap(), 0);
    }

    #[test]
    fn a_failed_repair_keeps_the_round_report_and_runs_again() {
        let (_temp, mut core, root, crypto) = setup();
        let remote = MemoryRemote::default();
        let conn = old_link(&core, &root, crypto.wiki_id);
        let phone = other_device(crypto.wiki_id);
        other_device_saves(&phone, &remote, &crypto, "Theirs", "theirs");
        conn.execute_batch(
            "CREATE TRIGGER full BEFORE INSERT ON sync_backfilled
             BEGIN SELECT RAISE(ABORT, 'disk is full'); END;",
        )
        .unwrap();
        let report = core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();
        assert_eq!(report.pulled, 1);

        conn.execute_batch("DROP TRIGGER full").unwrap();
        core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();
        assert!(!local::needs_backfill(&conn, &root).unwrap());
    }

    #[test]
    fn a_folder_joined_by_an_old_version_uploads_nothing_of_its_own() {
        let (_temp, mut core, root, crypto) = setup();
        let remote = MemoryRemote::default();
        old_link(&core, &root, crypto.wiki_id);
        // Nobody has written yet, so nothing shows who enabled sync.
        let report = core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();
        assert_eq!(report.pushed, 0);
        let phone = other_device(crypto.wiki_id);
        other_device_saves(&phone, &remote, &crypto, "Theirs", "theirs");
        for _ in 0..2 {
            let report = core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();
            assert_eq!(report.pushed, 0);
        }
    }

    #[test]
    fn a_viewer_queues_nothing_to_repair_a_cut_short_enable() {
        let (_temp, mut core, root, crypto) = setup();
        let remote = MemoryRemote::default();
        let conn = old_link(&core, &root, crypto.wiki_id);
        let queued = crate::app_core::btree_map([("title", "Queued"), ("text", "q")]);
        local::record_save(&conn, &root, "Queued", None, &queued, 5).unwrap();
        sync_wiki(&conn, &root, &remote, &crypto, 50, &mut |_| Ok(())).unwrap();
        remote.viewer.set(true);
        core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();
        assert_eq!(store::outbox_len(&conn, &root).unwrap(), 0);
    }

    #[test]
    fn a_folder_linked_without_all_its_notes_queues_them_once_after_a_pull() {
        let (_temp, mut core, root, crypto) = setup();
        let remote = MemoryRemote::default();
        let conn = old_link(&core, &root, crypto.wiki_id);
        // Queued before the enable was cut short, so its row is the first one.
        let queued = crate::app_core::btree_map([("title", "Queued"), ("text", "q")]);
        local::record_save(&conn, &root, "Queued", None, &queued, 5).unwrap();
        sync_wiki(&conn, &root, &remote, &crypto, 50, &mut |_| Ok(())).unwrap();
        let phone = other_device(crypto.wiki_id);
        other_device_saves(&phone, &remote, &crypto, "Newer", "from phone");
        local::record_delete(&phone, "/phone", "Gone", &TwFields::new(), 5).unwrap();
        sync_wiki(&phone, "/phone", &remote, &crypto, 50, &mut |_| Ok(())).unwrap();
        let store = core.wiki_store_for_invocation_mut(LABEL).unwrap();
        for title in ["Gone", "Newer", "Missed", "Also On Phone", "Retagged"] {
            let fields = crate::app_core::btree_map([("text", "stale")]);
            store.save_tiddler(title, fields).unwrap();
        }
        let old = store.get_tiddler("Retagged").unwrap();
        let mut tagged = old.clone();
        tagged.insert("tags".into(), "new".into());
        local::record_save(&conn, &root, "Retagged", Some(&old), &tagged, 6).unwrap();
        store.save_tiddler("Retagged", tagged).unwrap();

        core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();
        other_device_saves(&phone, &remote, &crypto, "Also On Phone", "phone wins");
        let report = core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();
        assert_eq!(report.copied, 1);
        let report = core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();
        assert_eq!(report.pushed, 1);
        let report = core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();
        assert_eq!(report.pushed, 0);

        let notes = replay(&remote, &crypto);
        let mut copies = notes.keys().filter(|title| title.contains("(saved copy"));
        assert_eq!(notes[copies.next().unwrap()]["text"], "stale");
        assert_eq!(copies.next(), None);
        assert!(!notes.contains_key("Gone"));
        assert_eq!(notes["Newer"]["text"], "from phone");
        assert_eq!(notes["Missed"]["text"], "stale");
        assert_eq!(notes["Retagged"]["text"], "stale");
        assert_eq!(notes["Retagged"]["tags"], "new");
        assert_eq!(notes["Also On Phone"]["text"], "phone wins");
        let store = core.wiki_store_for_invocation(LABEL).unwrap();
        assert!(store.get_tiddler("Gone").is_err());
        assert_eq!(store.get_tiddler("Newer").unwrap()["text"], "from phone");
        assert_eq!(
            store.get_tiddler("Also On Phone").unwrap()["text"],
            "phone wins"
        );
    }

    #[test]
    fn a_joined_folder_uploads_nothing_of_its_own() {
        let (_temp, mut core, _root, crypto) = setup();
        let remote = MemoryRemote::default();
        core.join_wiki_for_window(LABEL, crypto.wiki_id).unwrap();
        for _ in 0..2 {
            let report = core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();
            assert_eq!(report.pushed, 0);
        }
    }

    #[test]
    fn external_tid_edits_reach_other_devices() {
        let (_temp, mut core, root, crypto) = setup();
        let remote = MemoryRemote::default();
        core.link_wiki_for_window(LABEL, crypto.wiki_id).unwrap();
        core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();

        let tid = std::path::Path::new(&root).join("tiddlers/Edited Elsewhere.tid");
        std::fs::write(tid, "title: Edited Elsewhere\n\nwritten by vim").unwrap();
        assert_eq!(core.reload_and_record_external_edits(LABEL).unwrap(), 1);
        core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();

        let phone = other_device(crypto.wiki_id);
        let mut texts = Vec::new();
        sync_wiki(&phone, "/phone", &remote, &crypto, 50, &mut |change| {
            if change.title == "Edited Elsewhere" {
                texts.push(local::merge_remote(&phone, "/phone", change, None)?);
            }
            Ok(())
        })
        .unwrap();
        assert!(matches!(&texts[..], [Merge::Write(f)] if f["text"] == "written by vim"));
    }
    #[test]
    fn a_missing_folder_is_not_a_delete_of_every_note() {
        for gone in ["", "tiddlers"] {
            let (temp, mut core, root, crypto) = setup();
            core.link_wiki_for_window(LABEL, crypto.wiki_id).unwrap();
            let conn = core.connection().unwrap();
            store::ack(&conn, &root, i64::MAX).unwrap();
            let folder = std::path::Path::new(&root).join(gone);
            let away = temp.path().join("away");
            std::fs::rename(&folder, &away).unwrap();

            let error = core.reload_and_record_external_edits(LABEL);
            assert!(error.is_err(), "{gone:?}: reload of a missing folder");
            assert_eq!(store::outbox(&conn, &root, 10).unwrap().len(), 0);
            let store = core.wiki_store_for_invocation_mut(LABEL).unwrap();
            let mut fields = store.get_tiddler("GettingStarted").unwrap();
            fields.insert("text".into(), "typed while away".into());
            assert!(store.save_tiddler("GettingStarted", fields).is_err());
            assert!(store.save_tiddler("New", TwFields::new()).is_err());
            assert!(store.delete_tiddler("GettingStarted").is_err());
            assert!(store.get_tiddler("GettingStarted").is_ok());
            let remote = MemoryRemote::default();
            let phone = other_device(crypto.wiki_id);
            other_device_saves(&phone, &remote, &crypto, "From Phone", "hello");
            assert!(core.sync_wiki_for_window(LABEL, &remote, &crypto).is_err());
            assert!(!folder.exists(), "{gone:?}: the folder was recreated");

            std::fs::rename(&away, &folder).unwrap();
            assert_eq!(core.reload_and_record_external_edits(LABEL).unwrap(), 0);
            core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();
            let store = core.wiki_store_for_invocation(LABEL).unwrap();
            assert_eq!(store.get_tiddler("From Phone").unwrap()["text"], "hello");
        }
    }

    /// Runs as a user that permissions bind: root reads the folder all the same.
    #[cfg(unix)]
    #[test]
    fn an_unreadable_subfolder_neither_stops_the_launch_nor_deletes() {
        use std::{fs, os::unix::fs::PermissionsExt};
        let (temp, mut core, root, crypto) = setup();
        core.link_wiki_for_window(LABEL, crypto.wiki_id).unwrap();
        let conn = core.connection().unwrap();
        store::ack(&conn, &root, i64::MAX).unwrap();
        drop(core);
        let private = std::path::Path::new(&root).join("tiddlers/private");
        fs::create_dir(&private).unwrap();
        let mode = |bits| fs::set_permissions(&private, fs::Permissions::from_mode(bits)).unwrap();
        mode(0o000);
        let locked = fs::read_dir(&private).is_err();

        let launched = AppCore::new(temp.path().join("data"), PlatformMode::Desktop);
        mode(0o755);
        let core = launched.expect("the app starts");
        if locked {
            assert!(
                core.wiki_store_for_invocation(LABEL).is_err(),
                "no wiki open"
            );
            assert_eq!(store::outbox(&conn, &root, 10).unwrap().len(), 0);
        }
    }

    #[test]
    fn a_byte_order_mark_does_not_delete_a_note() {
        let (_temp, mut core, root, crypto) = setup();
        core.link_wiki_for_window(LABEL, crypto.wiki_id).unwrap();
        let conn = core.connection().unwrap();
        store::ack(&conn, &root, i64::MAX).unwrap();
        let path = std::path::Path::new(&root).join("tiddlers/GettingStarted.tid");
        let written = std::fs::read_to_string(&path).unwrap();
        std::fs::write(&path, format!("\u{feff}{written}")).unwrap();

        assert_eq!(core.reload_and_record_external_edits(LABEL).unwrap(), 0);
        let store = core.wiki_store_for_invocation(LABEL).unwrap();
        assert!(store.get_tiddler("GettingStarted").is_ok());
    }

    #[test]
    fn whatever_rescans_the_folder_first_queues_outside_edits() {
        type Rescan = fn(&mut AppCore, &str);
        let rescans: [(&str, Rescan); 4] = [
            ("search, reindex or publish", |core, _| {
                core.notes_on_disk(LABEL).unwrap();
            }),
            ("reload", |core, _| {
                core.reload_wiki_from_disk_for_window(LABEL).unwrap();
            }),
            ("open the same wiki again", |core, root| {
                core.open_desktop_path(root.into()).unwrap();
            }),
            ("return from the main wiki", |core, _| {
                let subwiki = core.subwiki_list().unwrap().subwikis[0].id.clone();
                core.subwiki_switch(None).unwrap();
                core.subwiki_switch(Some(subwiki)).unwrap();
            }),
        ];
        let mut lost = Vec::new();
        for (name, rescan) in rescans {
            let (_temp, mut core, mut root, crypto) = setup();
            if name.contains("main wiki") {
                let path = std::path::Path::new(&root).join("Sub");
                std::fs::create_dir_all(&path).unwrap();
                let subwiki = core.subwiki_add(path.clone(), "Sub").unwrap();
                core.subwiki_switch(Some(subwiki.id)).unwrap();
                root = path.display().to_string();
            }
            core.link_wiki_for_window(LABEL, crypto.wiki_id).unwrap();
            let conn = core.connection().unwrap();
            store::ack(&conn, &root, i64::MAX).unwrap();
            let tid = std::path::Path::new(&root).join("tiddlers/Edited Elsewhere.tid");
            std::fs::write(tid, "title: Edited Elsewhere\n\nwritten by vim").unwrap();

            rescan(&mut core, &root);
            core.reload_and_record_external_edits(LABEL).unwrap();

            let queued = store::outbox(&conn, &root, 10).unwrap();
            if !queued.iter().any(|(_, c)| c.title == "Edited Elsewhere") {
                lost.push(name);
            }
        }
        assert!(lost.is_empty(), "edits lost after: {lost:?}");
    }
    #[test]
    fn workflow_edits_are_queued_for_sync() {
        let (_temp, mut core, root, crypto) = setup();
        core.link_wiki_for_window(LABEL, crypto.wiki_id).unwrap();
        let conn = core.connection().unwrap();
        let store = core.wiki_store_for_invocation_mut(LABEL).unwrap();
        store
            .save_tiddler("Doomed", crate::app_core::btree_map([("text", "bye")]))
            .unwrap();
        let workflow = crate::app_core::btree_map([
            ("tags", crate::workflows::WORKFLOW_TAG),
            (
                "text",
                r#"{"actions":[
                {"type":"createTiddler","title":"Made By Workflow","text":"hello"},
                {"type":"deleteTiddler","title":"Doomed"}
            ]}"#,
            ),
        ]);
        store.save_tiddler("WF", workflow).unwrap();
        store::ack(&conn, &root, i64::MAX).unwrap();

        let outcome = core
            .run_workflow_for_window(LABEL, "WF", &tw_timestamp_now())
            .unwrap();
        assert_eq!(outcome.status, "success");

        let mut queued: Vec<(String, bool)> = store::outbox(&conn, &root, 10)
            .unwrap()
            .into_iter()
            .filter(|(_, change)| change.title != "WF")
            .map(|(_, change)| {
                (
                    change.title,
                    matches!(change.op, crate::sync::change::Op::Delete),
                )
            })
            .collect();
        queued.sort();
        assert_eq!(
            queued,
            vec![
                ("Doomed".to_string(), true),
                ("Made By Workflow".to_string(), false)
            ]
        );
    }
    fn now_ms() -> u64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as u64
    }

    /// Saves on this desktop and queues the save for sync, as the Tauri commands do.
    fn save_and_queue(core: &mut AppCore, title: &str, fields: TwFields) {
        let conn = core.connection().unwrap();
        let store = core.wiki_store_for_invocation_mut(LABEL).unwrap();
        let root = store.wiki_root().display().to_string();
        let before = store.get_tiddler(title).ok();
        store.save_tiddler(title, fields).unwrap();
        let after = store.get_tiddler(title).unwrap();
        local::record_save(&conn, &root, title, before.as_ref(), &after, now_ms()).unwrap();
    }

    /// A second desktop with its own wiki folder, joined to the same remote wiki.
    fn second_desktop(crypto: &WikiCrypto) -> (tempfile::TempDir, AppCore, std::path::PathBuf) {
        let temp = tempdir().unwrap();
        let mut core = AppCore::new(temp.path().join("data"), PlatformMode::Desktop).unwrap();
        core.open_desktop_path(temp.path().join("wiki")).unwrap();
        core.join_wiki_for_window(LABEL, crypto.wiki_id).unwrap();
        let dir = std::path::Path::new(core.wiki_store_for_invocation(LABEL).unwrap().wiki_root())
            .join("tiddlers");
        (temp, core, dir)
    }

    fn markdown_note(text: &str) -> TwFields {
        crate::app_core::btree_map([("type", "text/x-markdown"), ("text", text)])
    }

    #[test]
    fn markdown_notes_and_the_setting_reach_another_desktop_encrypted_as_md_files() {
        let (_temp, mut core, _root, crypto) = setup();
        let remote = MemoryRemote::default();
        core.link_wiki_for_window(LABEL, crypto.wiki_id).unwrap();
        save_and_queue(
            &mut core,
            crate::app_core::MARKDOWN_STORAGE_SETTING,
            crate::app_core::btree_map([("text", "yes")]),
        );
        save_and_queue(&mut core, "Note", markdown_note("**secret phrase**"));
        core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();

        let sealed = remote
            .rows
            .borrow()
            .iter()
            .any(|row| row.payload.windows(13).any(|w| w == b"secret phrase"));
        assert!(!sealed, "the server only sees ciphertext");

        let (_other, mut desktop, dir) = second_desktop(&crypto);
        desktop
            .sync_wiki_for_window(LABEL, &remote, &crypto)
            .unwrap();
        let store = desktop.wiki_store_for_invocation(LABEL).unwrap();
        assert!(store.markdown_storage().enabled, "the setting syncs");
        assert_eq!(
            std::fs::read_to_string(dir.join("Note.md")).unwrap(),
            "**secret phrase**"
        );
        assert!(dir.join("Note.md.meta").exists());
        assert!(!dir.join("Note.tid").exists());
    }

    #[test]
    fn a_note_converted_on_another_device_switches_format_without_a_duplicate() {
        let (_temp, mut core, _root, crypto) = setup();
        let remote = MemoryRemote::default();
        core.link_wiki_for_window(LABEL, crypto.wiki_id).unwrap();
        save_and_queue(
            &mut core,
            crate::app_core::MARKDOWN_STORAGE_SETTING,
            crate::app_core::btree_map([("text", "yes")]),
        );
        save_and_queue(
            &mut core,
            "Note",
            crate::app_core::btree_map([("text", "''bold''")]),
        );
        core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();
        let (_other, mut desktop, dir) = second_desktop(&crypto);
        desktop
            .sync_wiki_for_window(LABEL, &remote, &crypto)
            .unwrap();
        assert!(dir.join("Note.tid").exists());

        save_and_queue(&mut core, "Note", markdown_note("**bold**"));
        core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();
        desktop
            .sync_wiki_for_window(LABEL, &remote, &crypto)
            .unwrap();
        assert_eq!(
            std::fs::read_to_string(dir.join("Note.md")).unwrap(),
            "**bold**"
        );
        assert!(
            !dir.join("Note.tid").exists(),
            "no duplicate after converting to Markdown"
        );

        save_and_queue(
            &mut core,
            "Note",
            crate::app_core::btree_map([("type", "text/vnd.tiddlywiki"), ("text", "''back''")]),
        );
        core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();
        desktop
            .sync_wiki_for_window(LABEL, &remote, &crypto)
            .unwrap();
        assert!(dir.join("Note.tid").exists());
        assert!(
            !dir.join("Note.md").exists(),
            "no duplicate after converting back"
        );
        assert!(!dir.join("Note.md.meta").exists());
        let reopened =
            crate::app_core::WikiStore::new(dir.parent().unwrap().to_path_buf()).unwrap();
        assert_eq!(reopened.get_tiddler("Note").unwrap()["text"], "''back''");
    }

    #[test]
    fn joining_takes_the_remote_wiki_without_uploading_local_defaults() {
        let (_temp, mut core, root, crypto) = setup();
        let remote = MemoryRemote::default();
        let phone = other_device(crypto.wiki_id);
        other_device_saves(
            &phone,
            &remote,
            &crypto,
            "GettingStarted",
            "edited on the phone",
        );

        core.join_wiki_for_window(LABEL, crypto.wiki_id).unwrap();
        let conn = core.connection().unwrap();
        assert_eq!(store::outbox_len(&conn, &root).unwrap(), 0);

        let report = core.sync_wiki_for_window(LABEL, &remote, &crypto).unwrap();
        assert_eq!(report.pushed, 0);
        let store = core.wiki_store_for_invocation(LABEL).unwrap();
        assert_eq!(
            store.get_tiddler("GettingStarted").unwrap()["text"],
            "edited on the phone"
        );
    }
}
