//! Titles that cannot be file names as they are: too long, or with characters that file names
//! replace. Two such titles can want the same name, and each note must still keep its own file.

use std::{fs, path::Path, sync::Arc};

use tempfile::tempdir;

use super::{btree_map, excalidraw, markdown, MemFs, TwFields, WikiStore};

const ORG_TYPE: &str = "text/x-org";
const PDF_TYPE: &str = "application/pdf";

/// Titles whose 200th byte falls inside a character, except the ones in ASCII.
fn long_titles() -> [String; 6] {
    [
        "日".repeat(70),
        format!("x{}", "👩‍👩‍👧‍👦".repeat(12)),
        format!("x{}", "مرحبا".repeat(30)),
        "e\u{301}".repeat(100),
        "a".repeat(250),
        "?".repeat(250),
    ]
}

/// Sets of three titles that want the same file name.
fn clashing_titles() -> Vec<[String; 3]> {
    let mut sets: Vec<[String; 3]> = long_titles()
        .iter()
        .map(|title| [" one", " two", ""].map(|end| format!("{title}{end}")))
        .collect();
    sets.push(["a/b?", "a:b*", "a_b_"].map(String::from));
    sets.push(["a_b", "a|b", "a_b_1"].map(String::from));
    sets
}

fn note(type_: &str, text: &str) -> TwFields {
    btree_map([("type", type_), ("text", text)])
}

/// Saves `title` and checks that its file name fits, with room for `.meta` and `.tmp`.
fn save(store: &mut WikiStore, title: &str, type_: &str, text: &str) -> String {
    let path = store
        .save_tiddler(title, note(type_, text))
        .unwrap_or_else(|error| panic!("saving {title:?} as {type_}: {error}"))
        .saved_path;
    let name = Path::new(&path).file_name().unwrap().len();
    assert!(name <= 240, "{name} bytes in the file name of {title:?}");
    path
}

fn text_of(store: &WikiStore, title: &str) -> String {
    store.get_tiddler(title).expect("the note is there")["text"].clone()
}

/// The whole text of an Org note starts with its title line.
fn assert_text(store: &WikiStore, title: &str, end: &str) {
    let text = text_of(store, title);
    assert!(text.ends_with(end), "{title:?}: {text:?}");
}

/// Saves two clashing notes, edits one, renames the other and deletes one, with a fresh load
/// from disk after each step. Texts are valid base64, which a PDF needs.
fn each_note_keeps_its_own_file(open: &dyn Fn() -> WikiStore, titles: &[String; 3], type_: &str) {
    let [one, two, renamed] = titles;
    let mut store = open();
    let path_one = save(&mut store, one, type_, "AAAA");
    let path_two = save(&mut store, two, type_, "BBBB");
    assert_ne!(path_one, path_two, "{one:?} and {two:?} share a file");

    let mut store = open();
    assert_text(&store, one, "AAAA");
    assert_text(&store, two, "BBBB");
    let edited = text_of(&store, two).replace("BBBB", "CCCC");
    assert_eq!(save(&mut store, two, type_, &edited), path_two);

    let mut store = open();
    assert_text(&store, one, "AAAA");
    assert_text(&store, two, "CCCC");
    let text = text_of(&store, one);
    save(&mut store, renamed, type_, &text);
    store.delete_tiddler(one).expect("delete the old title");

    let mut store = open();
    assert!(store.get_tiddler(one).is_err(), "{one:?} came back");
    assert_text(&store, renamed, "AAAA");
    assert_text(&store, two, "CCCC");
    store.delete_tiddler(two).expect("delete the other note");

    let store = open();
    assert!(store.get_tiddler(two).is_err(), "{two:?} came back");
    assert_text(&store, renamed, "AAAA");
}

fn check_on_disk(type_: &str) {
    for titles in clashing_titles() {
        let temp = tempdir().unwrap();
        let open = || WikiStore::new(temp.path().join("wiki")).unwrap();
        open().set_markdown_storage(true).unwrap();
        each_note_keeps_its_own_file(&open, &titles, type_);
    }
}

#[test]
fn the_long_titles_do_not_fit_and_would_be_cut_inside_a_character() {
    for title in long_titles() {
        assert!(title.len() > 200);
        assert_eq!(title.is_char_boundary(200), title.is_ascii(), "{title}");
    }
}

#[test]
fn notes_whose_titles_want_the_same_file_name_stay_apart() {
    check_on_disk("text/vnd.tiddlywiki");
}

#[test]
fn markdown_notes_whose_titles_want_the_same_file_name_stay_apart() {
    check_on_disk(markdown::MARKDOWN_TYPE);
}

#[test]
fn org_notes_whose_titles_want_the_same_file_name_stay_apart() {
    check_on_disk(ORG_TYPE);
}

#[test]
fn drawings_whose_titles_want_the_same_file_name_stay_apart() {
    check_on_disk(excalidraw::EXCALIDRAW_TYPE);
}

#[test]
fn pdfs_whose_titles_want_the_same_file_name_stay_apart() {
    check_on_disk(PDF_TYPE);
}

#[test]
fn web_notes_and_pdfs_whose_titles_want_the_same_file_name_stay_apart() {
    for titles in clashing_titles() {
        for type_ in ["text/vnd.tiddlywiki", PDF_TYPE] {
            let files = Arc::new(MemFs::default());
            let open = || WikiStore::with_fs("/wiki".into(), files.clone()).unwrap();
            each_note_keeps_its_own_file(&open, &titles, type_);
        }
    }
}

#[test]
fn a_file_name_from_an_earlier_version_is_kept() {
    let temp = tempdir().unwrap();
    let dir = temp.path().join("wiki/tiddlers");
    fs::create_dir_all(&dir).unwrap();
    let long = "a".repeat(250);
    let codes = vec!["63"; 75].join("-");
    for (title, name) in [(&long, "a".repeat(200)), (&"?".repeat(75), codes)] {
        let path = dir.join(format!("{name}.tid"));
        fs::write(&path, format!("title: {title}\n\nold")).unwrap();
        let mut store = WikiStore::new(temp.path().join("wiki")).unwrap();
        assert_text(&store, title, "old");
        store
            .save_tiddler(title, note("text/vnd.tiddlywiki", "new"))
            .unwrap();
        assert!(fs::read_to_string(&path).unwrap().ends_with("new"));
    }
}

/// Vaults and graphs take a note's title from its file name, so only the texts are compared.
#[test]
fn long_titles_in_a_vault_and_a_graph_keep_both_notes() {
    for marker in [".obsidian", "logseq"] {
        for title in long_titles() {
            let temp = tempdir().unwrap();
            fs::create_dir(temp.path().join(marker)).unwrap();
            fs::write(temp.path().join(marker).join("config.edn"), "{}").unwrap();
            let open = || WikiStore::new(temp.path().to_path_buf()).unwrap();
            let mut store = open();
            for text in ["AAAA", "BBBB"] {
                store
                    .save_tiddler(&format!("{title}{text}"), note("text/x-markdown", text))
                    .unwrap_or_else(|error| panic!("{marker} {title:?}: {error}"));
            }
            let texts: Vec<String> = open()
                .note_snapshot()
                .into_iter()
                .map(|(_, fields)| fields["text"].clone())
                .collect();
            for text in ["AAAA", "BBBB"] {
                assert!(texts.iter().any(|t| t == text), "{marker} lost {title:?}");
            }
        }
    }
}
