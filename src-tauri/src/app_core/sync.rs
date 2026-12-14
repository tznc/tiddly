//! Writes changes pulled from the sync server into the wiki folder.

use rusqlite::Connection;

use super::{AppResult, StoredTiddler, WikiStore};
use crate::sync::change::Change;
use crate::sync::local::{self, Merge};
use crate::TwFields;

impl WikiStore {
    /// Merges a pulled change and writes the result to disk. Unlike
    /// `save_tiddler`, keeps the remote `modified` stamp, and the caller must
    /// not record the write for upload. `revision` still increases, so the
    /// iframe syncer picks the tiddler up on its next poll.
    #[allow(dead_code)] // Called by the sync loop (next PR in the stack).
    pub(crate) fn apply_remote_change(
        &mut self,
        conn: &Connection,
        change: &Change,
    ) -> AppResult<Merge> {
        let wiki_root = self.wiki_root().display().to_string();
        let current = self.tiddlers.get(&change.title).map(|t| t.fields.clone());
        let merge = local::merge_remote(conn, &wiki_root, change, current.as_ref())?;
        match &merge {
            Merge::Unchanged => {}
            Merge::Delete => self.delete_tiddler(&change.title)?,
            Merge::Write(fields) => self.write_remote_fields(&change.title, fields.clone())?,
        }
        Ok(merge)
    }

    fn write_remote_fields(&mut self, title: &str, mut fields: TwFields) -> AppResult<()> {
        let existing = self.tiddlers.get(title);
        let revision = existing
            .and_then(|stored| stored.fields.get("revision"))
            .and_then(|revision| revision.parse::<u64>().ok())
            .unwrap_or(0)
            + 1;
        let path = existing
            .map(|stored| stored.path.clone())
            .unwrap_or_else(|| self.allocate_path_for_new_tiddler(title));
        fields.insert("revision".into(), revision.to_string());
        self.write_tiddler_file(title, &path, &fields)?;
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
        Op::Put { fields }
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
}
