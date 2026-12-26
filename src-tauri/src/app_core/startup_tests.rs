//! The desktop app starts, and says why, when its database is damaged or the last wiki
//! cannot be opened.

use std::fs;

use super::{AppCore, PlatformMode};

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
