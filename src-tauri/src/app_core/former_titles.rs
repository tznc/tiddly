//! Tiddlers inside the built-in plugins moved from `$:/plugins/tiddly-<name>/…` to
//! `$:/plugins/tiddly-app-<name>/…`. Wikis, exports and plugins from before hold the former titles.

use super::{AppResult, WikiStore};
use crate::sync::local;
use crate::TwFields;
use rusqlite::Connection;

const FORMER: &str = "$:/plugins/tiddly-";
const CURRENT: &str = "$:/plugins/tiddly-app-";
/// Only these names, because another plugin may be titled `$:/plugins/tiddly-<something>` too.
/// `home` is part of the Dashboards plugin.
#[rustfmt::skip]
const NAMES: [&str; 34] = [
    "ai", "all", "board", "browser", "bullets", "calendar", "canvas", "cite", "cmdk", "collab",
    "dashboard", "docs", "editor", "excalidraw", "graph", "history", "home", "inbox", "journal",
    "layout", "org", "org-macros", "pdf", "reminders", "shell", "srs", "tag-editor", "theme",
    "trash", "tree", "ui", "workflows", "workshop", "zettelkasten",
];

/// `text` with the current titles, or `None` when it has no former one.
fn renamed(text: &str) -> Option<String> {
    let mut parts = text.split(FORMER);
    let mut result = parts.next()?.to_string();
    for part in parts {
        // Two devices that rename the same note before they sync merge to `app-app-`.
        let bare = part.trim_start_matches("app-");
        let name = bare.split('/').next().unwrap_or_default();
        if name.len() < bare.len() && NAMES.contains(&name) {
            result.push_str(CURRENT);
            result.push_str(bare);
        } else {
            result.push_str(FORMER);
            result.push_str(part);
        }
    }
    (result != text).then_some(result)
}

/// Gives the fields of a tiddler, its title included, the current titles. True when one changed.
pub(crate) fn rename_in(fields: &mut TwFields) -> bool {
    let mut changed = false;
    for value in fields.values_mut() {
        if let Some(new) = renamed(value) {
            *value = new;
            changed = true;
        }
    }
    changed
}

impl WikiStore {
    /// Rewrites the former titles in the wiki folder and queues the edits for sync. Run it when a
    /// wiki opens, before a window reads it.
    pub(crate) fn rename_former_titles(&mut self, conn: &Connection) {
        let titles: Vec<String> = self.tiddlers.keys().cloned().collect();
        self.rename_former_titles_in(conn, &titles);
    }

    /// Same for `titles` alone, such as those that a device with an older version sent.
    pub(crate) fn rename_former_titles_in(&mut self, conn: &Connection, titles: &[String]) {
        // A file that cannot be read may hold the tiddler that a title here would move to.
        if !self.unreadable.is_empty() {
            return;
        }
        for title in titles {
            // A wiki that cannot be written still opens.
            if let Err(error) = self.rename_former_title(conn, title) {
                eprintln!("[tiddly] could not rename the former titles in {title:?}: {error}");
            }
        }
    }

    fn rename_former_title(&mut self, conn: &Connection, title: &str) -> AppResult<()> {
        let Some(old) = self.tiddlers.get(title).map(|stored| stored.fields.clone()) else {
            return Ok(());
        };
        let mut fields = old.clone();
        if !rename_in(&mut fields) {
            return Ok(());
        }
        let new_title = renamed(title).unwrap_or_else(|| title.to_string());
        let moves = new_title != title;
        if moves && self.tiddlers.contains_key(&new_title) {
            return Ok(()); // never replace the tiddler the app uses now
        }
        let root = self.wiki_root().display().to_string();
        self.write_remote_fields(&new_title, fields)?;
        let saved = &self.tiddlers[&new_title].fields;
        // Time 0 is right after this device's last change, so a newer edit on another device wins.
        local::record_save(conn, &root, &new_title, (!moves).then_some(&old), saved, 0)?;
        if moves {
            self.delete_tiddler(title)?;
            local::record_delete(conn, &root, title, &old, 0)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_core::{btree_map, sync::WikiLocal};
    use crate::sync::{change::Change, engine::LocalSide, store};
    use tempfile::tempdir;

    fn rename(store: &mut WikiStore) {
        let conn = Connection::open_in_memory().unwrap();
        local::init_schema(&conn).unwrap();
        store.rename_former_titles(&conn);
    }

    #[test]
    fn renames_only_tiddlers_of_built_in_plugins() {
        for (old, new) in [
            ("$:/plugins/tiddly-inbox/ui/InboxView", "$:/plugins/tiddly-app-inbox/ui/InboxView"),
            ("$:/plugins/tiddly-org-macros/a", "$:/plugins/tiddly-app-org-macros/a"),
            ("$:/plugins/tiddly-home/ui/HomeView", "$:/plugins/tiddly-app-home/ui/HomeView"),
            (
                "é [[$:/plugins/tiddly-ui/kit.js]] $:/plugins/tiddly-acme/x {{$:/plugins/tiddly-pdf/y}}",
                "é [[$:/plugins/tiddly-app-ui/kit.js]] $:/plugins/tiddly-acme/x {{$:/plugins/tiddly-app-pdf/y}}",
            ),
        ] {
            assert_eq!(renamed(old).as_deref(), Some(new));
            assert_eq!(renamed(new), None, "a second run changes nothing");
        }
        assert_eq!(
            renamed("$:/plugins/tiddly-app-app-pdf/y").as_deref(),
            Some("$:/plugins/tiddly-app-pdf/y")
        );
        // An off switch keeps the former title, see `disabled_config_titles`.
        for same in [
            "$:/config/Plugins/Disabled/$:/plugins/tiddly-graph",
            "$:/plugins/tiddly-acme/x",
            "",
        ] {
            assert_eq!(renamed(same), None);
        }
    }

    #[test]
    fn every_built_in_plugin_is_known() {
        let registry = include_str!("../../../src/wiki/plugins/registry.ts");
        let slugs: Vec<_> = registry
            .split("slug: \"tiddly-")
            .skip(1)
            .filter_map(|rest| rest.split('"').next())
            .collect();
        assert!(slugs.len() > 20);
        for slug in slugs {
            assert!(NAMES.contains(&slug), "{slug}");
        }
    }

    #[test]
    fn a_wiki_from_before_keeps_its_data_under_the_current_titles() {
        const OLD: &str = "$:/plugins/tiddly-reminders/Store";
        const NEW: &str = "$:/plugins/tiddly-app-reminders/Store";
        const QUOTE: &str = "{{P.pdf/annotation/1||$:/plugins/tiddly-pdf/ui/QuoteTemplate}}";
        let temp = tempdir().unwrap();
        let root = temp.path().join("wiki");
        let mut store = WikiStore::new(root.clone()).unwrap();
        store
            .save_tiddler(OLD, btree_map([("text", "{\"a\":1}")]))
            .unwrap();
        store
            .save_tiddler("Paper", btree_map([("text", QUOTE)]))
            .unwrap();
        let modified = store.get_tiddler("Paper").unwrap()["modified"].clone();

        rename(&mut store);

        let reopened = WikiStore::new(root).unwrap();
        assert_eq!(reopened.get_tiddler(NEW).unwrap()["text"], "{\"a\":1}");
        assert!(reopened.get_tiddler(OLD).is_err());
        let paper = reopened.get_tiddler("Paper").unwrap();
        assert!(paper["text"].contains("$:/plugins/tiddly-app-pdf/ui/QuoteTemplate"));
        assert_eq!(paper["modified"], modified);
    }

    #[test]
    fn a_tiddler_that_has_the_current_title_is_never_replaced() {
        let temp = tempdir().unwrap();
        let mut store = WikiStore::new(temp.path().join("wiki")).unwrap();
        let (old, new) = (
            "$:/plugins/tiddly-reminders/Store",
            "$:/plugins/tiddly-app-reminders/Store",
        );
        store
            .save_tiddler(old, btree_map([("text", "old")]))
            .unwrap();
        store
            .save_tiddler(new, btree_map([("text", "new")]))
            .unwrap();
        rename(&mut store);
        assert_eq!(store.get_tiddler(old).unwrap()["text"], "old");
        assert_eq!(store.get_tiddler(new).unwrap()["text"], "new");
    }

    #[test]
    fn an_imported_file_from_before_gets_the_current_titles() {
        let temp = tempdir().unwrap();
        let mut store = WikiStore::new(temp.path().join("wiki")).unwrap();
        let file = temp.path().join("old.tid");
        std::fs::write(
            &file,
            "title: $:/plugins/tiddly-srs/decks/Spanish\n\n$:/plugins/tiddly-srs/x",
        )
        .unwrap();
        let title = "$:/plugins/tiddly-app-srs/decks/Spanish";
        assert_eq!(store.import_file(&file).unwrap(), [title]);
        assert_eq!(
            store.get_tiddler(title).unwrap()["text"],
            "$:/plugins/tiddly-app-srs/x"
        );
    }

    #[test]
    fn an_approved_plugin_needs_a_new_approval_after_the_rename() {
        let temp = tempdir().unwrap();
        let mut store = WikiStore::new(temp.path().join("wiki")).unwrap();
        let title = "$:/plugins/user/habits";
        let text = r#"{"tiddlers":{"$:/plugins/user/habits/w.js":{"text":"require('$:/plugins/tiddly-ui/kit.js')"}}}"#;
        let pack = [
            ("type", "application/json"),
            ("plugin-type", "plugin"),
            ("text", text),
        ];
        store.save_tiddler(title, btree_map(pack)).unwrap();
        let hash = store.plugin_review(title).unwrap().hash;
        store.approve_plugin(&[7; 32], title, &hash).unwrap();
        rename(&mut store);
        assert_eq!(store.plugin_boot_state(&[[7; 32]]).pending, [title]);
    }

    /// A wiki folder that syncs, and its sync database.
    struct Device {
        store: WikiStore,
        conn: Connection,
        _dir: tempfile::TempDir,
    }

    impl Device {
        fn new() -> Self {
            let dir = tempdir().unwrap();
            let store = WikiStore::new(dir.path().join("wiki")).unwrap();
            let conn = Connection::open_in_memory().unwrap();
            local::init_schema(&conn).unwrap();
            let root = store.wiki_root().display().to_string();
            local::link_wiki(&conn, &root, uuid::Uuid::from_u128(7), &[], 1).unwrap();
            Self {
                store,
                conn,
                _dir: dir,
            }
        }

        fn save(&mut self, title: &str, pairs: [(&str, &str); 2], wall_ms: u64) {
            let old = self.store.get_tiddler(title).ok();
            self.store.save_tiddler(title, btree_map(pairs)).unwrap();
            let root = self.store.wiki_root().display().to_string();
            let new = self.store.get_tiddler(title).unwrap();
            local::record_save(&self.conn, &root, title, old.as_ref(), &new, wall_ms).unwrap();
        }

        fn sent(&self) -> Vec<Change> {
            let root = self.store.wiki_root().display().to_string();
            let sent = store::outbox(&self.conn, &root, 100).unwrap();
            store::ack(&self.conn, &root, i64::MAX).unwrap();
            sent.into_iter().map(|(_, change)| change).collect()
        }

        fn receive(&mut self, changes: Vec<Change>) {
            let wiki_root = self.store.wiki_root().display().to_string();
            let rows: Vec<_> = changes
                .into_iter()
                .zip(1..)
                .map(|(change, id)| (id, uuid::Uuid::nil(), change))
                .collect();
            WikiLocal {
                conn: &self.conn,
                store: &mut self.store,
                wiki_root,
            }
            .apply(&rows)
            .unwrap();
        }

        fn text(&self, title: &str) -> String {
            self.store.get_tiddler(title).unwrap()["text"].clone()
        }
    }

    const NOTE: [(&str, &str); 2] = [
        ("type", "text/vnd.tiddlywiki"),
        ("text", "See {{P||$:/plugins/tiddly-pdf/ui/QuoteTemplate}} and [[$:/plugins/tiddly-home/ui/HomeView]]."),
    ];
    const RENAMED_NOTE: &str = "See {{P||$:/plugins/tiddly-app-pdf/ui/QuoteTemplate}} and [[$:/plugins/tiddly-app-home/ui/HomeView]].";

    #[test]
    fn two_devices_that_rename_the_same_note_before_they_sync_agree() {
        let (mut a, mut b) = (Device::new(), Device::new());
        a.save("Note", NOTE, 10);
        b.receive(a.sent());
        // Each of them opens the wiki with this version for the first time.
        b.store.save_tiddler("Note", btree_map(NOTE)).unwrap();
        a.store.rename_former_titles(&a.conn);
        b.store.rename_former_titles(&b.conn);
        for _ in 0..3 {
            let (from_a, from_b) = (a.sent(), b.sent());
            a.receive(from_b);
            b.receive(from_a);
        }
        assert_eq!(a.text("Note"), RENAMED_NOTE);
        assert_eq!(b.text("Note"), RENAMED_NOTE);
    }

    #[test]
    fn a_note_from_an_older_version_is_renamed_when_it_arrives() {
        let (mut a, mut b) = (Device::new(), Device::new());
        a.save("Note", NOTE, 10);
        b.receive(a.sent());
        assert_eq!(b.text("Note"), RENAMED_NOTE);
        a.receive(b.sent());
        assert_eq!(a.text("Note"), RENAMED_NOTE);
    }

    #[test]
    fn a_device_that_renames_late_does_not_undo_newer_edits() {
        const OLD: &str = "$:/plugins/tiddly-reminders/Store";
        const NEW: &str = "$:/plugins/tiddly-app-reminders/Store";
        let json = |text| [("type", "application/json"), ("text", text)];
        let (mut a, mut b) = (Device::new(), Device::new());
        a.save(OLD, json("{}"), 10);
        let first = a.sent();
        // As the older version stored it.
        b.store.save_tiddler(OLD, btree_map(json("{}"))).unwrap();
        let root = b.store.wiki_root().display().to_string();
        for change in &first {
            local::merge_remote(&b.conn, &root, change, None).unwrap();
        }
        a.store.rename_former_titles(&a.conn);
        a.save(NEW, json(r#"{"a":1}"#), 1_000);
        b.store.rename_former_titles(&b.conn);
        let (from_a, from_b) = (a.sent(), b.sent());
        a.receive(from_b);
        b.receive(from_a);
        for device in [&a, &b] {
            assert_eq!(device.text(NEW), r#"{"a":1}"#);
            assert!(device.store.get_tiddler(OLD).is_err());
        }
    }
}
