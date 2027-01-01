//! The desktop app starts, and says why, when its database is damaged or the last wiki
//! cannot be opened.

use std::fs;

use super::{graph, AppCore, PlatformMode};

/// Starts the app on a wiki, breaks something, and starts it again.
fn restart(temp: &tempfile::TempDir, damage: impl FnOnce()) -> serde_json::Value {
    let data = temp.path().join("data");
    let mut core = AppCore::new(data.clone(), PlatformMode::Desktop).unwrap();
    core.open_desktop_path(temp.path().join("wiki")).unwrap();
    drop(core);
    damage();
    let core = AppCore::new(data, PlatformMode::Desktop).expect("the app starts");
    serde_json::to_value(core.shared_app_state(true).unwrap()).unwrap()
}

#[test]
fn a_wiki_that_cannot_be_opened_leaves_the_app_at_onboarding() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path().join("wiki/tiddlers");
    let state = restart(&temp, || {
        fs::remove_dir_all(&dir).unwrap();
        fs::write(&dir, "not a folder").unwrap();
    });
    assert_eq!(state["onboarding"], true);
    let error = state["startupError"].as_str().unwrap();
    assert!(
        error.contains(temp.path().file_name().unwrap().to_str().unwrap()),
        "{error}"
    );
}

#[test]
fn a_damaged_database_is_set_aside() {
    let temp = tempfile::tempdir().unwrap();
    let data = temp.path().join("data");
    let garbage = vec![7_u8; 4096];
    let state = restart(&temp, || {
        fs::write(data.join("tiddly.db"), &garbage).unwrap()
    });
    assert_eq!(state["onboarding"], true);
    let aside = fs::read_dir(&data)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .find(|path| path.to_string_lossy().contains("tiddly.db.damaged-"))
        .expect("the old database is kept");
    assert_eq!(fs::read(&aside).unwrap(), garbage);
    assert!(state["startupError"]
        .as_str()
        .unwrap()
        .contains("tiddly.db.damaged-"));
}

#[test]
fn a_database_with_a_fault_that_stops_nothing_is_left_in_place() {
    let temp = tempfile::tempdir().unwrap();
    let data = temp.path().join("data");
    let dir = temp.path().join("wiki/tiddlers");
    let state = restart(&temp, || {
        // A zeroed page at the end that nothing uses, counted in the header: only a full
        // check finds it.
        let path = data.join("tiddly.db");
        let mut bytes = fs::read(&path).unwrap();
        let page = u32::from(u16::from_be_bytes([bytes[16], bytes[17]]));
        let pages = u32::from_be_bytes(bytes[28..32].try_into().unwrap());
        bytes[28..32].copy_from_slice(&(pages + 1).to_be_bytes());
        bytes.resize(bytes.len() + page as usize, 0);
        fs::write(&path, bytes).unwrap();
        let check: String = rusqlite::Connection::open(&path)
            .unwrap()
            .query_row("PRAGMA quick_check", [], |row| row.get(0))
            .unwrap();
        assert_ne!(check, "ok");

        fs::remove_dir_all(&dir).unwrap();
        fs::write(&dir, "not a folder").unwrap();
    });
    let error = state["startupError"].as_str().unwrap();
    assert!(error.starts_with("Could not open the wiki at"), "{error}");
    assert!(!fs::read_dir(&data).unwrap().any(|entry| entry
        .unwrap()
        .file_name()
        .to_string_lossy()
        .contains(".damaged-")));
}

#[test]
fn the_first_start_makes_its_tables_in_one_transaction() {
    let temp = tempfile::tempdir().unwrap();
    AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();
    // SQLite's file change counter: one step for each committed write transaction.
    let header = fs::read(temp.path().join("tiddly.db")).unwrap();
    assert_eq!(u32::from_be_bytes(header[24..28].try_into().unwrap()), 1);
}

#[test]
fn a_wiki_opens_before_its_graph_is_built() {
    let temp = tempfile::tempdir().unwrap();
    let mut core = AppCore::new(temp.path().join("data"), PlatformMode::Desktop).unwrap();
    let notes = temp.path().join("wiki/tiddlers");
    fs::create_dir_all(&notes).unwrap();
    fs::write(notes.join("A.tid"), "title: A\n\nSee [[B]]").unwrap();
    fs::write(notes.join("B.tid"), "title: B\n\n").unwrap();
    core.open_desktop_path(temp.path().join("wiki")).unwrap();
    let root = core
        .wiki_store_for_invocation("main")
        .unwrap()
        .wiki_root()
        .display()
        .to_string();

    let before = graph::network(&core.connection().unwrap(), &root).unwrap();
    assert_eq!(before.nodes.len(), 0);

    let connection = core.indexed_connection().unwrap();
    let edges = graph::network(&connection, &root).unwrap().edges;
    assert!(edges
        .iter()
        .any(|edge| edge.source == "A" && edge.target == "B"));
}

#[test]
fn opening_a_wiki_from_an_older_version_updates_its_built_in_titles() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path().join("wiki/tiddlers");
    restart(&temp, || {
        let old = "title: $:/plugins/tiddly-reminders/Store\n\n{}";
        fs::write(dir.join("store.tid"), old).unwrap();
    });
    let files = fs::read_dir(&dir).unwrap().map(|entry| entry.unwrap());
    let texts: Vec<_> = files
        .map(|file| fs::read_to_string(file.path()).unwrap())
        .collect();
    let has = |title| texts.iter().any(|text| text.contains(title));
    assert!(has("$:/plugins/tiddly-app-reminders/Store"));
    assert!(!has("$:/plugins/tiddly-reminders/Store"));
}
