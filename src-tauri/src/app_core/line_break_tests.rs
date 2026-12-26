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
fn a_line_edited_by_hand_wins_and_the_saved_value_stays() {
    let temp = tempdir().unwrap();
    open(&temp)
        .save_tiddler("Note", btree_map([("caption", "a\nb")]))
        .unwrap();
    let path = root(&temp).join("tiddlers/Note.tid");
    let file = fs::read_to_string(&path).unwrap();
    fs::write(&path, format!("caption: by hand\n{file}")).unwrap();

    let read = open(&temp).get_tiddler("Note").unwrap();
    assert_eq!(read["caption"], "by hand");
    assert_eq!(read["tiddly-json-fields"], r#"{"caption":"a\nb"}"#);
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
