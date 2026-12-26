//! The wiki side of a round: the notes of an open wiki, written like the user's own edits.

use std::sync::atomic::{AtomicBool, Ordering};

use rusqlite::Connection;

use super::round::is_same_text;
use super::sides::{LocalSide, Note, Notes, Step};
use super::store;
use crate::app_core::{tw_timestamp_now, AppCore, AppResult, WikiStore};
use crate::ics::CALENDAR_EVENT_TAG;
use crate::{graph, history, rag, record_sync_delete, record_sync_save, CoreLock, TwFields};

pub(crate) struct WikiSide<'a> {
    pub core: &'a CoreLock,
    pub wiki_root: &'a str,
    pub calendar_id: i64,
    /// Whether a step wrote a note, so that open windows must reload.
    pub changed: AtomicBool,
}

impl LocalSide for WikiSide<'_> {
    fn step(&self, work: &mut Step<'_>) -> AppResult<()> {
        let mut core = self.core.lock().map_err(|error| error.to_string())?;
        let core: &mut AppCore = &mut core;
        let connection = core.connection()?;
        let linked = store::calendars(&connection, self.wiki_root)?;
        if !linked.iter().any(|link| link.id == self.calendar_id) {
            return Err("This calendar is not linked any more.".into());
        }
        let mut notes = WikiNotes {
            store: core.wiki_store_at_mut(self.wiki_root)?,
            connection: &connection,
            wiki_root: self.wiki_root,
            changed: false,
        };
        let result = work(&mut notes, &connection);
        self.changed.fetch_or(notes.changed, Ordering::Relaxed);
        result
    }
}

struct WikiNotes<'a> {
    store: &'a mut WikiStore,
    connection: &'a Connection,
    wiki_root: &'a str,
    changed: bool,
}

impl Notes for WikiNotes<'_> {
    fn events(&self) -> Vec<Note> {
        let notes = self.store.notes_tagged(CALENDAR_EVENT_TAG).into_iter();
        notes
            .map(|(title, fields)| Note { title, fields })
            .collect()
    }

    fn exists(&self, title: &str) -> bool {
        self.store.get_tiddler(title).is_ok()
    }

    fn save(&mut self, title: &str, fields: TwFields) -> AppResult<()> {
        let before = self.store.get_tiddler(title).ok();
        self.store.save_tiddler(title, fields)?;
        self.changed = true;
        let saved = self.store.get_tiddler(title)?;
        let (root, now) = (self.wiki_root, tw_timestamp_now());
        let _ = rag::incremental_upsert(self.store.wiki_root(), title, &saved, &now);
        let _ = graph::incremental_upsert(self.connection, root, title, &saved, &now);
        // A new stamp alone is no version that anyone wrote.
        if !before
            .as_ref()
            .is_some_and(|before| is_same_text(before, &saved))
        {
            let kind = history::CHANGE_TYPE_SAVE;
            let _ = history::record_snapshot(self.connection, root, title, &saved, kind, &now);
        }
        record_sync_save(self.connection, root, title, before.as_ref(), &saved);
        Ok(())
    }

    fn delete(&mut self, title: &str) -> AppResult<()> {
        let before = self.store.get_tiddler(title)?;
        self.store.delete_tiddler(title)?;
        self.changed = true;
        let (root, now) = (self.wiki_root, tw_timestamp_now());
        let _ = rag::incremental_delete(self.store.wiki_root(), title, &now);
        let _ = graph::incremental_delete(self.connection, root, title, &now);
        let kind = history::CHANGE_TYPE_DELETE;
        let _ = history::record_snapshot(self.connection, root, title, &before, kind, &now);
        record_sync_delete(self.connection, root, title, &before);
        Ok(())
    }
}
