//! A file that cannot be read does not stop the app.

use std::{fs, path::PathBuf};

use super::{AppCore, PlatformMode, WikiStore};

const LATIN_1: &[u8] = b"title: Caf\xe9\n\nLatin-1 caf\xe9\n";

fn wiki(files: &[(&str, &[u8])]) -> (tempfile::TempDir, PathBuf) {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path().join("wiki/tiddlers");
    fs::create_dir_all(&dir).unwrap();
    for (name, bytes) in files {
        fs::write(dir.join(name), bytes).unwrap();
    }
    (temp, dir)
}

#[test]
fn the_app_starts_with_an_unreadable_file_and_lists_it() {
    let (temp, dir) = wiki(&[("Good.tid", b"title: Good\n\nfine")]);
    let latin = dir.join("Latin.tid");
    let start = || AppCore::new(temp.path().join("data"), PlatformMode::Desktop);
    let mut core = start().unwrap();
    core.open_desktop_path(temp.path().join("wiki")).unwrap();
    drop(core);
    fs::write(&latin, LATIN_1).unwrap();
    let core = start().expect("the app starts");
    let state = serde_json::to_value(core.shared_app_state(true).unwrap()).unwrap();
    assert_eq!(state["onboarding"], false);
    assert_eq!(core.get_tiddler("Good").unwrap()["text"], "fine");
    let store = core.wiki_store_for_invocation("main").unwrap();
    let warnings = store.file_warnings();
    assert!(warnings[0].contains("Latin.tid"), "{warnings:?}");
    assert_eq!(fs::read(latin).unwrap(), LATIN_1);
}

#[test]
fn a_note_whose_file_stops_being_readable_is_not_deleted_or_overwritten() {
    let (temp, dir) = wiki(&[("A.tid", b"title: A\n\nfirst")]);
    let file = dir.join("A.tid");
    let mut store = WikiStore::new(temp.path().join("wiki")).unwrap();
    fs::write(&file, LATIN_1).unwrap();
    assert!(store.reload_with_external_edits().unwrap().is_empty());
    let mut fields = store.get_tiddler("A").expect("still there");
    assert_eq!(fields["text"], "first");

    fields.insert("text".into(), "saved in app".into());
    store.save_tiddler("A", fields).unwrap();
    assert_eq!(fs::read(&file).unwrap(), LATIN_1);
    assert!(fs::read_to_string(dir.join("A_1.tid"))
        .unwrap()
        .ends_with("saved in app"));

    fs::remove_file(dir.join("A_1.tid")).unwrap();
    fs::write(&file, "title: A\n\nfixed").unwrap();
    assert_eq!(store.reload_with_external_edits().unwrap().len(), 1);
    assert!(store.file_warnings().is_empty());

    fs::write(&file, LATIN_1).unwrap();
    store.reload_from_disk().unwrap();
    store.delete_tiddler("A").unwrap();
    assert_eq!(fs::read(&file).unwrap(), LATIN_1);
}

/// The text saved in the app stays the note, however and whenever the file is repaired.
#[test]
fn a_repaired_file_gives_way_to_the_text_saved_while_it_was_unreadable() {
    let old = "title: A\n\nOLD";
    let (tid, md) = ("A.tid", "A.md");
    for (name, from_start, restarts) in [
        (tid, false, false),
        (tid, true, false),
        (tid, false, true),
        (md, true, true),
    ] {
        let case = format!("{name}, from_start: {from_start}, restarts: {restarts}");
        let (temp, dir) = wiki(&[(name, old.as_bytes()), ("B.tid", b"title: B\n\nb")]);
        let (file, root) = (dir.join(name), temp.path().join("wiki"));
        let open = || WikiStore::new(root.clone()).unwrap();
        if from_start {
            fs::write(&file, LATIN_1).unwrap();
        }
        let mut store = open();
        if !from_start {
            fs::write(&file, LATIN_1).unwrap();
            store.reload_from_disk().unwrap();
        }
        let typed = [("text".to_string(), "NEW".to_string())];
        store.save_tiddler("A", typed.into()).unwrap();

        fs::write(&file, old).unwrap();
        if restarts {
            store = open();
        } else {
            let edits = store.reload_with_external_edits().unwrap();
            assert!(edits.is_empty(), "{case}");
        }
        assert_eq!(store.get_tiddler("A").unwrap()["text"], "NEW", "{case}");
        let moved = fs::read_to_string(root.join("conflicts").join(name)).unwrap();
        assert_eq!(moved, old, "{case}");
        let warnings = store.file_warnings().join("\n");
        assert!(warnings.contains("conflicts/A."), "{case}: {warnings}");
    }
}

#[test]
fn the_pair_waits_for_the_saved_file_and_ends_with_its_delete() {
    let (temp, dir) = wiki(&[("A.tid", LATIN_1)]);
    let (old, new, away) = (dir.join("A.tid"), dir.join("A_1.tid"), dir.join("away"));
    let root = temp.path().join("wiki");
    let mut store = WikiStore::new(root.clone()).unwrap();
    let typed = [("text".to_string(), "NEW".to_string())];
    store.save_tiddler("A", typed.into()).unwrap();
    fs::rename(&new, &away).unwrap();
    fs::write(&old, "title: A\n\nOLD").unwrap();
    store.reload_from_disk().unwrap();
    fs::write(&new, LATIN_1).unwrap();
    store.reload_from_disk().unwrap();
    fs::rename(&away, &new).unwrap();
    store.reload_from_disk().unwrap();
    assert_eq!(store.get_tiddler("A").unwrap()["text"], "NEW");
    assert!(!old.exists());

    fs::write(&old, LATIN_1).unwrap();
    store.reload_from_disk().unwrap();
    let typed = [("text".to_string(), "B".to_string())];
    store.save_tiddler("B", typed.into()).unwrap();
    assert!(root.join("conflicts/.saved-beside").exists());
    store.delete_tiddler("B").unwrap();
    store.delete_tiddler("A").unwrap();
    assert!(!root.join("conflicts/.saved-beside").exists());
}

#[test]
fn no_default_is_written_while_a_file_that_may_hold_it_is_unreadable() {
    let (temp, dir) = wiki(&[("$__StoryList.tid", LATIN_1)]);
    WikiStore::new(temp.path().join("wiki")).unwrap();
    assert_eq!(fs::read_dir(dir).unwrap().count(), 1);
}

#[test]
fn a_pdf_with_an_unreadable_meta_file_is_listed_not_renamed() {
    let (temp, _) = wiki(&[("P.pdf", b"%PDF"), ("P.pdf.meta", LATIN_1)]);
    let store = WikiStore::new(temp.path().join("wiki")).unwrap();
    assert!(store.get_tiddler("P.pdf").is_err());
    assert!(store.file_warnings()[0].contains("P.pdf"));
}
