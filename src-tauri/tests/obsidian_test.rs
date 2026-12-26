use std::{fs, path::Path, time::SystemTime};

use tempfile::tempdir;
use tiddly_lib::{AppCore, PlatformMode};

/// Builds a throwaway vault: `.obsidian/` marker (what makes this app treat
/// the folder as an Obsidian vault instead of a Native `.tid` wiki), a note
/// with YAML frontmatter, a same-named note in a subfolder (title collision
/// case), a tiny PNG-shaped attachment, and files that must never be read or
/// modified (a stray `.obsidian/workspace.json` and a top-level `.txt`).
fn write_fixture_vault(root: &Path) {
    fs::create_dir_all(root.join(".obsidian")).unwrap();
    fs::write(
        root.join(".obsidian").join("workspace.json"),
        "{\"untouched\":true}",
    )
    .unwrap();
    fs::write(root.join("Notes.txt"), "not a note, must be left alone").unwrap();

    fs::write(
        root.join("Ideas.md"),
        "---\ntitle: Ignored\ntags: [work, deep dive]\nstatus: draft\n---\nSee [[Other Idea|Alias]].",
    )
    .unwrap();

    fs::create_dir_all(root.join("Personal")).unwrap();
    fs::write(
        root.join("Personal").join("Ideas.md"),
        "Personal ideas body.",
    )
    .unwrap();

    fs::write(root.join("pixel.png"), [0u8, 1, 2, 3, 255, 254, 253, 252]).unwrap();
}

fn file_signature(path: &Path) -> (u64, SystemTime) {
    let metadata = fs::metadata(path).unwrap();
    (metadata.len(), metadata.modified().unwrap())
}

#[test]
fn vault_notes_tags_and_attachments_surface_as_tiddlers() {
    let temp = tempdir().unwrap();
    let vault_root = temp.path().join("MyVault");
    fs::create_dir_all(&vault_root).unwrap();
    write_fixture_vault(&vault_root);

    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();
    app.open_desktop_path(vault_root.clone()).unwrap();

    let skinny = app.get_skinny_tiddlers().unwrap();
    let titles: Vec<&str> = skinny
        .iter()
        .filter_map(|f| f.get("title").map(String::as_str))
        .collect();

    assert!(
        titles.contains(&"Ideas"),
        "root-level note keeps its basename title: {titles:?}"
    );
    assert!(
        titles.contains(&"Personal/Ideas"),
        "colliding basename in a subfolder is folder-qualified: {titles:?}"
    );
    assert!(
        titles.contains(&"pixel"),
        "attachment surfaces under its basename: {titles:?}"
    );
    assert!(
        !titles.iter().any(|t| t.starts_with("Notes")),
        "plain .txt files are never surfaced"
    );

    let ideas = app.get_tiddler("Ideas").unwrap();
    assert_eq!(
        ideas.get("type").map(String::as_str),
        Some("text/x-markdown")
    );
    assert_eq!(
        ideas.get("tags").map(String::as_str),
        Some("work [[deep dive]]")
    );
    assert_eq!(
        ideas.get("text").map(String::as_str),
        Some("See [[Other Idea|Alias]].")
    );
    assert_eq!(
        ideas.get("title").map(String::as_str),
        Some("Ideas"),
        "frontmatter title never overrides the real title"
    );

    let pixel = app.get_tiddler("pixel").unwrap();
    assert_eq!(pixel.get("type").map(String::as_str), Some("image/png"));
    assert!(
        pixel.get("text").map(|t| !t.is_empty()).unwrap_or(false),
        "attachment text holds base64 bytes"
    );
}

// Exports land in `<vault>/exports` without the note's tags, so a private note
// read back from there would be public the next time the wiki is published.
#[test]
fn exported_files_do_not_come_back_as_notes() {
    let temp = tempdir().unwrap();
    let vault_root = temp.path().join("MyVault");
    fs::create_dir_all(&vault_root).unwrap();
    write_fixture_vault(&vault_root);
    fs::write(
        vault_root.join("Diary.md"),
        "---\ntags: [private]\n---\nDear diary.",
    )
    .unwrap();
    for exported in ["exports", "exports/2026", "Work/exports"] {
        fs::create_dir_all(vault_root.join(exported)).unwrap();
    }
    fs::write(vault_root.join("exports/Diary.md"), "Dear diary.").unwrap();
    fs::write(vault_root.join("exports/2026/Old.md"), "Dear diary.").unwrap();
    fs::write(vault_root.join("exports/Report.pdf"), b"%PDF-1.7").unwrap();
    fs::write(vault_root.join("Work/exports/Tariffs.md"), "My own note.").unwrap();

    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();
    app.open_desktop_path(vault_root.clone()).unwrap();

    let skinny = app.get_skinny_tiddlers().unwrap();
    let titles: Vec<&str> = skinny
        .iter()
        .filter_map(|f| f.get("title").map(String::as_str))
        .filter(|title| !title.starts_with("$:/"))
        .collect();
    assert_eq!(
        titles,
        ["Diary", "Ideas", "Personal/Ideas", "Tariffs", "pixel"],
        "only the root exports folder is skipped"
    );
    let diary = app.get_tiddler("Diary").unwrap();
    assert_eq!(diary.get("tags").map(String::as_str), Some("private"));
    assert!(vault_root.join("exports/Diary.md").exists());
}

#[test]
fn vault_root_never_gets_native_wiki_bookkeeping_files() {
    let temp = tempdir().unwrap();
    let vault_root = temp.path().join("MyVault");
    fs::create_dir_all(&vault_root).unwrap();
    write_fixture_vault(&vault_root);

    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();
    app.open_desktop_path(vault_root.clone()).unwrap();

    assert!(
        !vault_root.join("tiddlywiki.info").exists(),
        "no stray tiddlywiki.info at a vault root"
    );
    assert!(
        !vault_root.join("tiddlers").exists(),
        "no native tiddlers/ folder created inside a vault"
    );

    // $:/-prefixed TW state must land under the hidden state dir, never as a
    // loose file next to the user's own notes.
    let hidden_state_dir = vault_root.join(".tiddly").join("tiddlers");
    assert!(hidden_state_dir.is_dir());
    assert!(
        !vault_root.join(".obsidian").join("tiddly").exists(),
        "Obsidian's config dir is left alone"
    );
    let state_files: Vec<_> = fs::read_dir(&hidden_state_dir)
        .unwrap()
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .collect();
    assert!(
        state_files.iter().any(|name| name.ends_with(".tid")),
        "state tiddlers stored as .tid: {state_files:?}"
    );

    for entry in fs::read_dir(&vault_root).unwrap() {
        let entry = entry.unwrap();
        let name = entry.file_name().to_string_lossy().into_owned();
        assert!(
            !name.starts_with("$__"),
            "no $:/-prefixed tiddler leaked into the vault root as a loose file: {name}"
        );
    }

    let default_tiddlers = app.get_tiddler("$:/DefaultTiddlers").unwrap();
    assert_eq!(
        default_tiddlers.get("text").map(String::as_str),
        Some("[[GettingStarted]]")
    );
}

#[test]
fn non_note_files_are_never_read_or_modified() {
    let temp = tempdir().unwrap();
    let vault_root = temp.path().join("MyVault");
    fs::create_dir_all(&vault_root).unwrap();
    write_fixture_vault(&vault_root);

    let workspace_json = vault_root.join(".obsidian").join("workspace.json");
    let stray_txt = vault_root.join("Notes.txt");
    let before_json = fs::read(&workspace_json).unwrap();
    let before_txt = fs::read(&stray_txt).unwrap();
    let before_json_sig = file_signature(&workspace_json);
    let before_txt_sig = file_signature(&stray_txt);

    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();
    app.open_desktop_path(vault_root.clone()).unwrap();
    app.reload_active_wiki_from_disk().unwrap();

    assert_eq!(fs::read(&workspace_json).unwrap(), before_json);
    assert_eq!(fs::read(&stray_txt).unwrap(), before_txt);
    assert_eq!(file_signature(&workspace_json), before_json_sig);
    assert_eq!(file_signature(&stray_txt), before_txt_sig);
}

#[test]
fn editing_a_vault_note_writes_frontmatter_back_to_the_md_file() {
    let temp = tempdir().unwrap();
    let vault_root = temp.path().join("MyVault");
    fs::create_dir_all(&vault_root).unwrap();
    write_fixture_vault(&vault_root);

    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();
    app.open_desktop_path(vault_root.clone()).unwrap();

    let mut fields = app.get_tiddler("Ideas").unwrap();
    fields.insert(
        "text".to_string(),
        "Updated body with [[Other Idea]].".to_string(),
    );
    fields.insert("tags".to_string(), "work personal".to_string());
    app.put_tiddler("Ideas", fields).unwrap();

    let on_disk = fs::read_to_string(vault_root.join("Ideas.md")).unwrap();
    assert!(
        on_disk.starts_with("---\n"),
        "still valid frontmatter markdown, openable in Obsidian"
    );
    assert!(
        on_disk.contains("status: draft"),
        "unrelated frontmatter keys survive the edit"
    );
    assert!(on_disk.contains("tags:"));
    assert!(
        !on_disk.contains("revision:"),
        "TW bookkeeping never leaks into frontmatter"
    );
    assert!(
        on_disk.contains("title: Ignored\n"),
        "the user's own title line stays as written"
    );
    assert!(on_disk.ends_with("Updated body with [[Other Idea]]."));

    // New note created entirely in-app lands as a real vault-root .md file.
    app.put_tiddler(
        "Brand New Note",
        [
            ("title".to_string(), "Brand New Note".to_string()),
            ("text".to_string(), "hello".to_string()),
        ]
        .into_iter()
        .collect(),
    )
    .unwrap();
    assert!(vault_root.join("Brand New Note.md").exists());
}

#[test]
fn titles_a_file_name_cannot_hold_survive_a_reopen() {
    let temp = tempdir().unwrap();
    let vault_root = temp.path().join("MyVault");
    fs::create_dir_all(vault_root.join(".obsidian")).unwrap();
    fs::write(
        vault_root.join("Post.md"),
        "---\ntitle: My Great Post\n---\nx",
    )
    .unwrap();
    fs::write(vault_root.join("Sys.md"), "---\ntitle: $:/Sys\n---\nx").unwrap();
    let open = |data: &str| {
        let mut app = AppCore::new(temp.path().join(data), PlatformMode::Desktop).unwrap();
        app.open_desktop_path(vault_root.clone()).unwrap();
        app
    };
    let titles = |app: &AppCore| {
        let mut titles: Vec<String> = app
            .get_skinny_tiddlers()
            .unwrap()
            .into_iter()
            .filter_map(|fields| fields.get("title").cloned())
            .filter(|title| !title.starts_with("$:/") && title != "GettingStarted")
            .collect();
        titles.sort();
        titles
    };

    let mut app = open("first");
    // The last two share a file name, so the second file gets a `_1` suffix.
    let made = ["Book: plan/Card 1", "Trip: Japan", "Trip? Japan"];
    for title in made {
        let fields = [("text".to_string(), "x".to_string())];
        app.put_tiddler(title, fields.into_iter().collect())
            .unwrap();
    }
    let expected = [made[0], "Post", "Sys", made[1], made[2]];
    // Once reading each file again, once carrying the unchanged ones over.
    let mut reopened = open("second");
    assert_eq!(titles(&reopened), expected);
    reopened.reload_active_wiki_from_disk().unwrap();
    assert_eq!(titles(&reopened), expected);

    // A file renamed outside the app takes its new name, also on the next save.
    fs::rename(
        vault_root.join("Trip_ Japan.md"),
        vault_root.join("Kyoto.md"),
    )
    .unwrap();
    reopened.reload_active_wiki_from_disk().unwrap();
    assert_eq!(
        titles(&reopened),
        [made[0], "Kyoto", "Post", "Sys", made[2]]
    );
    let fields = reopened.get_tiddler("Kyoto").unwrap();
    reopened.put_tiddler("Kyoto", fields).unwrap();
    let kyoto = fs::read_to_string(vault_root.join("Kyoto.md")).unwrap();
    // The old title line may be the user's own, so it stays. It no longer names the note.
    assert!(kyoto.contains("Trip: Japan"), "{kyoto}");
    assert_eq!(
        titles(&open("third")),
        [made[0], "Kyoto", "Post", "Sys", made[2]]
    );
}
