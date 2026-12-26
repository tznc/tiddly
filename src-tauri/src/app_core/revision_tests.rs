//! The revision a window compares to tell which notes changed on disk.

use std::{
    fs,
    path::Path,
    time::{Duration, SystemTime},
};

use tempfile::TempDir;

use super::{btree_map, WikiStore};
use crate::TwFields;

/// A wiki folder holding `files`, plus the marker folder of the app it belongs to.
fn wiki(marker: Option<&str>, files: &[(&str, &str)]) -> (TempDir, WikiStore) {
    let dir = tempfile::tempdir().unwrap();
    if let Some(marker) = marker {
        fs::create_dir_all(dir.path().join(marker)).unwrap();
    }
    for (name, contents) in files {
        write(dir.path(), name, contents);
    }
    let store = WikiStore::new(dir.path().to_path_buf()).unwrap();
    (dir, store)
}

/// Writes a file the way another program does, always with a later modification time.
fn write(root: &Path, name: &str, contents: &str) {
    let path = root.join(name);
    let later = fs::metadata(&path)
        .and_then(|meta| meta.modified())
        .unwrap_or_else(|_| SystemTime::now() - Duration::from_secs(60))
        + Duration::from_secs(5);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(&path, contents).unwrap();
    let file = fs::File::options().write(true).open(&path).unwrap();
    file.set_modified(later).unwrap();
}

/// The revision the next sync reports for `title`.
fn synced(store: &mut WikiStore, title: &str) -> String {
    store.reload_from_disk().unwrap();
    store
        .get_skinny_tiddlers()
        .into_iter()
        .find(|fields| fields["title"] == title)
        .and_then(|fields| fields.get("revision").cloned())
        .unwrap_or_default()
}

const NOTES: [(Option<&str>, &str, &str, &str); 7] = [
    (None, "tiddlers/Note.tid", "title: Note\n\nbody", "Note"),
    (None, "tiddlers/Note.md", "body", "Note"),
    (
        None,
        "tiddlers/Note.org",
        "#+DATE: 2026-03-14\nbody\n",
        "Note",
    ),
    (None, "tiddlers/Note.pdf", "%PDF-1.4", "Note.pdf"),
    (None, "tiddlers/Note.excalidraw", "{}", "Note"),
    (Some(".obsidian"), "Note.md", "body", "Note"),
    (Some("logseq"), "pages/Note.md", "- body", "Note"),
];

#[test]
fn a_file_without_a_revision_keeps_one_until_it_changes() {
    for (marker, file, contents, title) in NOTES {
        let (dir, mut store) = wiki(marker, &[(file, contents)]);
        let first = synced(&mut store, title);
        assert!(!first.is_empty(), "{file}");
        assert_eq!(synced(&mut store, title), first, "{file}");
        assert_eq!(store.window_tiddler(title).unwrap()["revision"], first);

        write(dir.path(), file, contents);
        assert_ne!(synced(&mut store, title), first, "{file}");
    }
}

#[test]
fn a_save_returns_the_revision_the_next_sync_reports() {
    for (marker, file, contents, title) in NOTES {
        let (_dir, mut store) = wiki(marker, &[(file, contents)]);
        let mut fields = store.window_tiddler(title).unwrap();
        for text in ["b25l", "dHdv"] {
            // An Org file that loses its date gets one back, so it is not kept as sent.
            let date = if file.ends_with(".org") {
                "#+DATE: 2026-03-14\n"
            } else {
                ""
            };
            fields.insert("text".into(), format!("{date}{text}"));
            let saved = store.save_tiddler(title, fields.clone()).unwrap();
            assert_eq!(saved.revision, synced(&mut store, title), "{file}");
        }
    }
}

#[test]
fn an_outside_edit_that_keeps_the_revision_line_is_still_reported() {
    let (dir, mut store) = wiki(None, &[]);
    let saved = store
        .save_tiddler("Note", btree_map([("text", "mine")]))
        .unwrap();
    let path = dir.path().join("tiddlers/Note.tid");
    let edited = fs::read_to_string(&path).unwrap().replace("mine", "ours");
    write(dir.path(), "tiddlers/Note.tid", &edited);

    assert_ne!(synced(&mut store, "Note"), saved.revision);
    assert_eq!(store.get_tiddler("Note").unwrap()["revision"], "1");
}

#[test]
fn an_edited_sidecar_changes_the_revision() {
    let files = [
        ("tiddlers/A.pdf", "%PDF-1.4"),
        ("tiddlers/A.pdf.meta", "title: A\n"),
    ];
    let (dir, mut store) = wiki(None, &files);
    let first = synced(&mut store, "A");
    write(dir.path(), files[1].0, "title: A\ntags: read\n");
    assert_ne!(synced(&mut store, "A"), first);
}

/// The window keeps what it sent. When the file reads back differently, it has to load it.
#[test]
fn a_save_the_file_does_not_hold_as_sent_is_loaded_again() {
    let (_dir, mut vault) = wiki(Some(".obsidian"), &[]);
    let untyped = vault
        .save_tiddler("New", btree_map([("text", "hi")]))
        .unwrap();
    assert_ne!(untyped.revision, synced(&mut vault, "New"));

    let (dir, mut store) = wiki(None, &[("tiddlers/Plan.org", "#+TITLE: Plan\nold\n")]);
    let sent = TwFields::from([
        ("type".into(), "text/x-org".into()),
        ("text".into(), "#+TITLE: Plan\nmine\n".into()),
    ]);
    write(dir.path(), "tiddlers/Plan.org", "#+TITLE: Plan\ntheirs\n");
    let conflict = store.save_tiddler("Plan", sent).unwrap();
    assert_ne!(conflict.revision, synced(&mut store, "Plan"));
}

#[test]
fn a_failed_reload_does_not_pass_off_the_old_text_as_new() {
    let (dir, mut store) = wiki(None, &[("tiddlers/A.tid", "title: A\n\nold")]);
    let first = synced(&mut store, "A");
    write(dir.path(), "tiddlers/A.tid", "title: A\n\nnew");
    fs::write(dir.path().join("tiddlers/Broken.tid"), [0xff, 0xfe]).unwrap();
    assert!(store.reload_from_disk().is_err());
    assert_eq!(store.window_tiddler("A").unwrap()["revision"], first);

    fs::remove_file(dir.path().join("tiddlers/Broken.tid")).unwrap();
    assert_ne!(synced(&mut store, "A"), first);
}
