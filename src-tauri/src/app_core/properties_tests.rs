//! A save rewrites only the changed front matter (Obsidian) or page properties (Logseq).

use std::{fs, path::PathBuf};

use chrono::{Local, NaiveDate, TimeZone};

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

/// Saves `Note` after `edit`, saves it again before a reload, and returns the file.
fn save(marker: &str, file: &str, contents: &str, edit: impl Fn(&mut TwFields)) -> String {
    let (_dir, mut store, path) = open(marker, file, contents);
    let mut fields = store.get_tiddler("Note").unwrap();
    edit(&mut fields);
    store.save_tiddler("Note", fields).unwrap();
    let fields = store.get_tiddler("Note").unwrap();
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
    move |fields| drop(fields.insert(key.to_string(), value.to_string()))
}

fn remove(key: &'static str) -> impl Fn(&mut TwFields) {
    move |fields| drop(fields.remove(key))
}

#[test]
fn a_save_without_property_changes_keeps_the_file_as_it_was() {
    let windows = RICH.replace('\n', "\r\n") + "\r\nmore\r\n";
    for contents in [RICH, &windows, "---\n{a: 1, b: [x]}\n---\nBody."] {
        assert_eq!(vault(contents, |_| {}), contents);
    }
    for contents in [PAGE, "b:: 2\na:: 1\n  \n- Body.", "a:: 1\r\n\r\n- one\r\n"] {
        assert_eq!(graph(contents, |_| {}), contents);
    }
}

#[test]
fn only_the_changed_property_is_rewritten() {
    for (key, value, old, new) in [
        ("zeta", "2", "zeta: 1", "zeta: 2"),
        ("done", "true", "done: false", "done: true"),
        ("empty", "x", "empty:", "empty: x"),
        ("aliases", "- R", "- Arrakis", "- R"),
        ("tags", "book", "tags: [book, sci fi]", "tags:\n- book"),
        ("s", "n", "novel\n", "novel\ns: n\n"),
    ] {
        assert_eq!(vault(RICH, set(key, value)), RICH.replace(old, new));
    }
    assert_eq!(vault(RICH, remove("zeta")), RICH.replace("zeta: 1\n", ""));
    let changed = PAGE.replace("zeta:: 1", "zeta:: 2");
    assert_eq!(graph(PAGE, set("zeta", "2")), changed);
    let added = PAGE.replace("Arrakis\n", "Arrakis\nstatus:: new\n");
    assert_eq!(graph(PAGE, set("status", "new")), added);
}

#[test]
fn what_cannot_be_edited_in_place_is_kept_beside_the_change() {
    // A comment keeps its block, also on the save after the last property went.
    let saved = vault("---\n# c\na: 1\n---\nBody.", remove("a"));
    assert_eq!(saved, "---\n# c\n---\nBody.");
    for (yaml, key, value, expected) in [
        ("a: 1 # why", "a", "2", "# why\na: 2"),
        ("{a: 1, b: x}", "a", "2", "# {a: 1, b: x}\na: 2\nb: x"),
        ("tags: true", "tags", "new", "# tags: true\ntags:\n- new"),
        ("tags: 2024", "tags", "2024 x", "tags:\n- '2024'\n- x"),
        ("up:\n- '[[A]]'", "up", "[[B]]", "up: '[[B]]'"),
        ("a: 1\nd: |\n  x", "a", "2", "a: 2\nd: |\n  x"),
    ] {
        let saved = vault(&format!("---\n{yaml}\n---\n"), set(key, value));
        assert_eq!(saved, format!("---\n{expected}\n---\n"));
    }
}

#[test]
fn a_block_that_is_not_properties_survives_every_save() {
    for contents in [
        "---\nJust prose.\n---\nBody.",
        "---\na: 1\na: 2\n---\nBody.",
        "---\na: [unclosed\n---\nBody.",
        "---\na:\n\t- b\n---\nBody.",
    ] {
        assert_eq!(vault(contents, |_| {}), contents);
        let tagged = format!("---\ntags:\n- new\n---\n{contents}");
        assert_eq!(vault(contents, set("tags", "new")), tagged);
    }
}

#[test]
fn a_hash_in_a_value_is_not_a_comment() {
    for (key, old) in [("u", "http://x/#a"), ("u", "'a #b'"), ("-u", "1")] {
        let contents = format!("---\nk: 1\n{key}: {old}\n---\n");
        let changed = contents.replace(&format!("{key}: {old}"), &format!("{key}: z"));
        assert_eq!(vault(&contents, set(key, "z")), changed);
        assert_eq!(vault(&contents, remove(key)), "---\nk: 1\n---\n");
    }
    // A real comment stays, without the old value.
    let saved = vault("---\nk: 1\nu: 'a #b' # why\n---\n", remove("u"));
    assert_eq!(saved, "---\nk: 1\n# why\n---\n");
}

#[test]
fn rebuilt_front_matter_reads_back() {
    for (contents, value) in [
        ("---\n{a: 1, b: \"x\u{2028}y\"}\n---\n", "2"),
        ("---\na: 1\n---\n", "x\u{2028}y\rz"),
    ] {
        let (_dir, mut store, path) = open(".obsidian", "Note.md", contents);
        let mut fields = store.get_tiddler("Note").unwrap();
        fields.insert("a".to_string(), value.to_string());
        let saved = store.save_tiddler("Note", fields).is_ok();
        let read = super::obsidian::read_md_file(&path, &mut Default::default()).unwrap();
        assert!(!saved || read["a"] == value);
        assert!(saved || fs::read_to_string(&path).unwrap() == contents);
    }
}

#[test]
fn a_tag_that_ends_in_a_bracket_stays_one_tag() {
    for (marker, file) in [(".obsidian", "Note.md"), ("logseq", "pages/Note.md")] {
        let (dir, mut store, _path) = open(marker, file, "Body.");
        let mut fields = store.get_tiddler("Note").unwrap();
        fields.insert("tags".to_string(), "[[plan [2026]]] garden".to_string());
        store.save_tiddler("Note", fields).unwrap();
        let store = WikiStore::new(dir.path().to_path_buf()).unwrap();
        let read = store.get_tiddler("Note").unwrap();
        assert_eq!(read["tags"], "[[plan [2026]]] garden");
    }
}

#[test]
fn a_body_stays_a_body() {
    assert_eq!(vault("---\na: 1\n---\nBody.", remove("a")), "Body.");
    for text in ["Note:: x", "\nIndented."] {
        let saved = graph("a:: 1\n- Body.", set("text", text));
        assert_eq!(saved, format!("a:: 1\n\n{text}"));
    }
}

#[test]
fn a_block_typed_into_the_body_stays_body() {
    for (marker, file, typed) in [
        (".obsidian", "Note.md", "---\n## Monday\n---\nplan"),
        (".obsidian", "Note.md", "---\ntype: book\n---\ntext"),
        ("logseq", "pages/Note.md", "type:: [[Book]]\n- x"),
    ] {
        for reload in [false, true] {
            let (_dir, mut store, path) = open(marker, file, "Old.");
            let edited = typed.replace('o', "0");
            for text in [typed, typed, &edited, "plan"] {
                let mut fields = store.get_tiddler("Note").unwrap();
                fields.insert("type".to_string(), "text/x-markdown".to_string());
                fields.insert("text".to_string(), text.to_string());
                store.save_tiddler("Note", fields.clone()).unwrap();
                if reload {
                    store.reload_from_disk().unwrap();
                    // A window that was not told to load the note again keeps its text.
                    store.save_tiddler("Note", fields).unwrap();
                }
                assert_eq!(fs::read_to_string(&path).unwrap(), text);
            }
        }
    }
}

#[test]
fn a_list_property_survives_tiddlywiki_reading_it_as_titles() {
    // What TiddlyWiki sends back for the `list` field it was given.
    for (yaml, loaded, sent) in [
        ("list: [a, b]", "a b", "a b"),
        ("list:\n- a\n- a", "a a", "a"),
        ("list:\n- '[[A]]'\n- '[[B]]'", "[[A]] [[B]]", "A B"),
    ] {
        let contents = format!("---\n{yaml}\n---\nBody.");
        let saved = vault(&contents, |fields| {
            assert!(fields["list"] == loaded || fields["list"] == sent);
            fields.insert("list".to_string(), sent.to_string());
        });
        assert_eq!(saved, contents);
    }
    assert_eq!(
        vault("---\nlist: [a, b]\n---\n", set("list", "b [[c d]]")),
        "---\nlist:\n- b\n- c d\n---\n"
    );
    let page = "list:: [[A]] [[B]]\n\n- Body.";
    assert_eq!(graph(page, set("list", "A B")), page);
}

#[test]
fn a_page_property_leaves_no_old_line_behind() {
    // A value with a line break goes to its own line, not beside the empty one.
    let (_dir, mut store, path) = open("logseq", "pages/Note.md", "status:: \n- Body.");
    let mut fields = store.get_tiddler("Note").unwrap();
    fields.insert("status".to_string(), "one\ntwo".to_string());
    store.save_tiddler("Note", fields).unwrap();
    let read = super::logseq::read_page_file(&path, &mut Default::default()).unwrap();
    assert_eq!(read["status"], "one\ntwo");
    assert!(!read.contains_key("status-kept"));

    // Emptied tags take every `tags::` line with them, and an empty one is no change.
    let twice = "tags:: a\ntags:: b\n- Body.";
    assert_eq!(graph(twice, set("tags", "")), "- Body.");
    assert_eq!(graph(twice, remove("tags")), "- Body.");
    let empty = "tags:: p\ntags::\n- x";
    assert_eq!(graph(empty, |_| {}), empty);
}

#[test]
fn a_date_property_is_read_as_a_date_and_kept_as_written() {
    let read = |marker: &str, file: &str, contents: &str| {
        let (_dir, store, _path) = open(marker, file, contents);
        store.get_tiddler("Note").unwrap()["created"].clone()
    };
    let midnight = NaiveDate::from_ymd_opt(2020, 1, 2)
        .and_then(|day| day.and_hms_opt(0, 0, 0))
        .and_then(|time| Local.from_local_datetime(&time).earliest())
        .unwrap();
    let midnight = midnight.to_utc().format("%Y%m%d%H%M%S%3f").to_string();
    for (stated, expected) in [
        ("2020-01-02T03:04:05Z", "20200102030405000"),
        ("2020-01-02T03:04:05.678+02:00", "20200102010405678"),
        ("2020-01-02 03:04:05 +0200", "20200102010405000"),
        ("20200102030405000", "20200102030405000"),
        ("2020-01-02", &midnight),
        ("2020-01-02 00:00", &midnight),
        ("2020-01-02T00:00:00", &midnight),
    ] {
        let note = format!("---\ncreated: {stated}\n---\nBody.");
        let page = format!("created:: {stated}\n- Body.");
        assert_eq!(read(".obsidian", "Note.md", &note), expected, "{stated}");
        assert_eq!(read("logseq", "pages/Note.md", &page), expected, "{stated}");
        assert!(vault(&note, set("text", "New.")).contains(&format!("created: {stated}\n")));
        assert!(graph(&page, set("text", "- New.")).contains(&format!("created:: {stated}\n")));
    }
}

#[test]
fn a_date_property_that_is_no_date_gives_way_to_the_date_of_the_file() {
    let (_dir, store, _path) = open(".obsidian", "Note.md", "---\ncreated: last spring\n---\n");
    let created = store.get_tiddler("Note").unwrap()["created"].clone();
    assert!(created.len() == 17 && created.bytes().all(|byte| byte.is_ascii_digit()));
}
