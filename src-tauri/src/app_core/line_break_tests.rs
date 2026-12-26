//! A field with a line break must survive a restart in every format that holds a field per line.

use std::{fs, path::PathBuf};

use tempfile::{tempdir, TempDir};

use super::{btree_map, WikiStore};
use crate::TwFields;

const CAPTION: &str = "one\ntwo\n\nthree\r\nfour: \\n";
const SCENE: &str = r#"{"type":"excalidraw","elements":[]}"#;

fn root(temp: &TempDir) -> PathBuf {
    temp.path().join("wiki")
}

fn open(temp: &TempDir) -> WikiStore {
    WikiStore::new(root(temp)).unwrap()
}

/// Saves a note with line breaks in two fields, then reads it from a fresh store.
fn round_trip(temp: &TempDir, type_: &str, text: &str) {
    let mut note = btree_map([("type", type_), ("text", text), ("caption", CAPTION)]);
    note.insert("summary".into(), "a\n\nb".into());
    open(temp).save_tiddler("Note", note).unwrap();

    let read = open(temp).get_tiddler("Note").unwrap();
    assert_eq!(read.get("caption").map(String::as_str), Some(CAPTION));
    assert_eq!(read["summary"], "a\n\nb");
    // An `.org` file is the text, with the fields as lines at its top.
    assert!(read["text"].ends_with(text), "{read:?}");
    assert!(type_ == "text/x-org" || read["text"] == text, "{read:?}");
    assert_eq!(read["type"], type_);
    assert!(!read.contains_key("tiddly-json-fields"), "{read:?}");
}

#[test]
fn a_tid_note_keeps_line_breaks() {
    let temp = tempdir().unwrap();
    round_trip(&temp, "text/vnd.tiddlywiki", "body\n\nmore");
}

#[test]
fn a_markdown_sidecar_keeps_line_breaks() {
    let temp = tempdir().unwrap();
    open(&temp).set_markdown_storage(true).unwrap();
    round_trip(&temp, "text/x-markdown", "# body");
    assert!(root(&temp).join("tiddlers/Note.md.meta").exists());
}

#[test]
fn a_drawing_sidecar_keeps_line_breaks() {
    let temp = tempdir().unwrap();
    round_trip(&temp, "application/vnd.excalidraw+json", SCENE);
}

#[test]
fn a_pdf_sidecar_keeps_line_breaks() {
    let temp = tempdir().unwrap();
    round_trip(&temp, "application/pdf", "JVBERi0=");
}

#[test]
fn an_org_note_keeps_line_breaks() {
    let temp = tempdir().unwrap();
    round_trip(&temp, "text/x-org", "* Heading\nbody\n");

    // Back on one line, the field is an ordinary property again.
    let mut store = open(&temp);
    let mut note = store.get_tiddler("Note").unwrap();
    note.insert("caption".into(), "short".into());
    note.insert("summary".into(), "short".into());
    store.save_tiddler("Note", note).unwrap();
    let file = fs::read_to_string(root(&temp).join("tiddlers/Note.org")).unwrap();
    assert!(file.contains(":CAPTION: short"), "{file}");
    assert!(!file.contains("TIDDLY-JSON-FIELDS"), "{file}");
}

#[test]
fn a_logseq_page_keeps_line_breaks() {
    let temp = tempdir().unwrap();
    fs::create_dir_all(root(&temp).join("logseq")).unwrap();
    round_trip(&temp, "text/x-markdown", "- body");
}

#[test]
fn an_obsidian_note_keeps_line_breaks() {
    let temp = tempdir().unwrap();
    fs::create_dir_all(root(&temp).join(".obsidian")).unwrap();
    round_trip(&temp, "text/x-markdown", "body");
}

#[test]
fn a_field_of_that_name_that_is_not_ours_is_kept() {
    let temp = tempdir().unwrap();
    let note: TwFields = btree_map([("tiddly-json-fields", "mine"), ("caption", "a\nb")]);
    open(&temp).save_tiddler("Note", note).unwrap();

    let read = open(&temp).get_tiddler("Note").unwrap();
    assert_eq!(read["tiddly-json-fields"], "mine");
    assert_eq!(read["caption"], "a\nb");
}

#[test]
fn an_org_field_edit_merges_with_an_outside_edit_of_another_line() {
    let temp = tempdir().unwrap();
    let mut store = open(&temp);
    let note = btree_map([("type", "text/x-org"), ("caption", "a\nb")]);
    store.save_tiddler("Note", note).unwrap();
    let path = root(&temp).join("tiddlers/Note.org");
    let file = fs::read_to_string(&path).unwrap();
    fs::write(&path, format!("{file}* From Emacs\n")).unwrap();

    let mut note = store.get_tiddler("Note").unwrap();
    note.insert("caption".into(), "c\nd".into());
    store.save_tiddler("Note", note).unwrap();

    let read = open(&temp).get_tiddler("Note").unwrap();
    assert_eq!(read["caption"], "c\nd");
    assert!(read["text"].contains("* From Emacs"), "{read:?}");
}

fn note_of(type_: &str, caption: &str) -> TwFields {
    btree_map([("type", type_), ("caption", caption), ("text", "body")])
}

/// A clone or a rename saves the old text, with its drawer, under a new title.
#[test]
fn an_org_copy_takes_the_new_value_of_a_field() {
    for (old, new) in [("short", "c\nd"), ("a\nb", "c\nd"), ("a\nb", "short")] {
        let temp = tempdir().unwrap();
        let mut store = open(&temp);
        store
            .save_tiddler("Note", note_of("text/x-org", old))
            .unwrap();
        let mut copy = store.get_tiddler("Note").unwrap();
        copy.insert("caption".into(), new.into());
        store.save_tiddler("Copy", copy.clone()).unwrap();

        let read = open(&temp).get_tiddler("Copy").unwrap();
        assert_eq!(read["caption"], new, "{read:?}");
        assert!(!read.contains_key("caption-kept"), "{read:?}");

        // A plain drawer line outlives a deletion in a copy, with or without this change.
        if old == "short" {
            continue;
        }
        copy.remove("caption");
        store.save_tiddler("Bare", copy).unwrap();
        let read = open(&temp).get_tiddler("Bare").unwrap();
        assert!(!read.contains_key("caption"), "{read:?}");
    }
}

#[test]
fn a_field_deleted_or_emptied_after_a_hand_edit_stays_so() {
    for (type_, file, marker) in [
        ("text/vnd.tiddlywiki", "tiddlers/Note.tid", None),
        ("text/x-markdown", "pages/Note.md", Some("logseq")),
        ("text/x-org", "tiddlers/Note.org", None),
    ] {
        for emptied in [false, true] {
            let temp = tempdir().unwrap();
            if let Some(marker) = marker {
                fs::create_dir_all(root(&temp).join(marker)).unwrap();
            }
            open(&temp)
                .save_tiddler("Note", note_of(type_, "a\nb"))
                .unwrap();
            let path = root(&temp).join(file);
            let saved = fs::read_to_string(&path).unwrap();
            let by_hand = match type_ {
                "text/x-org" => saved.replacen(":END:", ":CAPTION: by hand\n:END:", 1),
                "text/x-markdown" => format!("caption:: by hand\n{saved}"),
                _ => format!("caption: by hand\n{saved}"),
            };
            fs::write(&path, by_hand).unwrap();

            let mut store = open(&temp);
            let mut note = store.get_tiddler("Note").unwrap();
            assert_eq!(note["caption"], "by hand", "{type_}");
            assert_eq!(note["caption-kept"], "a\nb", "{type_}");
            match emptied {
                true => note.insert("caption".into(), String::new()),
                false => note.remove("caption"),
            };
            store.save_tiddler("Note", note).unwrap();

            let read = open(&temp).get_tiddler("Note").unwrap();
            assert_eq!(read.get("caption").map_or("", |c| c), "", "{type_}");
            assert_eq!(read["caption-kept"], "a\nb", "{type_}");
        }
    }
}

#[test]
fn a_field_this_app_did_not_write_reads_as_it_is() {
    for value in [
        r#"{"caption":"mine"}"#,
        r#"{"title":"$:/plugins/x\n"}"#,
        r#"{"type":"a\nb"}"#,
        r#"{"plugin-type":"plugin\n"}"#,
        r#"{"module-type":"library\n"}"#,
        r#"{"text":"a\nb"}"#,
        r#"{ "caption": "a\nb" }"#,
        r#"{"caption":"a\nb","tags":"mine"}"#,
        "{}",
    ] {
        let temp = tempdir().unwrap();
        drop(open(&temp));
        let file = format!("title: Note\ntiddly-json-fields: {value}\n\nbody");
        fs::write(root(&temp).join("tiddlers/Note.tid"), file).unwrap();
        let read = open(&temp).get_tiddler("Note").unwrap();
        assert_eq!(read["tiddly-json-fields"], value);
        assert_eq!(read.len(), 4, "{read:?}");
    }
}

#[test]
fn a_line_break_in_a_title_or_type_does_not_add_lines() {
    let temp = tempdir().unwrap();
    let note = btree_map([("plugin-type", "a\nmodule-type: library"), ("text", "x")]);
    open(&temp).save_tiddler("Note", note).unwrap();
    let read = open(&temp).get_tiddler("Note").unwrap();
    assert_eq!(read["plugin-type"], "a module-type: library");
    assert!(!read.contains_key("module-type"), "{read:?}");
}
