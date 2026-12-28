use std::fs;
use std::path::{Path, PathBuf};

use tempfile::{tempdir, TempDir};

use crate::app_core::{btree_map, WikiStore};
use crate::TwFields;

const ROAM: &str = include_str!("../../../tests/fixtures/org/roam.org");
const DENOTE_NAME: &str = "20220610T043241--project-plan__work_planning.org";
const DENOTE: &str =
    include_str!("../../../tests/fixtures/org/20220610T043241--project-plan__work_planning.org");

fn wiki(temp: &TempDir, files: &[(&str, &str)]) -> (WikiStore, PathBuf) {
    let dir = temp.path().join("wiki/tiddlers");
    fs::create_dir_all(&dir).unwrap();
    for (name, text) in files {
        fs::write(dir.join(name), text).unwrap();
    }
    (WikiStore::new(temp.path().join("wiki")).unwrap(), dir)
}

fn field(store: &WikiStore, title: &str, name: &str) -> Option<String> {
    store.get_tiddler(title).ok()?.get(name).cloned()
}

fn read(path: &Path) -> String {
    fs::read_to_string(path).unwrap()
}

/// The file without the `#+DATE` line that a first edit adds.
fn read_dated(path: &Path) -> String {
    let text = read(path);
    let start = text.to_uppercase().find("#+DATE: [").expect("a date line");
    let end = start + text[start..].find('\n').unwrap() + 1;
    format!("{}{}", &text[..start], &text[end..])
}

fn with(mut fields: TwFields, pairs: &[(&str, &str)]) -> TwFields {
    for (name, value) in pairs {
        fields.insert(name.to_string(), value.to_string());
    }
    fields
}

#[test]
fn org_files_load_as_tiddlers_with_derived_fields() {
    let temp = tempdir().unwrap();
    let (store, _) = wiki(
        &temp,
        &[
            ("roam.org", ROAM),
            (DENOTE_NAME, DENOTE),
            ("Inbox.org", "* TODO call mum\n"),
            (
                "20230101T090000--weekly-review__work_home.org",
                "Body only.\n",
            ),
        ],
    );
    let roam = store.get_tiddler("Gardening").unwrap();
    assert_eq!(roam["type"], "text/x-org");
    assert_eq!(roam["text"], ROAM);
    assert_eq!(roam["tags"], "hobby outdoors");
    assert_eq!(roam["id"], "5b8c4a1e-2f3d-4c6b-9a7e-1d2c3b4a5f60");
    assert_eq!(roam["roam_aliases"], "\"Garden\"");
    assert_eq!(roam["created"], "20260302083000000");
    assert_eq!(
        field(&store, "Project plan", "tags").as_deref(),
        Some("work planning")
    );
    assert_eq!(
        field(&store, "Project plan", "created").as_deref(),
        Some("20220610043200000")
    );
    assert_eq!(
        field(&store, "Inbox", "type").as_deref(),
        Some("text/x-org")
    );
    assert_eq!(
        field(&store, "weekly review", "tags").as_deref(),
        Some("work home")
    );
}

#[test]
fn emacs_side_files_are_ignored() {
    let temp = tempdir().unwrap();
    let other = "#+title: Side\n";
    let (store, _) = wiki(
        &temp,
        &[
            ("roam.org", ROAM),
            (".#roam.org", other),
            ("#roam.org#", other),
            ("roam.org~", other),
        ],
    );
    assert!(store.get_tiddler("Side").is_err());
    assert!(store.get_tiddler("Gardening").is_ok());
}

#[test]
fn only_the_names_of_conflict_copies_are_left_out() {
    let temp = tempdir().unwrap();
    let copies = [
        ("a.conflict-20260101T120000.org", "#+TITLE: Copy 1\n"),
        ("a.conflict-20260101T120000-2.org", "#+TITLE: Copy 2\n"),
    ];
    let notes = [
        ("Merge.conflict-resolution.org", "Body.\n"),
        ("b.conflict-20260101T120000-notes.org", "Body.\n"),
    ];
    let (store, _) = wiki(&temp, &[copies, notes].concat());
    assert!(store.get_tiddler("Copy 1").is_err());
    assert!(store.get_tiddler("Copy 2").is_err());
    for (file, _) in notes {
        assert!(store.get_tiddler(file.trim_end_matches(".org")).is_ok());
    }
}

#[test]
fn a_note_titled_like_a_conflict_copy_is_still_there_after_a_restart() {
    let temp = tempdir().unwrap();
    let (mut store, dir) = wiki(&temp, &[]);
    let titles = ["Merge.conflict-resolution", "Plan.conflict-20260101T120000"];
    for title in titles {
        let fields = btree_map([("type", "text/x-org"), ("text", "Body.\n")]);
        store.save_tiddler(title, fields).unwrap();
    }
    assert!(dir.join("Plan.conflict-20260101T120000_1.org").exists());
    let store = WikiStore::new(temp.path().join("wiki")).unwrap();
    for title in titles {
        assert_eq!(
            field(&store, title, "type").as_deref(),
            Some("text/x-org"),
            "{title}"
        );
    }
}

#[test]
fn field_edits_patch_only_their_lines() {
    let temp = tempdir().unwrap();
    let (mut store, dir) = wiki(&temp, &[("roam.org", ROAM)]);
    let fields = store.get_tiddler("Gardening").unwrap();
    store
        .save_tiddler(
            "Gardening",
            with(
                fields,
                &[("tags", "hobby outdoors garden"), ("source", "web")],
            ),
        )
        .unwrap();
    let expected = ROAM
        .replace(
            "#+filetags: :hobby:outdoors:",
            "#+filetags: :hobby:outdoors:garden:",
        )
        .replacen(":END:\n", ":SOURCE: web\n:END:\n", 1);
    assert_eq!(read(&dir.join("roam.org")), expected);
    assert_eq!(field(&store, "Gardening", "source").as_deref(), Some("web"));

    // Removing a field removes its property line.
    let mut fields = store.get_tiddler("Gardening").unwrap();
    fields.remove("roam_aliases");
    store.save_tiddler("Gardening", fields).unwrap();
    assert_eq!(
        read(&dir.join("roam.org")),
        expected.replace(":ROAM_ALIASES: \"Garden\"\n", "")
    );
}

#[test]
fn an_unchanged_save_leaves_the_file_byte_identical() {
    let temp = tempdir().unwrap();
    let crlf = ROAM.replace('\n', "\r\n");
    let (mut store, dir) = wiki(&temp, &[("roam.org", &crlf), (DENOTE_NAME, DENOTE)]);
    for title in ["Gardening", "Project plan"] {
        let fields = store.get_tiddler(title).unwrap();
        store.save_tiddler(title, fields).unwrap();
    }
    assert_eq!(read(&dir.join("roam.org")), crlf);
    assert_eq!(read(&dir.join(DENOTE_NAME)), DENOTE);
}

#[test]
fn body_edits_write_the_text_as_is() {
    let temp = tempdir().unwrap();
    let (mut store, dir) = wiki(&temp, &[(DENOTE_NAME, DENOTE)]);
    let text = format!("{DENOTE}* TODO New task\n");
    let fields = store.get_tiddler("Project plan").unwrap();
    store
        .save_tiddler("Project plan", with(fields, &[("text", &text)]))
        .unwrap();
    assert_eq!(read(&dir.join(DENOTE_NAME)), text);
}

#[test]
fn new_org_tiddlers_become_org_files() {
    let temp = tempdir().unwrap();
    let (mut store, dir) = wiki(&temp, &[]);
    let fields = btree_map([
        ("type", "text/x-org"),
        ("tags", "a b"),
        ("text", "* TODO x\n"),
    ]);
    store.save_tiddler("Fresh", fields).unwrap();
    assert_eq!(
        read_dated(&dir.join("Fresh.org")),
        "#+TITLE: Fresh\n#+FILETAGS: :a:b:\n* TODO x\n"
    );
    store.reload_from_disk().unwrap();
    assert_eq!(field(&store, "Fresh", "tags").as_deref(), Some("a b"));

    // Changing the type away from Org moves the tiddler back to a `.tid` file.
    let fields = store.get_tiddler("Fresh").unwrap();
    store
        .save_tiddler("Fresh", with(fields, &[("type", "text/vnd.tiddlywiki")]))
        .unwrap();
    assert!(!dir.join("Fresh.org").exists());
    assert!(dir.join("Fresh.tid").exists());
}

#[test]
fn field_edits_reapply_onto_an_external_change() {
    let temp = tempdir().unwrap();
    let (mut store, dir) = wiki(&temp, &[("roam.org", ROAM)]);
    let fields = store.get_tiddler("Gardening").unwrap();
    let external = format!("{ROAM}* TODO Added in Emacs\n");
    fs::write(dir.join("roam.org"), &external).unwrap();
    store
        .save_tiddler("Gardening", with(fields, &[("tags", "hobby")]))
        .unwrap();
    assert_eq!(
        read(&dir.join("roam.org")),
        external.replace(":hobby:outdoors:", ":hobby:")
    );
    assert_eq!(conflict_files(&dir), Vec::<String>::new());
}

/// A window whose first save is under way: what it sent, and what the store saved for it.
fn first_save(file: &str, sent: &[(&str, &str)]) -> (TempDir, WikiStore, PathBuf, TwFields) {
    let temp = tempdir().unwrap();
    let (mut store, dir) = wiki(&temp, &[("Task.org", file)]);
    let sent = with(store.window_tiddler("Task").unwrap(), sent);
    store.save_tiddler("Task", sent.clone()).unwrap();
    (temp, store, dir.join("Task.org"), sent)
}

/// Saves what the window shows when its text changed during the last save: the saved fields, its
/// own text, and the revision it sent. Returns what it sent.
fn save_typed(store: &mut WikiStore, sent: &TwFields, text: &str) -> TwFields {
    let mut window = store.get_tiddler("Task").unwrap();
    window.insert("text".into(), text.into());
    window.insert("revision".into(), sent["revision"].clone());
    store.save_tiddler("Task", window.clone()).unwrap();
    window
}

#[test]
fn a_tag_added_before_typing_during_the_save_stays() {
    let (_temp, mut store, path, sent) = first_save("Body.\n", &[("tags", "a")]);
    // The same save again, as after a lost answer.
    store.save_tiddler("Task", sent.clone()).unwrap();
    save_typed(&mut store, &sent, "Body.\nTyped.\n");
    assert_eq!(read_dated(&path), "#+FILETAGS: :a:\nBody.\nTyped.\n");
    assert_eq!(field(&store, "Task", "tags").as_deref(), Some("a"));
}

#[test]
fn every_patched_line_stays_when_the_text_was_typed_during_the_save() {
    let fields = [
        ("tags", "a"),
        ("todo", "TODO"),
        ("priority", "A"),
        ("scheduled", "<2026-12-27>"),
        ("deadline", "<2026-12-28>"),
        ("custom", "x"),
    ];
    let (_temp, mut store, path, sent) = first_save("Body.\n", &fields);
    let patched = read(&path);
    save_typed(&mut store, &sent, "Body.\r\nTyped.  ");
    let text = read(&path);
    for line in patched.lines() {
        assert_eq!(text.matches(line).count(), 1, "{line}: {text:?}");
    }
    assert!(text.ends_with("Body.\r\nTyped.  "), "{text:?}");
    for (name, value) in fields {
        assert_eq!(field(&store, "Task", name).as_deref(), Some(value));
    }
}

#[test]
fn a_title_line_the_first_save_added_stays() {
    let temp = tempdir().unwrap();
    let (mut store, dir) = wiki(&temp, &[]);
    let sent = btree_map([("type", "text/x-org"), ("text", "Body.\n")]);
    let saved = store.save_tiddler("Task", sent).unwrap().fields.unwrap();
    assert!(saved["text"].starts_with("#+TITLE: Task\n#+DATE: ["));
    let mut window = store.get_tiddler("Task").unwrap();
    window.insert("text".into(), "Body.\nTyped.\n".into());
    window.remove("revision");
    store.save_tiddler("Task", window).unwrap();
    assert_eq!(
        read_dated(&dir.join("Task.org")),
        "#+TITLE: Task\nBody.\nTyped.\n"
    );
}

#[test]
fn a_removed_field_stays_removed_when_the_text_was_typed_during_the_save() {
    let file = ":PROPERTIES:\n:ID: 1\n:PRIORITY: A\n:END:\n#+filetags: :a:\nBody.\n";
    let temp = tempdir().unwrap();
    let (mut store, dir) = wiki(&temp, &[("Task.org", file)]);
    let mut sent = store.window_tiddler("Task").unwrap();
    sent.remove("tags");
    sent.remove("priority");
    store.save_tiddler("Task", sent.clone()).unwrap();
    save_typed(&mut store, &sent, &format!("{file}Typed.\n"));
    assert_eq!(
        read_dated(&dir.join("Task.org")),
        ":PROPERTIES:\n:ID: 1\n:END:\nBody.\nTyped.\n"
    );
}

#[test]
fn a_tag_changed_again_during_the_save_wins() {
    let (_temp, mut store, path, sent) = first_save("Body.\n", &[("tags", "a")]);
    let mut window = with(sent, &[("tags", "b"), ("text", "Body.\nTyped.\n")]);
    store.save_tiddler("Task", window.clone()).unwrap();
    assert_eq!(read_dated(&path), "#+FILETAGS: :b:\nBody.\nTyped.\n");
    window.remove("tags");
    window.insert("text".into(), "Body.\nTyped more.\n".into());
    store.save_tiddler("Task", window).unwrap();
    assert_eq!(read_dated(&path), "Body.\nTyped more.\n");
}

#[test]
fn lines_stay_over_several_saves_and_a_failed_one_while_the_window_stays_behind() {
    let (_temp, mut store, path, sent) = first_save("Body.\n", &[("tags", "a")]);
    let second = save_typed(&mut store, &sent, "Body.\n1\n");
    let third = save_typed(&mut store, &second, "Body.\n2\n");
    // A folder in the way of the temporary file is not portable, so the file itself fails.
    let text = read(&path);
    fs::remove_file(&path).unwrap();
    fs::create_dir(&path).unwrap();
    let failed = with(third.clone(), &[("text", "Body.\n3\n")]);
    assert!(store.save_tiddler("Task", failed).is_err());
    fs::remove_dir(&path).unwrap();
    fs::write(&path, text).unwrap();
    save_typed(&mut store, &third, "Body.\n3\n");
    assert_eq!(read_dated(&path), "#+FILETAGS: :a:\nBody.\n3\n");
}

#[test]
fn a_typed_keyword_line_wins_and_a_deleted_one_stays_deleted() {
    let (_temp, mut store, path, sent) = first_save("Body.\n", &[("tags", "a")]);
    save_typed(&mut store, &sent, "#+FILETAGS: :c:\nBody.\n");
    assert_eq!(read_dated(&path), "#+FILETAGS: :c:\nBody.\n");

    // The window took the saved version, so deleting the line is the user's edit.
    let (_temp, mut store, path, _) = first_save("Body.\n", &[("tags", "a")]);
    let taken = store.get_tiddler("Task").unwrap();
    store
        .save_tiddler("Task", with(taken, &[("text", "Body.\n")]))
        .unwrap();
    assert_eq!(read_dated(&path), "Body.\n");
    assert_eq!(field(&store, "Task", "tags"), None);
}

#[test]
fn typing_during_the_save_over_an_outside_edit_still_writes_a_conflict_file() {
    let (_temp, mut store, path, sent) = first_save("Body.\n", &[("tags", "a")]);
    let external = format!("{}Emacs.\n", read(&path));
    fs::write(&path, &external).unwrap();
    save_typed(&mut store, &sent, "Body.\nTyped.\n");
    assert_eq!(read(&path), external);
    let dir = path.parent().unwrap();
    let conflicts = conflict_files(dir);
    assert_eq!(conflicts.len(), 1, "{conflicts:?}");
    assert_eq!(
        read(&dir.join(&conflicts[0])),
        "#+FILETAGS: :a:\nBody.\nTyped.\n"
    );
}

#[test]
fn lines_typed_by_hand_stay_after_a_save_that_hit_an_outside_edit() {
    for typed in [
        ":PROPERTIES:\n:CUSTOM: v\n:END:\n#+FILETAGS: :mine:\nBody.\n",
        "#+FILETAGS: :mine:\nBody.\n",
    ] {
        let temp = tempdir().unwrap();
        let (mut store, dir) = wiki(&temp, &[("Task.org", "Body.\n")]);
        let path = dir.join("Task.org");
        let sent = with(store.window_tiddler("Task").unwrap(), &[("text", typed)]);
        fs::write(&path, "Body.\nOutside.\n").unwrap();
        store.save_tiddler("Task", sent.clone()).unwrap();
        // The same save again, as after a lost answer, still leaves the outside edit.
        store.save_tiddler("Task", sent.clone()).unwrap();
        assert_eq!(read(&path), "Body.\nOutside.\n");
        let more = format!("{typed}Typed.\n");
        save_typed(&mut store, &sent, &more);
        assert_eq!(read_dated(&path), more);
    }
}

#[test]
fn typing_on_after_a_conflict_keeps_the_outside_version_in_a_conflict_file() {
    let temp = tempdir().unwrap();
    let (mut store, dir) = wiki(&temp, &[("Task.org", "Body.\n")]);
    let path = dir.join("Task.org");
    let sent = with(
        store.window_tiddler("Task").unwrap(),
        &[("text", "Body.\nA\n")],
    );
    fs::write(&path, "Body.\nOutside.\n").unwrap();
    store.save_tiddler("Task", sent.clone()).unwrap();
    let sent = save_typed(&mut store, &sent, "Body.\nAB\n");
    save_typed(&mut store, &sent, "Body.\nABC\n");
    assert_eq!(read_dated(&path), "Body.\nABC\n");
    let mut kept: Vec<String> = conflict_files(&dir)
        .iter()
        .map(|name| read(&dir.join(name)))
        .collect();
    kept.sort();
    assert_eq!(kept, ["Body.\nA\n", "Body.\nOutside.\n"]);
}

#[test]
fn a_body_edit_over_an_external_change_writes_a_conflict_file() {
    let temp = tempdir().unwrap();
    let (mut store, dir) = wiki(&temp, &[("roam.org", ROAM)]);
    let fields = store.get_tiddler("Gardening").unwrap();
    let external = format!("{ROAM}* TODO Added in Emacs\n");
    fs::write(dir.join("roam.org"), &external).unwrap();
    let mine = format!("{ROAM}Edited in Tiddly.\n");
    let result = store
        .save_tiddler("Gardening", with(fields, &[("text", &mine)]))
        .unwrap();

    assert_eq!(read(&dir.join("roam.org")), external);
    let conflict = result.conflict.expect("the window is told about the copy");
    assert_eq!(conflict.text, mine);
    assert_eq!(read(&dir.join(&conflict.file)), mine);
    let conflicts = conflict_files(&dir);
    assert_eq!(conflicts.len(), 1, "{conflicts:?}");
    assert!(conflicts[0].starts_with("roam.conflict-"));
    assert_eq!(read(&dir.join(&conflicts[0])), mine);
    assert_eq!(field(&store, "Gardening", "text"), Some(external));
    // The conflict copy is not loaded as a second tiddler with the same title.
    store.reload_from_disk().unwrap();
    assert_eq!(
        store
            .get_skinny_tiddlers()
            .iter()
            .filter(|f| f["type"] == "text/x-org")
            .count(),
        1
    );
}

#[test]
fn a_second_conflict_in_the_same_second_keeps_the_first_copy() {
    let temp = tempdir().unwrap();
    let (mut store, dir) = wiki(&temp, &[("roam.org", ROAM)]);
    let mut copies = Vec::new();
    for mine in ["First.\n", "Second.\n", "Third.\n"] {
        let fields = store.get_tiddler("Gardening").unwrap();
        fs::write(dir.join("roam.org"), format!("{ROAM}{mine}outside\n")).unwrap();
        let result = store
            .save_tiddler("Gardening", with(fields, &[("text", mine)]))
            .unwrap();
        copies.push((result.conflict.unwrap().file, mine));
    }
    assert_eq!(conflict_files(&dir).len(), 3, "{copies:?}");
    for (file, mine) in copies {
        assert_eq!(read(&dir.join(file)), mine);
    }
}

fn conflict_files(dir: &Path) -> Vec<String> {
    fs::read_dir(dir)
        .unwrap()
        .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
        .filter(|name| name.contains(".conflict-"))
        .collect()
}

fn write_keeping_mtime(path: &Path, text: &str) {
    let before = fs::metadata(path).unwrap().modified().unwrap();
    fs::write(path, text).unwrap();
    fs::File::options()
        .write(true)
        .open(path)
        .unwrap()
        .set_modified(before)
        .unwrap();
}

#[test]
fn an_external_edit_is_detected_even_when_the_mtime_did_not_change() {
    let temp = tempdir().unwrap();
    let (mut store, dir) = wiki(&temp, &[("roam.org", ROAM)]);
    let path = dir.join("roam.org");
    let fields = store.get_tiddler("Gardening").unwrap();
    let external = format!("{ROAM}* TODO Added in Emacs\n");
    write_keeping_mtime(&path, &external);
    store
        .save_tiddler("Gardening", with(fields, &[("tags", "hobby")]))
        .unwrap();
    assert_eq!(read(&path), external.replace(":hobby:outdoors:", ":hobby:"));
    let fields = with(
        store.get_tiddler("Gardening").unwrap(),
        &[("text", "Edited in Tiddly.\n")],
    );
    let again = format!("{}* TODO Second Emacs edit\n", read(&path));
    write_keeping_mtime(&path, &again);
    store.save_tiddler("Gardening", fields).unwrap();
    assert_eq!(read(&path), again);
    assert_eq!(conflict_files(&dir).len(), 1);
}

#[test]
fn a_second_field_save_with_the_original_text_keeps_the_first() {
    let temp = tempdir().unwrap();
    let (mut store, dir) = wiki(&temp, &[("Task.org", "* Heading\n")]);
    let sent = store.get_tiddler("Task").unwrap();
    let todo = with(sent, &[("todo", "TODO")]);
    store.save_tiddler("Task", todo.clone()).unwrap();
    store
        .save_tiddler("Task", with(todo, &[("priority", "A")]))
        .unwrap();
    let text = read(&dir.join("Task.org"));
    assert!(text.contains(":TODO: TODO\n"), "{text}");
    assert!(text.contains(":PRIORITY: A\n"), "{text}");
}

#[test]
fn a_save_that_patches_the_file_returns_it_and_a_later_undo_of_the_patch_is_an_edit() {
    let temp = tempdir().unwrap();
    let (mut store, dir) = wiki(&temp, &[("Task.org", "#+filetags: :home:\n")]);
    let body = "#+filetags: :home:urgent:\n";
    let fields = store.get_tiddler("Task").unwrap();
    let saved = store
        .save_tiddler("Task", with(fields, &[("text", body)]))
        .unwrap()
        .fields
        .expect("the window's tags are stale");
    assert_eq!(saved["tags"], "home urgent");

    let original = saved["text"].clone();
    let todo = with(saved, &[("todo", "TODO")]);
    let saved = store
        .save_tiddler("Task", todo)
        .unwrap()
        .fields
        .expect("the window's text is stale");
    assert_eq!(read(&dir.join("Task.org")), saved["text"]);

    // The window has taken the saved version, so going back to the old text is the user's edit.
    store
        .save_tiddler("Task", with(saved, &[("text", &original)]))
        .unwrap();
    assert_eq!(read(&dir.join("Task.org")), original);
}

fn import(
    store: &mut WikiStore,
    temp: &TempDir,
    name: &str,
    text: &[u8],
) -> Result<Vec<String>, String> {
    let dir = temp.path().join("downloads");
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join(name), text).unwrap();
    store.import_file(&dir.join(name))
}

#[test]
fn importing_an_org_file_copies_it_unchanged() {
    let temp = tempdir().unwrap();
    let (mut store, dir) = wiki(&temp, &[]);
    let text = "\u{feff}* TODO call mum\r\n:PROPERTIES:\r\n:ID:  x\r\n:END:\r\nno newline";
    let titles = import(&mut store, &temp, "Calls.org", text.as_bytes()).unwrap();
    assert_eq!(titles, ["Calls"]);
    assert_eq!(read(&dir.join("Calls.org")), text);
    assert_eq!(
        field(&store, "Calls", "type").as_deref(),
        Some("text/x-org")
    );
    store.reload_from_disk().unwrap();
    assert_eq!(field(&store, "Calls", "text").as_deref(), Some(text));
}

#[test]
fn importing_an_org_file_never_replaces_a_file_or_note() {
    let temp = tempdir().unwrap();
    let mine = "#+title: Mine\nkeep\n";
    let (mut store, dir) = wiki(&temp, &[("plan.org", mine)]);

    let same_name = import(&mut store, &temp, "plan.org", b"#+title: Other\n");
    assert!(same_name.unwrap_err().contains("plan.org"));
    let same_title = import(&mut store, &temp, "new.org", b"#+title: Mine\n");
    assert!(same_title.unwrap_err().contains("Mine"));

    assert_eq!(read(&dir.join("plan.org")), mine);
    assert!(!dir.join("new.org").exists());
}

#[test]
fn importing_an_org_file_refuses_what_would_not_load_as_a_note() {
    let temp = tempdir().unwrap();
    let (mut store, dir) = wiki(&temp, &[]);
    for (name, text) in [
        (".#lock.org", &b"x"[..]),
        ("plan.conflict-20260101T000000.org", b"x"),
        ("system.org", b"#+title: $:/SiteTitle\n"),
        ("latin1.org", b"caf\xe9\n"),
    ] {
        assert!(import(&mut store, &temp, name, text).is_err(), "{name}");
        assert!(!dir.join(name).exists(), "{name}");
    }
}

#[test]
fn the_window_s_creator_and_modifier_stay_out_of_the_file() {
    let temp = tempdir().unwrap();
    let body = "#+TITLE: Minutes\n#+DATE: 2026-03-14\n";
    let (mut store, dir) = wiki(&temp, &[("Minutes.org", body)]);
    let text = format!("{body}x\n");
    let fields = store.get_tiddler("Minutes").unwrap();
    let saved = store
        .save_tiddler(
            "Minutes",
            with(
                fields,
                &[("text", &text), ("creator", "local"), ("modifier", "local")],
            ),
        )
        .unwrap();
    assert_eq!(read(&dir.join("Minutes.org")), text);
    assert!(saved.fields.is_none(), "the window keeps what it sent");
}

#[test]
fn removing_the_last_tag_of_a_denote_note_keeps_it_removed() {
    let temp = tempdir().unwrap();
    let name = "20230101T090000--weekly-review__work_home.org";
    for (text, expected) in [
        ("Body.\n", "#+FILETAGS:\nBody.\n"),
        ("#+filetags: :work:\nBody.\n", "#+filetags: \nBody.\n"),
    ] {
        let (mut store, dir) = wiki(&temp, &[(name, text)]);
        let mut fields = store.get_tiddler("weekly review").unwrap();
        fields.remove("tags");
        store.save_tiddler("weekly review", fields).unwrap();
        assert_eq!(read_dated(&dir.join(name)), expected);
        store.reload_from_disk().unwrap();
        assert_eq!(field(&store, "weekly review", "tags"), None);
    }
}

#[test]
fn a_byte_order_mark_stays_first_and_hides_nothing() {
    let temp = tempdir().unwrap();
    let text = "\u{feff}:PROPERTIES:\n:ID: abc\n:END:\n#+TITLE: Windows plan\n";
    let title_only = "\u{feff}#+TITLE: Titled";
    let (mut store, dir) = wiki(
        &temp,
        &[
            ("bom.org", text),
            ("title.org", title_only),
            ("plain.org", "\u{feff}Body.\n"),
        ],
    );
    let fields = store.get_tiddler("Windows plan").unwrap();
    assert_eq!(fields["id"], "abc");
    store
        .save_tiddler("Windows plan", with(fields, &[("category", "x")]))
        .unwrap();
    assert_eq!(
        read_dated(&dir.join("bom.org")),
        text.replace(":END:", ":CATEGORY: x\n:END:")
    );

    // New drawers and keywords go after the mark.
    let fields = store.get_tiddler("plain").unwrap();
    store
        .save_tiddler("plain", with(fields, &[("tags", "a"), ("category", "x")]))
        .unwrap();
    assert_eq!(
        read_dated(&dir.join("plain.org")),
        "\u{feff}:PROPERTIES:\n:CATEGORY: x\n:END:\n#+FILETAGS: :a:\nBody.\n"
    );

    // Removing the only line leaves the mark whole.
    let doc = super::super::parse(title_only);
    let edit = super::super::set_keyword(title_only, &doc, "TITLE", None).unwrap();
    assert_eq!(edit.apply(title_only), "\u{feff}");
}

#[test]
fn a_field_name_with_a_space_survives_a_reload() {
    let temp = tempdir().unwrap();
    let (mut store, dir) = wiki(&temp, &[("Task.org", "Body.\n")]);
    let fields = store.get_tiddler("Task").unwrap();
    store
        .save_tiddler("Task", with(fields, &[("due date", "friday")]))
        .unwrap();
    assert_eq!(
        read_dated(&dir.join("Task.org")),
        ":PROPERTIES:\n:DUE%20DATE: friday\n:END:\nBody.\n"
    );
    store.reload_from_disk().unwrap();
    assert_eq!(field(&store, "Task", "due date").as_deref(), Some("friday"));

    let mut fields = store.get_tiddler("Task").unwrap();
    fields.remove("due date");
    store.save_tiddler("Task", fields).unwrap();
    assert_eq!(
        read_dated(&dir.join("Task.org")),
        ":PROPERTIES:\n:END:\nBody.\n"
    );
}

#[test]
fn settings_inside_a_block_are_only_text() {
    let temp = tempdir().unwrap();
    let text = "#+BEGIN_EXAMPLE\n#+TITLE: Put your title here\n#+FILETAGS: :yourtag:\n\
                #+TODO: WAIT | GONE\n#+END_EXAMPLE\n";
    let (mut store, dir) = wiki(&temp, &[("Howto.org", text)]);
    let fields = store.get_tiddler("Howto").unwrap();
    assert_eq!(fields.get("tags"), None);
    assert_eq!(super::super::parse(text).todo, Default::default());
    store
        .save_tiddler("Howto", with(fields, &[("tags", "work")]))
        .unwrap();
    assert_eq!(
        read_dated(&dir.join("Howto.org")),
        format!("#+FILETAGS: :work:\n{text}")
    );
    // A block that never ends is plain text, as in Org.
    let open = super::super::parse("#+BEGIN_EXAMPLE\n#+TITLE: Real\n* H\n#+END_EXAMPLE\n");
    assert_eq!(open.keyword("title").unwrap().value, "Real");
}

#[test]
fn the_creation_date_of_an_undated_file_is_written_before_the_first_edit() {
    let temp = tempdir().unwrap();
    let text = "#+title: Walk\n#+filetags: :out:\n\n#+RESULTS:\n: a heron\n";
    let (mut store, dir) = wiki(&temp, &[("diary.org", text)]);
    let path = dir.join("diary.org");
    let march = std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_773_482_400);
    let file = fs::File::options().write(true).open(&path).unwrap();
    file.set_modified(march).unwrap();
    store.reload_from_disk().unwrap();

    let fields = store.get_tiddler("Walk").unwrap();
    store.save_tiddler("Walk", fields.clone()).unwrap();
    assert_eq!(read(&path), text, "nothing changed, nothing is written");

    let edited = format!("{text}Twice.\n");
    store
        .save_tiddler("Walk", with(fields, &[("text", &edited)]))
        .unwrap();
    let dated = edited.replacen('\n', "\n#+date: [2026-03-14 Sat 10:00]\n", 1);
    assert_eq!(read(&path), dated);
    store.reload_from_disk().unwrap();
    assert_eq!(
        field(&store, "Walk", "created").as_deref(),
        Some("20260314100000000")
    );
}

#[test]
fn a_file_that_states_a_date_gets_no_other() {
    let temp = tempdir().unwrap();
    for text in [
        "#+DATE: spring\nBody.\n",
        ":PROPERTIES:\n:CREATED: [2026-03-14]\n:END:\nBody.\n",
    ] {
        let (mut store, dir) = wiki(&temp, &[("Note.org", text)]);
        let fields = store.get_tiddler("Note").unwrap();
        let edited = format!("{text}More.\n");
        store
            .save_tiddler("Note", with(fields, &[("text", &edited)]))
            .unwrap();
        assert_eq!(read(&dir.join("Note.org")), edited);
    }
}

#[test]
fn a_heading_update_dates_the_file_and_returns_the_moved_heading() {
    let temp = tempdir().unwrap();
    let text = "* TODO Pack\n";
    let (mut store, dir) = wiki(&temp, &[("Trip.org", text)]);
    let created = field(&store, "Trip", "created").unwrap();
    let item = store
        .org_item_update(&super::super::OrgItemUpdate {
            file: "Trip".into(),
            heading: "Pack".into(),
            priority: Some("A".into()),
            now: "2026-12-26T10:00".into(),
            ..Default::default()
        })
        .unwrap();
    let saved = read(&dir.join("Trip.org"));
    assert!(saved.starts_with("#+DATE: ["), "{saved}");
    assert_eq!(item.start, saved.find('*').unwrap());
    let now = field(&store, "Trip", "created").unwrap();
    assert_eq!(now[..12], created[..12]);
}

/// What the window does on a rename: it saves the note under its new title and names the old
/// one, then deletes the old one.
fn rename(store: &mut WikiStore, from: &str, to: &str) {
    let fields = with(
        store.get_tiddler(from).unwrap(),
        &[
            ("creator", "me"),
            ("modifier", "me"),
            ("org-renamed-from", from),
        ],
    );
    store.save_tiddler(to, fields).unwrap();
    store.delete_tiddler(from).unwrap();
}

#[test]
fn a_rename_keeps_the_folder_and_changes_only_the_title() {
    let temp = tempdir().unwrap();
    let dir = temp.path().join("wiki/tiddlers");
    fs::create_dir_all(dir.join("sub")).unwrap();
    let plan = "#+TITLE: Project plan\n\nBody.\n";
    fs::write(
        dir.join("sub/20220610T043241--project-plan__work.org"),
        plan,
    )
    .unwrap();
    fs::write(dir.join("sub/Trip.org"), "* TODO pack\n").unwrap();
    let mut store = WikiStore::new(temp.path().join("wiki")).unwrap();

    rename(&mut store, "Project plan", "Plan: 2027");
    let denote = dir.join("sub/20220610T043241--plan-2027__work.org");
    assert_eq!(read_dated(&denote), "#+TITLE: Plan: 2027\n\nBody.\n");
    assert!(!dir
        .join("sub/20220610T043241--project-plan__work.org")
        .exists());

    // Any other note keeps its file name, so that `file:` links to it still work.
    rename(&mut store, "Trip", "Journey");
    assert_eq!(
        read_dated(&dir.join("sub/Trip.org")),
        "#+TITLE: Journey\n* TODO pack\n"
    );
    store.reload_from_disk().unwrap();
    assert!(store.get_tiddler("Trip").is_err());
    assert_eq!(
        field(&store, "Journey", "org-path").as_deref(),
        Some("sub/Trip.org")
    );
    assert_eq!(field(&store, "Plan: 2027", "text"), Some(read(&denote)));
}

#[test]
fn a_trashed_note_is_restored_to_its_file() {
    let temp = tempdir().unwrap();
    let dir = temp.path().join("wiki/tiddlers");
    fs::create_dir_all(dir.join("sub/deep")).unwrap();
    fs::write(dir.join("sub/deep/Trip.org"), "* TODO pack\r\n").unwrap();
    let mut store = WikiStore::new(temp.path().join("wiki")).unwrap();

    let trashed = store.get_tiddler("Trip").unwrap();
    store.delete_tiddler("Trip").unwrap();
    assert!(!dir.join("sub").exists());
    store.save_tiddler("Trip", trashed.clone()).unwrap();
    assert_eq!(
        read_dated(&dir.join("sub/deep/Trip.org")),
        "* TODO pack\r\n"
    );

    // A path that leads out of the wiki's notes is not followed.
    let hostile = with(trashed, &[("org-path", "../../escaped.org")]);
    store.save_tiddler("Other", hostile).unwrap();
    assert!(!temp.path().join("escaped.org").exists());
    assert!(dir.join("Other.org").exists());
}

#[test]
fn a_window_that_has_not_reloaded_still_renames_the_right_file() {
    let temp = tempdir().unwrap();
    let name = "20220610T043241--project-plan.org";
    let (mut store, dir) = wiki(&temp, &[(name, "Body.\n"), ("Trip.org", "* TODO pack\n")]);

    // The second rename still says where the file was before the first.
    let stale = store.get_tiddler("project plan").unwrap();
    rename(&mut store, "project plan", "Plan 2027");
    let stale = with(stale, &[("org-renamed-from", "Plan 2027")]);
    store.save_tiddler("Plan 2028", stale).unwrap();
    store.delete_tiddler("Plan 2027").unwrap();
    assert_eq!(
        read_dated(&dir.join("20220610T043241--plan-2028.org")),
        "#+TITLE: Plan 2028\nBody.\n"
    );
    assert!(!dir.join(name).exists());
    assert!(!dir.join("20220610T043241--plan-2027.org").exists());

    // A new note that took a trashed note's file name is not mistaken for a rename of it.
    let trashed = store.get_tiddler("Trip").unwrap();
    store.delete_tiddler("Trip").unwrap();
    let new = btree_map([("type", "text/x-org"), ("text", "New.\n")]);
    store.save_tiddler("Trip", new).unwrap();
    let new_text = read(&dir.join("Trip.org"));
    let restored = with(trashed, &[("created", "20200101000000000")]);
    store.save_tiddler("Trip (from trash)", restored).unwrap();
    assert_eq!(read(&dir.join("Trip.org")), new_text);
    assert_eq!(
        read_dated(&dir.join("Trip_1.org")),
        "#+TITLE: Trip (from trash)\n* TODO pack\n"
    );
}

#[test]
fn a_rename_of_a_stale_draft_with_a_new_body_keeps_the_file() {
    let temp = tempdir().unwrap();
    let (mut store, dir) = wiki(&temp, &[("Trip.org", "* TODO pack\n")]);

    // A sync reloaded the note while its draft was open, so the draft's dates are old.
    let draft = with(
        store.get_tiddler("Trip").unwrap(),
        &[
            ("created", "20200101000000000"),
            ("text", "* TODO pack\n- one\n"),
            ("org-renamed-from", "Trip"),
        ],
    );
    store.save_tiddler("Journey", draft).unwrap();
    store.delete_tiddler("Trip").unwrap();

    assert_eq!(
        read_dated(&dir.join("Trip.org")),
        "#+TITLE: Journey\n* TODO pack\n- one\n"
    );
    assert!(!dir.join("Trip_1.org").exists());
    assert!(field(&store, "Journey", "org-renamed-from").is_none());
}

#[test]
fn an_import_of_an_older_export_leaves_the_renamed_note_alone() {
    let temp = tempdir().unwrap();
    let (mut store, dir) = wiki(&temp, &[("Trip.org", "#+DATE: 2026-01-01\n- one\n")]);
    let export = temp.path().join("old.json");
    let old = with(
        store.get_tiddler("Trip").unwrap(),
        &[("org-renamed-from", "Journey")],
    );
    fs::write(&export, serde_json::to_string(&[old]).unwrap()).unwrap();
    rename(&mut store, "Trip", "Journey");
    let newer = with(
        store.get_tiddler("Journey").unwrap(),
        &[("text", "#+TITLE: Journey\n#+DATE: 2026-01-01\n- newer\n")],
    );
    store.save_tiddler("Journey", newer).unwrap();
    let live = read(&dir.join("Trip.org"));

    store.import_file(&export).unwrap();

    assert_eq!(read(&dir.join("Trip.org")), live);
    assert!(read(&dir.join("Trip_1.org")).contains("- one"));
}

#[test]
fn a_restore_leaves_a_twin_with_the_same_identifier_alone() {
    let temp = tempdir().unwrap();
    let alpha = "20220610T043241--alpha.org";
    let beta = "20220610T043241--beta.org";
    let (mut store, dir) = wiki(
        &temp,
        &[
            (alpha, "#+DATE: 2022-06-10\nalpha body\n"),
            (beta, "#+DATE: 2022-06-10\nbeta body\n"),
        ],
    );

    let trashed = store.get_tiddler("alpha").unwrap();
    store.delete_tiddler("alpha").unwrap();
    store.save_tiddler("alpha", trashed).unwrap();

    assert_eq!(read(&dir.join(alpha)), "#+DATE: 2022-06-10\nalpha body\n");
    assert_eq!(read(&dir.join(beta)), "#+DATE: 2022-06-10\nbeta body\n");
}

fn reloaded_tags(store: &mut WikiStore, title: &str) -> Option<String> {
    store.reload_from_disk().unwrap();
    assert_eq!(field(store, title, "tiddly-tags"), None);
    field(store, title, "tags")
}

fn set_tags(store: &mut WikiStore, title: &str, tags: &str) {
    let fields = store.get_tiddler(title).unwrap();
    store
        .save_tiddler(title, with(fields, &[("tags", tags)]))
        .unwrap();
}

#[test]
fn a_tag_that_filetags_cannot_hold_comes_back_as_typed() {
    let temp = tempdir().unwrap();
    let (mut store, dir) = wiki(&temp, &[("Task.org", "Body.\n")]);
    set_tags(&mut store, "Task", "[[two words]] read-later two_words a:b");
    let path = dir.join("Task.org");
    assert!(read(&path).contains("\n#+FILETAGS: :two_words:read-later:two_words:a_b:\n"));
    assert_eq!(
        reloaded_tags(&mut store, "Task").as_deref(),
        Some("[[two words]] read-later two_words a:b")
    );

    set_tags(&mut store, "Task", "read-later two_words");
    assert!(!read(&path).contains("TIDDLY-TAGS"));
    assert_eq!(
        reloaded_tags(&mut store, "Task").as_deref(),
        Some("read-later two_words")
    );
}

#[test]
fn an_outside_edit_of_filetags_wins_over_the_exact_tags() {
    let temp = tempdir().unwrap();
    let (mut store, dir) = wiki(&temp, &[("Task.org", "Body.\n")]);
    set_tags(&mut store, "Task", "[[two words]] home");
    let path = dir.join("Task.org");
    let saved = read(&path);
    for (line, tags) in [
        (":home:two_words:new:", "home [[two words]] new"),
        (":home:", "home"),
        (":two-words:", "two-words"),
    ] {
        fs::write(&path, saved.replace(":two_words:home:", line)).unwrap();
        assert_eq!(reloaded_tags(&mut store, "Task").as_deref(), Some(tags));
    }
    let start = saved.find("#+FILETAGS").unwrap();
    let end = start + saved[start..].find('\n').unwrap() + 1;
    fs::write(&path, format!("{}{}", &saved[..start], &saved[end..])).unwrap();
    assert_eq!(reloaded_tags(&mut store, "Task"), None);
}

#[test]
fn a_typed_filetags_line_wins_over_the_exact_tags() {
    let temp = tempdir().unwrap();
    let (mut store, dir) = wiki(&temp, &[("Task.org", "Body.\n")]);
    set_tags(&mut store, "Task", "[[two words]]");
    let fields = store.get_tiddler("Task").unwrap();
    let typed = fields["text"].replace(":two_words:", ":other:");
    store
        .save_tiddler("Task", with(fields, &[("text", &typed)]))
        .unwrap();
    assert_eq!(read(&dir.join("Task.org")), typed);
    assert_eq!(reloaded_tags(&mut store, "Task").as_deref(), Some("other"));
}

#[test]
fn every_filetags_line_counts_and_a_tag_edit_leaves_one() {
    let file = "#+FILETAGS: :garden:home:\n#+TITLE: Task\n#+filetags: :spring:home:\nBody.\n";
    let temp = tempdir().unwrap();
    let (mut store, dir) = wiki(&temp, &[("Task.org", file)]);
    let path = dir.join("Task.org");
    assert_eq!(
        field(&store, "Task", "tags").as_deref(),
        Some("garden home spring")
    );
    let fields = store.get_tiddler("Task").unwrap();
    store.save_tiddler("Task", fields).unwrap();
    assert_eq!(read(&path), file);

    set_tags(&mut store, "Task", "home spring");
    assert_eq!(
        read_dated(&path),
        "#+FILETAGS: :home:spring:\n#+TITLE: Task\nBody.\n"
    );
    set_tags(&mut store, "Task", "");
    assert_eq!(read_dated(&path), "#+TITLE: Task\nBody.\n");
}

#[test]
fn a_second_filetags_line_added_outside_stays_when_a_field_is_edited() {
    let temp = tempdir().unwrap();
    let (mut store, dir) = wiki(&temp, &[("Task.org", "#+FILETAGS: :a:\nBody.\n")]);
    let fields = store.get_tiddler("Task").unwrap();
    let path = dir.join("Task.org");
    fs::write(&path, "#+FILETAGS: :a:\n#+FILETAGS: :b:\nBody.\n").unwrap();
    store
        .save_tiddler("Task", with(fields, &[("source", "web")]))
        .unwrap();
    assert!(read(&path).contains("#+FILETAGS: :a:\n#+FILETAGS: :b:\n"));
    assert_eq!(field(&store, "Task", "tags").as_deref(), Some("a b"));
}

#[test]
fn a_note_from_another_device_is_written_as_it_is() {
    let files = [
        "#+TITLE: Task\n#+FILETAGS: :a:\n#+FILETAGS: :b:\nBody.\n",
        ":PROPERTIES:\n:TIDDLY-TAGS: [\"two words\"]\n:END:\n#+TITLE: Task\n#+FILETAGS: :two_words:\nBody.\n",
    ];
    for file in files {
        let temp = tempdir().unwrap();
        let (mut store, dir) = wiki(&temp, &[]);
        let path = dir.join("Task.org");
        let fields = super::derive_fields(&path, file);
        store
            .write_org_tiddler(&path, &fields, None, false)
            .unwrap();
        assert_eq!(read(&path), file);
    }
}
