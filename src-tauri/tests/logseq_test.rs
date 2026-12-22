use std::{fs, path::Path, time::SystemTime};

use tempfile::tempdir;
use tiddly_lib::{AppCore, PlatformMode};

/// Builds a throwaway graph: `logseq/config.edn` marker (what makes this app treat the folder
/// as a Logseq graph instead of a Native `.tid` wiki), a page with `key:: value` properties, a
/// same-named page in a subfolder (title collision case), a namespaced page (`Project%2FTasks.md`
/// on disk), a journal entry, a tiny PNG-shaped asset, and files that must never be read or
/// modified (a stray `logseq/bak/old.md` and a top-level `.txt`).
fn write_fixture_graph(root: &Path) {
    fs::create_dir_all(root.join("logseq")).unwrap();
    fs::write(
        root.join("logseq").join("config.edn"),
        "{:journal/file-name-format \"yyyy_MM_dd\"\n :journal/page-title-format \"MMM do, yyyy\"}",
    )
    .unwrap();
    fs::create_dir_all(root.join("logseq").join("bak")).unwrap();
    fs::write(
        root.join("logseq").join("bak").join("old.md"),
        "not a real page, must be left alone",
    )
    .unwrap();
    fs::write(root.join("Notes.txt"), "not a note, must be left alone").unwrap();

    fs::create_dir_all(root.join("pages")).unwrap();
    fs::write(
        root.join("pages").join("Ideas.md"),
        "title:: Ignored\ntags:: work, deep dive\nstatus:: draft\n\n- See [[Other Idea]] and #urgent.\n- Second block.",
    )
    .unwrap();
    fs::create_dir_all(root.join("pages").join("Personal")).unwrap();
    fs::write(
        root.join("pages").join("Personal").join("Ideas.md"),
        "- Personal ideas block.",
    )
    .unwrap();
    fs::write(
        root.join("pages").join("Project%2FTasks.md"),
        "- A namespaced page.",
    )
    .unwrap();

    fs::create_dir_all(root.join("journals")).unwrap();
    fs::write(
        root.join("journals").join("2026_08_14.md"),
        "- Journaled today.",
    )
    .unwrap();

    fs::create_dir_all(root.join("assets")).unwrap();
    fs::write(
        root.join("assets").join("pixel.png"),
        [0u8, 1, 2, 3, 255, 254, 253, 252],
    )
    .unwrap();
}

fn file_signature(path: &Path) -> (u64, SystemTime) {
    let metadata = fs::metadata(path).unwrap();
    (metadata.len(), metadata.modified().unwrap())
}

#[test]
fn graph_pages_journals_and_assets_surface_as_tiddlers() {
    let temp = tempdir().unwrap();
    let graph_root = temp.path().join("MyGraph");
    fs::create_dir_all(&graph_root).unwrap();
    write_fixture_graph(&graph_root);

    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();
    app.open_desktop_path(graph_root.clone()).unwrap();

    let skinny = app.get_skinny_tiddlers().unwrap();
    let titles: Vec<&str> = skinny
        .iter()
        .filter_map(|f| f.get("title").map(String::as_str))
        .collect();

    assert!(
        titles.contains(&"Ideas"),
        "root-level page keeps its basename title: {titles:?}"
    );
    assert!(
        titles.contains(&"Personal/Ideas"),
        "colliding basename in a subfolder is folder-qualified: {titles:?}"
    );
    assert!(
        titles.contains(&"Project/Tasks"),
        "percent-encoded namespace separator is decoded back to '/': {titles:?}"
    );
    assert!(
        titles.contains(&"Aug 14th, 2026"),
        "journal filename resolves via the configured formats: {titles:?}"
    );
    assert!(
        titles.contains(&"pixel"),
        "asset surfaces under its basename: {titles:?}"
    );
    assert!(
        !titles.iter().any(|t| t.starts_with("Notes")),
        "plain .txt files are never surfaced"
    );
    assert!(
        !titles.iter().any(|t| t.contains("old")),
        "logseq/bak/ is never scanned"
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
        Some("- See [[Other Idea]] and #urgent.\n- Second block.")
    );
    assert_eq!(
        ideas.get("title").map(String::as_str),
        Some("Ideas"),
        "properties title never overrides the real title"
    );

    let journal = app.get_tiddler("Aug 14th, 2026").unwrap();
    assert_eq!(
        journal.get("text").map(String::as_str),
        Some("- Journaled today.")
    );

    let pixel = app.get_tiddler("pixel").unwrap();
    assert_eq!(pixel.get("type").map(String::as_str), Some("image/png"));
    assert!(
        pixel.get("text").map(|t| !t.is_empty()).unwrap_or(false),
        "asset text holds base64 bytes"
    );
}

#[test]
fn graph_root_never_gets_native_wiki_bookkeeping_files() {
    let temp = tempdir().unwrap();
    let graph_root = temp.path().join("MyGraph");
    fs::create_dir_all(&graph_root).unwrap();
    write_fixture_graph(&graph_root);

    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();
    app.open_desktop_path(graph_root.clone()).unwrap();

    assert!(
        !graph_root.join("tiddlywiki.info").exists(),
        "no stray tiddlywiki.info at a graph root"
    );
    assert!(
        !graph_root.join("tiddlers").exists(),
        "no native tiddlers/ folder created inside a graph"
    );

    let hidden_state_dir = graph_root.join(".tiddly").join("tiddlers");
    assert!(hidden_state_dir.is_dir());
    assert!(
        !graph_root.join("logseq").join("tiddly").exists(),
        "Logseq's config dir is left alone"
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

    for dir in [
        graph_root.join("pages"),
        graph_root.join("journals"),
        graph_root.clone(),
    ] {
        for entry in fs::read_dir(&dir).unwrap() {
            let entry = entry.unwrap();
            let name = entry.file_name().to_string_lossy().into_owned();
            assert!(
                !name.starts_with("$__"),
                "no $:/-prefixed tiddler leaked into {dir:?} as a loose file: {name}"
            );
        }
    }

    let default_tiddlers = app.get_tiddler("$:/DefaultTiddlers").unwrap();
    assert_eq!(
        default_tiddlers.get("text").map(String::as_str),
        Some("[[GettingStarted]]")
    );
}

#[test]
fn non_graph_files_are_never_read_or_modified() {
    let temp = tempdir().unwrap();
    let graph_root = temp.path().join("MyGraph");
    fs::create_dir_all(&graph_root).unwrap();
    write_fixture_graph(&graph_root);

    let stray_md = graph_root.join("logseq").join("bak").join("old.md");
    let stray_txt = graph_root.join("Notes.txt");
    let before_md = fs::read(&stray_md).unwrap();
    let before_txt = fs::read(&stray_txt).unwrap();
    let before_md_sig = file_signature(&stray_md);
    let before_txt_sig = file_signature(&stray_txt);

    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();
    app.open_desktop_path(graph_root.clone()).unwrap();
    app.reload_active_wiki_from_disk().unwrap();

    assert_eq!(fs::read(&stray_md).unwrap(), before_md);
    assert_eq!(fs::read(&stray_txt).unwrap(), before_txt);
    assert_eq!(file_signature(&stray_md), before_md_sig);
    assert_eq!(file_signature(&stray_txt), before_txt_sig);
}

#[test]
fn editing_a_graph_page_writes_properties_back_to_the_md_file() {
    let temp = tempdir().unwrap();
    let graph_root = temp.path().join("MyGraph");
    fs::create_dir_all(&graph_root).unwrap();
    write_fixture_graph(&graph_root);

    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();
    app.open_desktop_path(graph_root.clone()).unwrap();

    let mut fields = app.get_tiddler("Ideas").unwrap();
    fields.insert(
        "text".to_string(),
        "- Updated block with [[Other Idea]].".to_string(),
    );
    fields.insert("tags".to_string(), "work personal".to_string());
    app.put_tiddler("Ideas", fields).unwrap();

    let on_disk = fs::read_to_string(graph_root.join("pages").join("Ideas.md")).unwrap();
    assert!(
        on_disk.contains("status:: draft"),
        "unrelated properties survive the edit"
    );
    assert!(on_disk.contains("tags::"));
    assert!(
        !on_disk.contains("revision::"),
        "TW bookkeeping never leaks into properties"
    );
    assert!(
        !on_disk.contains("title::"),
        "title stays filename-derived, never re-added to properties"
    );
    assert!(on_disk.ends_with("- Updated block with [[Other Idea]]."));

    // New page created entirely in-app lands as a real pages/ .md file.
    app.put_tiddler(
        "Brand New Page",
        [
            ("title".to_string(), "Brand New Page".to_string()),
            ("text".to_string(), "- hello".to_string()),
        ]
        .into_iter()
        .collect(),
    )
    .unwrap();
    assert!(graph_root.join("pages").join("Brand New Page.md").exists());

    // A title containing a namespace separator is percent-encoded on disk.
    app.put_tiddler(
        "Area/Sub Page",
        [
            ("title".to_string(), "Area/Sub Page".to_string()),
            ("text".to_string(), "- namespaced".to_string()),
        ]
        .into_iter()
        .collect(),
    )
    .unwrap();
    assert!(graph_root.join("pages").join("Area%2FSub Page.md").exists());
}
