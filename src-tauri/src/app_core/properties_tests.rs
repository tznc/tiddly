//! A save keeps the text of a note's front matter (Obsidian) or page properties
//! (Logseq), and rewrites only the properties that changed.

use std::{fs, path::PathBuf};

use super::{TwFields, WikiStore};

const RICH: &str = "---\n# reading list\ntitle: Dune (1965)\nzeta: 1\nrating: 4.50\ndone: false\nempty:\naliases:\n- Arrakis\nauthors: [Frank Herbert]\nmeta:\n  isbn: \"0441\"\n\ntags: [book, sci fi]\ncreated: 2020-01-02\ntype: novel\n---\nBody.";
const PAGE: &str =
    "zeta:: 1\ntitle:: Dune (1965)\nempty::\ntags:: book, sci fi\nalias:: Arrakis\n- Body.";

/// A wiki with one note, its file and the fields the app loads from it.
fn open(marker: &str, file: &str, contents: &str) -> (tempfile::TempDir, WikiStore, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir_all(dir.path().join(marker)).unwrap();
    let path = dir.path().join(file);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(&path, contents).unwrap();
    let store = WikiStore::new(dir.path().to_path_buf()).unwrap();
    (dir, store, path)
}

/// Saves `Note` after `edit` changes its fields, and returns the file.
fn save(marker: &str, file: &str, contents: &str, edit: impl Fn(&mut TwFields)) -> String {
    let (_dir, mut store, path) = open(marker, file, contents);
    let mut fields = store.get_tiddler("Note").unwrap();
    edit(&mut fields);
    store.save_tiddler("Note", fields).unwrap();
    fs::read_to_string(path).unwrap()
}

fn vault(contents: &str, edit: impl Fn(&mut TwFields)) -> String {
    save(".obsidian", "Note.md", contents, edit)
}

fn graph(contents: &str, edit: impl Fn(&mut TwFields)) -> String {
    save("logseq", "pages/Note.md", contents, edit)
}

fn set(key: &'static str, value: &'static str) -> impl Fn(&mut TwFields) {
    move |fields| {
        fields.insert(key.to_string(), value.to_string());
    }
}

#[test]
fn a_save_without_property_changes_keeps_the_file_as_it_was() {
    for contents in [
        RICH.to_string(),
        RICH.replace('\n', "\r\n"),
        "---\n{a: 1, b: [x]}\n---\nBody.".to_string(),
        "---\na: [unclosed\n# note\n---\nBody.".to_string(),
        "---\na: 1\na: 2\n---\nBody.".to_string(),
        "---\njust prose\n---\nBody.".to_string(),
    ] {
        assert_eq!(vault(&contents, |_| {}), contents);
    }
    for contents in [PAGE, "b:: 2\na:: 1\n\n- Body."] {
        assert_eq!(graph(contents, |_| {}), contents);
    }
}

#[test]
fn only_the_changed_property_is_rewritten() {
    for (key, value, old, new) in [
        ("zeta", "2", "zeta: 1", "zeta: 2"),
        ("done", "true", "done: false", "done: true"),
        ("empty", "x", "empty:", "empty: x"),
        (
            "aliases",
            "- Arrakis\n- Rakis",
            "- Arrakis",
            "- Arrakis\n- Rakis",
        ),
        ("tags", "book", "tags: [book, sci fi]", "tags:\n- book"),
    ] {
        assert_eq!(vault(RICH, set(key, value)), RICH.replace(old, new));
    }
    assert_eq!(
        vault(RICH, set("status", "read")),
        RICH.replace("type: novel\n", "type: novel\nstatus: read\n")
    );
    assert_eq!(
        vault(RICH, |fields| {
            fields.remove("zeta");
        }),
        RICH.replace("zeta: 1\n", "")
    );
    assert_eq!(
        graph(PAGE, set("zeta", "2")),
        PAGE.replace("zeta:: 1", "zeta:: 2")
    );
    assert_eq!(
        graph(PAGE, set("status", "read")),
        PAGE.replace("Arrakis\n", "Arrakis\nstatus:: read\n")
    );
}

#[test]
fn what_cannot_be_edited_in_place_is_kept_beside_the_change() {
    // A comment on a changed property, and a mapping on one line.
    assert_eq!(
        vault("---\na: 1 # why\n---\nBody.", set("a", "2")),
        "---\n# a: 1 # why\na: 2\n---\nBody."
    );
    assert_eq!(
        vault("---\n{a: 1, b: x}\n---\nBody.", set("a", "2")),
        "---\n# {a: 1, b: x}\na: 2\nb: x\n---\nBody."
    );
    // Front matter that does not parse moves into the note, unchanged.
    assert_eq!(
        vault("---\na: [unclosed\n---\nBody.", set("tags", "new")),
        "---\ntags:\n- new\n---\n---\na: [unclosed\n---\nBody."
    );
}

#[test]
fn an_unsupported_tags_value_and_a_removed_block_leave_no_loss() {
    assert_eq!(
        vault("---\ntags: true\n---\nBody.", set("tags", "new")),
        "---\n# tags: true\ntags:\n- new\n---\nBody."
    );
    assert_eq!(
        vault("---\ntags: 2024\n---\nBody.", set("tags", "2024 new")),
        "---\ntags:\n- '2024'\n- new\n---\nBody."
    );
    assert_eq!(
        vault("---\na: 1\n---\nBody.", |fields| {
            fields.remove("a");
        }),
        "Body."
    );
}
