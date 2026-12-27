//! What another program rewrote or deleted, such as the chat agent, gets the copies
//! that the app's own saves and deletes leave: a version in history and, for a
//! delete, an item in the Trash.

use std::collections::BTreeMap;
use std::time::{Duration, Instant};

use rusqlite::Connection;
use serde_json::{json, Value};

use super::org::PATH_FIELD;
use super::sync::ExternalEdit;
use super::{tw_timestamp_now, AppResult, WikiStore};
use crate::{history, TwFields};

const TRASH: &str = "$:/TiddlyTrash";

/// One rescan that changes or removes more notes than this is a checkout or a folder
/// sync, not an edit: its copies would flood history and the Trash.
const BULK_LIMIT: usize = 100;

/// How long a deleted note waits for the Trash of the device that deleted it, or for
/// the other half of a rename. The first rescan after this puts it in the Trash.
const HOLD: Duration = Duration::from_secs(10);

/// Deleted notes not yet in the Trash, and from when on they can go there.
pub(super) type Held = BTreeMap<String, (TwFields, Instant)>;

/// Keeps what `edits` replaced or removed. A change to the Trash joins `edits`, to sync.
pub(super) fn keep(conn: &Connection, store: &mut WikiStore, edits: &mut Vec<ExternalEdit>) {
    // A folder that is gone, renamed or unmounted makes every note look deleted. A save
    // can make `tiddlers` again, but not the `tiddlywiki.info` that opening the wiki wrote.
    if !store.tiddlers_dir.is_dir() || !store.wiki_root().join("tiddlywiki.info").is_file() {
        return;
    }
    if edits.iter().filter(|(_, old, _)| old.is_some()).count() > BULK_LIMIT {
        return;
    }
    let wiki_root = store.wiki_root().display().to_string();
    let now = tw_timestamp_now();
    // A new title over the same content is a rename, and no note is lost.
    let created: Vec<TwFields> = edits
        .iter()
        .filter(|(_, old, _)| old.is_none())
        .filter_map(|(_, _, new)| new.as_ref().map(untitled))
        .collect();
    for (title, old, new) in edits.iter() {
        let Some(old) = old else { continue };
        if title.starts_with("$:/") || old.contains_key("draft.of") {
            continue;
        }
        match new {
            Some(new) if content(new) == content(old) => continue,
            Some(_) => {}
            None if created.contains(&untitled(old)) => continue,
            None => {
                let held = (old.clone(), Instant::now() + HOLD);
                store.held.insert(title.clone(), held);
            }
        }
        if is_kept(conn, &wiki_root, title, old, new.is_some()) {
            continue;
        }
        let change_type = history::CHANGE_TYPE_OUTSIDE;
        if let Err(error) =
            history::record_snapshot(conn, &wiki_root, title, old, change_type, &now)
        {
            eprintln!("[tiddly] history: could not keep {title:?}: {error}");
        }
    }
    let (tiddlers, time) = (&store.tiddlers, Instant::now());
    let mut due = Vec::new();
    store.held.retain(|title, (old, from)| {
        // A rename that two rescans saw.
        if created.contains(&untitled(old)) {
            return false;
        }
        let waits = *from > time;
        if !waits && !tiddlers.contains_key(title) {
            due.push((title.clone(), old.clone()));
        }
        waits
    });
    if !due.is_empty() {
        match trash(store, due) {
            Ok(edit) => edits.extend(edit),
            Err(error) => eprintln!("[tiddly] could not move to Trash: {error}"),
        }
    }
}

/// The fields without what a save stamps, and without the place of an Org file.
fn content(fields: &TwFields) -> TwFields {
    let mut fields = fields.clone();
    let stamped = ["bag", "created", "modified", "revision", PATH_FIELD];
    fields.retain(|name, _| !stamped.contains(&name.as_str()));
    fields.entry("text".into()).or_default();
    fields
}

fn untitled(fields: &TwFields) -> TwFields {
    let mut fields = content(fields);
    fields.remove("title");
    fields
}

/// Whether history need not keep `old`. One version from outside stands for all the
/// outside changes until the app saves or deletes the note again, so that they cannot
/// push older versions out of the history.
fn is_kept(conn: &Connection, wiki_root: &str, title: &str, old: &TwFields, rewrite: bool) -> bool {
    let versions = history::list_versions(conn, wiki_root, title).unwrap_or_default();
    let Some(newest) = versions.first() else {
        return false;
    };
    newest.change_type == history::CHANGE_TYPE_OUTSIDE
        || rewrite
            && history::get_version(conn, wiki_root, title, newest.id)
                .is_ok_and(|version| content(&version) == content(old))
}

/// Adds the notes to the trash plugin's store, unless it holds them already. A store
/// that does not read stays as it is, so that nothing in it is lost.
fn trash(store: &mut WikiStore, notes: Vec<(String, TwFields)>) -> AppResult<Option<ExternalEdit>> {
    let before = store.get_tiddler(TRASH).ok();
    let text = before.as_ref().and_then(|fields| fields.get("text"));
    let mut trash: Value = match text.filter(|text| !text.trim().is_empty()) {
        Some(text) => serde_json::from_str(text).map_err(|error| error.to_string())?,
        None => json!({ "version": 1, "items": {} }),
    };
    let version = trash["version"].as_u64();
    let Some(items) = trash["items"]
        .as_object_mut()
        .filter(|_| version == Some(1))
    else {
        return Err("the Trash has an unknown format".into());
    };
    let trashed_at = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let mut added = false;
    for (title, fields) in notes {
        let held = items.values().any(|item| {
            item["fields"]["title"] == title.as_str()
                && item["fields"]["text"].as_str() == fields.get("text").map(String::as_str)
        });
        if held {
            continue;
        }
        // The keys of `upsertItem` in the trash plugin.
        let mut key = title.clone();
        let mut n = 1;
        while items.contains_key(&key) {
            key = match n {
                1 => format!("{title} (from trash)"),
                _ => format!("{title} (from trash) {n}"),
            };
            n += 1;
        }
        items.insert(key, json!({ "fields": fields, "trashedAt": trashed_at }));
        added = true;
    }
    if !added {
        return Ok(None);
    }
    let mut fields = before.clone().unwrap_or_default();
    fields.insert("type".into(), "application/json".into());
    let text = serde_json::to_string_pretty(&trash).map_err(|error| error.to_string())?;
    fields.insert("text".into(), text);
    store.save_tiddler(TRASH, fields)?;
    Ok(Some((TRASH.into(), before, store.get_tiddler(TRASH).ok())))
}

#[cfg(test)]
mod tests {
    use std::path::{Path, PathBuf};

    use crate::app_core::{AppCore, PlatformMode, DEFAULT_DESKTOP_WINDOW_LABEL as LABEL};
    use crate::history;

    struct Wiki {
        _temp: tempfile::TempDir,
        core: AppCore,
        root: PathBuf,
    }

    impl Wiki {
        fn with(notes: &[(&str, &str)]) -> Self {
            let temp = tempfile::tempdir().unwrap();
            let root = temp.path().canonicalize().unwrap().join("wiki");
            std::fs::create_dir_all(root.join("tiddlers")).unwrap();
            for (name, text) in notes {
                write(&root, name, name, text);
            }
            let mut core = AppCore::new(temp.path().join("data"), PlatformMode::Desktop).unwrap();
            core.open_desktop_path(root.clone()).unwrap();
            Self {
                _temp: temp,
                core,
                root,
            }
        }

        fn rescan(&mut self) {
            self.core.reload_and_record_external_edits(LABEL).unwrap();
        }

        fn versions(&self, title: &str) -> Vec<(String, String)> {
            let conn = self.core.connection().unwrap();
            let root = self.root.display().to_string();
            history::list_versions(&conn, &root, title)
                .unwrap()
                .into_iter()
                .map(|version| {
                    let fields = history::get_version(&conn, &root, title, version.id).unwrap();
                    (version.change_type, fields["text"].clone())
                })
                .collect()
        }

        fn restart(&mut self) {
            self.core = AppCore::new(self.core.data_root_path(), PlatformMode::Desktop).unwrap();
        }

        /// A rescan, then one after the wait for deleted notes.
        fn settle(&mut self) {
            self.rescan();
            let store = self.core.wiki_store_for_invocation_mut(LABEL).unwrap();
            for (_, from) in store.held.values_mut() {
                *from = std::time::Instant::now();
            }
            self.rescan();
        }

        /// Title and text of each item in the Trash.
        fn trash(&mut self) -> Vec<(String, String)> {
            let store = self.core.wiki_store_for_invocation(LABEL).unwrap();
            let Ok(fields) = store.get_tiddler("$:/TiddlyTrash") else {
                return Vec::new();
            };
            let trash: serde_json::Value = serde_json::from_str(&fields["text"]).unwrap();
            let items = trash["items"].as_object().unwrap();
            items
                .values()
                .map(|item| {
                    let field = |name: &str| item["fields"][name].as_str().unwrap().to_string();
                    (field("title"), field("text"))
                })
                .collect()
        }
    }

    fn write(root: &Path, file: &str, title: &str, text: &str) {
        let path = root.join("tiddlers").join(format!("{file}.tid"));
        std::fs::write(path, format!("title: {title}\n\n{text}")).unwrap();
    }

    fn remove(root: &Path, file: &str) {
        std::fs::remove_file(root.join("tiddlers").join(format!("{file}.tid"))).unwrap();
    }

    fn pair(a: &str, b: &str) -> (String, String) {
        (a.into(), b.into())
    }

    #[test]
    fn a_renamed_title_and_a_trashed_note_get_no_trash_item() {
        let trashed = r#"{"version":1,"items":{"Gone":{"fields":{"title":"Gone","text":"bye"},"trashedAt":"2026-01-01T00:00:00.000Z"}}}"#;
        let mut wiki = Wiki::with(&[("Old", "same"), ("Gone", "bye")]);
        let fields = crate::app_core::btree_map([("text", trashed)]);
        wiki.core.put_tiddler("$:/TiddlyTrash", fields).unwrap();

        remove(&wiki.root, "Old");
        write(&wiki.root, "New", "New", "same");
        remove(&wiki.root, "Gone");
        wiki.settle();

        assert_eq!(wiki.trash(), [pair("Gone", "bye")]);
        assert!(wiki.versions("Old").is_empty());
    }

    #[test]
    fn an_org_file_moved_or_renamed_outside_is_the_same_note() {
        let mut wiki = Wiki::with(&[]);
        let dir = wiki.root.join("tiddlers");
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        std::fs::write(dir.join("Trip.org"), "* pack\n").unwrap();
        std::fs::write(dir.join("Plan.org"), "#+TITLE: Plan\n").unwrap();
        wiki.settle();

        std::fs::rename(dir.join("Trip.org"), dir.join("Journey.org")).unwrap();
        std::fs::rename(dir.join("Plan.org"), dir.join("sub/Plan.org")).unwrap();
        wiki.settle();

        assert_eq!(wiki.trash(), []);
        assert!(wiki.versions("Trip").is_empty());
        assert!(wiki.versions("Plan").is_empty());
    }

    #[test]
    fn a_checkout_of_many_files_floods_neither_history_nor_trash() {
        let names: Vec<String> = (0..=super::BULK_LIMIT).map(|n| format!("N{n}")).collect();
        let notes: Vec<(&str, &str)> = names.iter().map(|n| (n.as_str(), "text")).collect();
        let mut wiki = Wiki::with(&notes);
        for name in &names {
            remove(&wiki.root, name);
        }
        wiki.settle();

        assert!(wiki.trash().is_empty());
        assert!(wiki.versions("N0").is_empty());
    }

    #[test]
    fn an_unreadable_trash_is_left_as_it_is() {
        let mut wiki = Wiki::with(&[("List", "my list")]);
        let fields = crate::app_core::btree_map([("text", "{ broken")]);
        wiki.core.put_tiddler("$:/TiddlyTrash", fields).unwrap();
        remove(&wiki.root, "List");
        wiki.settle();

        let store = wiki.core.wiki_store_for_invocation(LABEL).unwrap();
        let kept = store.get_tiddler("$:/TiddlyTrash").unwrap();
        assert_eq!(kept["text"], "{ broken");
    }

    #[test]
    fn a_missing_wiki_folder_records_and_writes_nothing() {
        // The last case also saves before the rescan. The save is refused, so no folder comes back.
        for (gone, save) in [("", false), ("tiddlers", false), ("", true)] {
            let mut wiki = Wiki::with(&[("Plan", "my plan")]);
            let folder = wiki.root.join(gone);
            std::fs::rename(&folder, wiki._temp.path().join("moved")).unwrap();
            if save {
                let fields = crate::app_core::btree_map([("list", "Plan")]);
                assert!(wiki.core.put_tiddler("$:/StoryList", fields).is_err());
            }
            assert!(wiki.core.reload_and_record_external_edits(LABEL).is_err());

            assert!(!folder.exists());
            assert!(wiki.versions("Plan").is_empty());
            assert!(wiki.trash().is_empty());
        }
    }

    #[test]
    fn a_note_moved_to_a_sub_wiki_is_not_a_delete() {
        let mut wiki = Wiki::with(&[("Plan", "my plan"), ("List", "my list")]);
        let sub = wiki.core.subwiki_add(wiki.root.join("sub"), "Sub").unwrap();
        remove(&wiki.root, "List");
        wiki.core
            .subwiki_move_tiddler_for_window(LABEL, None, Some(sub.id), "Plan", None)
            .unwrap();
        wiki.settle();

        assert!(wiki.versions("Plan").is_empty());
        assert_eq!(wiki.trash(), [pair("List", "my list")]);
    }

    #[test]
    fn a_series_of_outside_changes_keeps_the_text_from_before_it() {
        for series in ["restart", "recreate", "truncate"] {
            let mut wiki = Wiki::with(&[("Plan", "my plan")]);
            for typed in [false, true] {
                if typed {
                    let fields = crate::app_core::btree_map([("text", "typed")]);
                    wiki.core.put_tiddler("Plan", fields).unwrap();
                    let store = wiki.core.wiki_store_for_invocation(LABEL).unwrap();
                    let saved = store.get_tiddler("Plan").unwrap();
                    let conn = wiki.core.connection().unwrap();
                    let root = wiki.root.display().to_string();
                    history::record_snapshot(&conn, &root, "Plan", &saved, "save", "1").unwrap();
                }
                for n in 0..12 {
                    if series == "recreate" {
                        remove(&wiki.root, "Plan");
                        wiki.rescan();
                    } else if series == "truncate" {
                        std::fs::write(wiki.root.join("tiddlers/Plan.tid"), "").unwrap();
                        wiki.rescan();
                    }
                    write(&wiki.root, "Plan", "Plan", &format!("draft {n}"));
                    wiki.rescan();
                    if series == "restart" {
                        wiki.restart();
                    }
                }
                let versions = wiki.versions("Plan");
                assert!(versions.contains(&pair("outside", "my plan")), "{series}");
                let lost = typed && !versions.contains(&pair("save", "typed"));
                assert!(!lost, "{series}");
                assert!(versions.len() <= if typed { 3 } else { 1 }, "{series}");
                let twice = versions.contains(&pair("outside", "typed"));
                assert!(!twice || series != "restart", "{series}: kept again");
            }
            remove(&wiki.root, "Plan");
            wiki.settle();
            assert_eq!(wiki.trash(), [pair("Plan", "draft 11")], "{series}");
        }
    }

    #[test]
    fn a_deleted_note_waits_for_a_later_rescan() {
        let mut wiki = Wiki::with(&[("Old", "same"), ("Gone", "bye"), ("Back", "here")]);
        for name in ["Old", "Gone", "Back"] {
            remove(&wiki.root, name);
        }
        wiki.rescan();
        assert!(wiki.trash().is_empty());
        assert_eq!(wiki.versions("Gone"), [pair("outside", "bye")]);

        // The second half of a rename, and a file that comes back.
        write(&wiki.root, "New", "New", "same");
        write(&wiki.root, "Back", "Back", "here");
        wiki.settle();
        assert_eq!(wiki.trash(), [pair("Gone", "bye")]);
    }
}
