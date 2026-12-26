//! A file that cannot be read does not stop the app.

use std::{
    fs,
    path::PathBuf,
    time::{Duration, SystemTime},
};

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

/// Starts the app on `wiki`, breaks something, and starts it again.
fn restart(temp: &tempfile::TempDir, damage: impl FnOnce()) -> (AppCore, serde_json::Value) {
    let data = temp.path().join("data");
    let mut core = AppCore::new(data.clone(), PlatformMode::Desktop).unwrap();
    core.open_desktop_path(temp.path().join("wiki")).unwrap();
    drop(core);
    damage();
    let core = AppCore::new(data, PlatformMode::Desktop).expect("the app starts");
    let state = serde_json::to_value(core.shared_app_state(true).unwrap()).unwrap();
    (core, state)
}

#[test]
fn the_app_starts_with_an_unreadable_file_and_lists_it() {
    let (temp, dir) = wiki(&[("Good.tid", b"title: Good\n\nfine")]);
    let latin = dir.join("Latin.tid");
    let (core, state) = restart(&temp, || fs::write(&latin, LATIN_1).unwrap());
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

#[test]
fn a_repaired_file_and_the_note_made_beside_it_are_both_kept() {
    // A repair with `chmod` keeps the old time of the file. A new encoding does not.
    for keeps_time in [true, false] {
        let (temp, dir) = wiki(&[("Recipes.md", b"ten years of caf\xe9")]);
        let (md, tid) = (dir.join("Recipes.md"), dir.join("Recipes.tid"));
        let mut store = WikiStore::new(temp.path().join("wiki")).unwrap();
        let typed = [("text".to_string(), "typed in the app".to_string())];
        store.save_tiddler("Recipes", typed.into()).unwrap();

        fs::write(&md, "ten years of café").unwrap();
        // Set, not left to the clock, which ticks too slowly to order the two files.
        let minute = Duration::from_secs(60);
        let time = match keeps_time {
            true => SystemTime::now() - minute,
            false => SystemTime::now() + minute,
        };
        let file = fs::File::options().write(true).open(&md).unwrap();
        file.set_modified(time).unwrap();
        store.reload_from_disk().unwrap();
        // The repaired file moves to `conflicts`, whichever of the two is newer.
        let moved = temp.path().join("wiki/conflicts/Recipes.md");
        assert_eq!(fs::read_to_string(moved).unwrap(), "ten years of café");
        assert!(fs::read_to_string(&tid)
            .unwrap()
            .ends_with("typed in the app"));
        let warnings = store.file_warnings();
        assert!(warnings[0].contains("conflicts"), "{warnings:?}");
    }
}

/// The text saved in the app stays the note, and the repaired file moves to `conflicts`.
#[test]
fn a_repaired_file_gives_way_to_the_text_saved_while_it_was_unreadable() {
    let old = "title: A\n\nOLD";
    // Unreadable before the app starts or after; restarted before the repair or not.
    for (from_start, restarts) in [(false, false), (true, false), (false, true), (true, true)] {
        let case = format!("from_start: {from_start}, restarts: {restarts}");
        let (temp, dir) = wiki(&[("A.tid", old.as_bytes()), ("B.tid", b"title: B\n\nb")]);
        let (file, root) = (dir.join("A.tid"), temp.path().join("wiki"));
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
        let moved = fs::read_to_string(root.join("conflicts/A.tid")).unwrap();
        assert_eq!(moved, old, "{case}");
        let warnings = store.file_warnings().join("\n");
        assert!(warnings.contains("conflicts/A.tid"), "{case}: {warnings}");

        store.reload_from_disk().unwrap();
        assert_eq!(store.get_tiddler("A").unwrap()["text"], "NEW", "{case}");
    }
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
