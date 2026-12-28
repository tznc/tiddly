//! A file that cannot be read does not stop the app, and its bytes are never lost.

use std::{fs, path::Path};

use super::{AppCore, PlatformMode, WikiStore};

const GRAPH: &str = "logseq/config.edn";
const LATIN_1: &[u8] = b"title: Caf\xe9\n\nLatin-1 caf\xe9\n";

fn wiki(files: &[(&str, &[u8])]) -> tempfile::TempDir {
    let temp = tempfile::tempdir().unwrap();
    for (name, bytes) in files {
        let path = temp.path().join("wiki").join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, bytes).unwrap();
    }
    temp
}

fn open(temp: &tempfile::TempDir) -> WikiStore {
    WikiStore::new(temp.path().join("wiki")).unwrap()
}

fn save(store: &mut WikiStore, title: &str) -> Result<(), String> {
    let typed = [("text".to_string(), "NEW".to_string())];
    store.save_tiddler(title, typed.into()).map(|_| ())
}

fn text(path: impl AsRef<Path>) -> String {
    fs::read_to_string(path).unwrap()
}

#[test]
fn the_app_starts_with_unreadable_files_and_writes_nothing_over_them() {
    let temp = wiki(&[
        ("tiddlers/Good.tid", b"title: Good\n\nfine"),
        ("tiddlers/P.pdf", b"%PDF"),
        ("tiddlers/P.pdf.meta", LATIN_1),
    ]);
    let latin = temp.path().join("wiki/tiddlers/$__StoryList.tid");
    let start = || AppCore::new(temp.path().join("data"), PlatformMode::Desktop);
    let mut core = start().unwrap();
    core.open_desktop_path(temp.path().join("wiki")).unwrap();
    drop(core);
    fs::write(&latin, LATIN_1).unwrap();
    let core = start().expect("the app starts");
    assert_eq!(core.get_tiddler("Good").unwrap()["text"], "fine");
    let store = core.wiki_store_for_invocation("main").unwrap();
    let warnings = store.file_warnings().join("\n");
    assert!(warnings.contains("StoryList") && warnings.contains("P.pdf"));
    assert!(core.get_tiddler("P.pdf").is_err());
    assert_eq!(fs::read(latin).unwrap(), LATIN_1);
}

#[test]
fn an_unreadable_note_is_not_deleted_and_is_not_saved_over_without_a_copy() {
    let temp = wiki(&[("tiddlers/A.tid", b"title: A\n\nfirst")]);
    let file = temp.path().join("wiki/tiddlers/A.tid");
    let mut store = open(&temp);
    fs::remove_file(&file).unwrap();
    fs::create_dir(&file).unwrap(); // no user, root included, can read a folder as a file
    assert!(save(&mut store, "A").unwrap_err().contains("A.tid"));
    assert!(store.delete_tiddler("A").unwrap_err().contains("A.tid"));
    assert_eq!(store.get_tiddler("A").unwrap()["text"], "first");
    fs::remove_dir(&file).unwrap();
    fs::write(&file, LATIN_1).unwrap();
    store.delete_tiddler("A").unwrap();
    let copy = temp.path().join("wiki/conflicts/A.tid.1.unreadable");
    assert_eq!(fs::read(copy).unwrap(), LATIN_1);
    assert!(!file.exists());
}

#[test]
fn a_save_over_an_unreadable_file_copies_it_and_writes_in_place() {
    for (marker, name, title, from_start) in [
        ("tiddlers/.keep", "tiddlers/A.tid", "A", true),
        (".obsidian/app.json", "A.md", "A", true),
        (".obsidian/app.json", "sub/A.md", "A", false),
        (GRAPH, "pages/A.md", "A", true),
        (GRAPH, "journals/2026_01_02.md", "Jan 2nd, 2026", true),
    ] {
        let start: &[u8] = if from_start { LATIN_1 } else { b"old" };
        let temp = wiki(&[(marker, b""), (name, start)]);
        let (file, mut store) = (temp.path().join("wiki").join(name), open(&temp));
        fs::write(&file, LATIN_1).unwrap();
        save(&mut store, title).expect(name);
        assert!(text(&file).ends_with("NEW"), "{name}");
        let file_name = file.file_name().unwrap().to_str().unwrap();
        let copy = format!("wiki/conflicts/{file_name}.1.unreadable");
        assert_eq!(fs::read(temp.path().join(copy)).expect(name), LATIN_1);
        store.reload_from_disk().unwrap();
        assert_eq!(store.get_tiddler(title).expect(name)["text"], "NEW");
        let warnings = store.file_warnings().join("\n");
        assert!(warnings.contains(".unreadable") && !warnings.contains("Cannot read"));
    }
}

#[test]
fn a_note_keeps_its_title_and_its_save_spares_the_file_that_could_take_it() {
    for (marker, name, other, other_title) in [
        (
            "tiddlers/.keep",
            "tiddlers/A.tid",
            "tiddlers/A (copy).tid",
            None,
        ),
        (".obsidian/app.json", "A.md", "sub/A.md", Some("sub/A")),
    ] {
        let temp = wiki(&[
            (marker, b""),
            (other, b"title: A\n\nother"),
            (name, b"title: A\n\ncurrent"),
        ]);
        let (root, mut store) = (temp.path().join("wiki"), open(&temp));
        let current = store.get_tiddler("A").unwrap()["text"].clone();
        fs::write(root.join(name), LATIN_1).unwrap();
        fs::create_dir(root.join("new")).unwrap();
        fs::write(root.join("new/A.md"), "new").unwrap();
        for _ in 0..2 {
            assert!(store.reload_with_external_edits().unwrap().is_empty());
            assert_eq!(store.get_tiddler("A").unwrap()["text"], current);
        }
        assert!(other_title.is_none_or(|title| store.get_tiddler(title).is_ok()));
        let left = other_title.map_or("A (copy).tid", |_| "new/A.md");
        assert!(store.file_warnings().join("\n").contains(left), "{name}");
        save(&mut store, "A").unwrap();
        assert!(text(root.join(other)).ends_with("other"), "{name}");
    }
}

#[test]
fn moving_a_note_onto_an_unreadable_subwiki_file_keeps_its_bytes() {
    let temp = wiki(&[("tiddlers/A.tid", b"title: A\n\nmoved")]);
    let main = temp.path().join("wiki");
    let mut core = AppCore::new(temp.path().join("data"), PlatformMode::Desktop).unwrap();
    core.open_desktop_path(main.clone()).unwrap();
    let sub = core.subwiki_add_for_window("main", main.join("sub"), "sub");
    fs::write(main.join("sub/tiddlers/A.tid"), LATIN_1).unwrap();
    core.subwiki_move_tiddler_for_window("main", None, Some(sub.unwrap().id), "A", None)
        .unwrap();
    assert!(text(main.join("sub/tiddlers/A.tid")).ends_with("moved"));
    let copy = main.join("sub/conflicts/A.tid.1.unreadable");
    assert_eq!(fs::read(copy).unwrap(), LATIN_1);
}

#[test]
fn no_wiki_pack_runs_while_an_unreadable_file_may_be_its_switch() {
    let pack = b"title: $:/plugins/u/p\ntype: application/json\nplugin-type: plugin\n\n{}";
    let temp = wiki(&[("tiddlers/P.tid", pack), ("tiddlers/off.tid", LATIN_1)]);
    let (mut store, key, title) = (open(&temp), [7; 32], "$:/plugins/u/p");
    let hash = store.plugin_review(title).unwrap().hash;
    store.approve_plugin(&key, title, &hash).unwrap();
    let state = store.plugin_boot_state(&[key]);
    assert!(state.approved.is_empty() && state.pending.is_empty());
    assert_eq!(state.disabled, [title]);
}

/// Sync and the copies of outside changes (history, Trash) must see no edit.
#[test]
fn an_unreadable_file_is_no_outside_edit_and_no_delete() {
    let temp = wiki(&[
        ("tiddlers/A.tid", b"title: A\n\nfirst"),
        ("tiddlers/B.tid", LATIN_1),
    ]);
    let tiddlers = temp.path().join("wiki/tiddlers");
    let mut core = AppCore::new(temp.path().join("data"), PlatformMode::Desktop).unwrap();
    core.open_desktop_path(temp.path().join("wiki")).unwrap();
    core.link_wiki_for_window("main", uuid::Uuid::from_u128(5))
        .unwrap();
    // How many changes the rescan queued for sync, with its history and Trash steps.
    let edits = |core: &mut AppCore| core.reload_and_record_external_edits("main").unwrap();
    // Unreadable where it is, then renamed into an unreadable `A.md`.
    fs::write(tiddlers.join("A.tid"), LATIN_1).unwrap();
    assert_eq!(edits(&mut core), 0);
    fs::rename(tiddlers.join("A.tid"), tiddlers.join("A.md")).unwrap();
    assert_eq!(edits(&mut core), 0);
    // A first read is no edit either.
    fs::write(tiddlers.join("B.tid"), "title: B\n\nb").unwrap();
    fs::write(tiddlers.join("A.md"), "back").unwrap();
    assert_eq!(edits(&mut core), 0);
    let conn = core.connection().unwrap();
    let store = core.wiki_store_for_invocation("main").unwrap();
    let root = store.wiki_root().display().to_string();
    assert!(store.held.is_empty());
    assert!(crate::history::list_versions(&conn, &root, "A")
        .unwrap()
        .is_empty());
}
