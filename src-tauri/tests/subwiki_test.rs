use std::{fs, path::Path};

use serde::Deserialize;
use serde_json::Value;
use tempfile::tempdir;
use tiddly_lib::{AppCore, PlatformMode, TwFields};

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SubwikiRecord {
    id: String,
    name: String,
    path: String,
}

fn field_map<const N: usize>(pairs: [(&str, &str); N]) -> TwFields {
    pairs
        .into_iter()
        .map(|(name, value)| (name.to_string(), value.to_string()))
        .collect()
}

fn read_subwikis(main_root: &Path) -> Vec<SubwikiRecord> {
    let source = fs::read_to_string(main_root.join("tiddlywiki.info")).unwrap();
    let value: Value = serde_json::from_str(&source).unwrap();
    let arr = value
        .get("tiddly")
        .and_then(|v| v.get("subwikis"))
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    arr.into_iter()
        .map(|entry| serde_json::from_value(entry).unwrap())
        .collect()
}

#[test]
fn create_list_rename_delete_subwiki_persists_metadata_and_disk_effects() {
    let temp = tempdir().unwrap();
    let main_root = temp.path().join("main");
    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();
    app.open_desktop_path(main_root.clone()).unwrap();

    let sub_root = main_root.join("areas").join("focus");
    let created = app.subwiki_add(sub_root.clone(), "Focus").unwrap();

    let list = app.subwiki_list().unwrap();
    assert_eq!(list.subwikis.len(), 1);
    assert_eq!(list.subwikis[0].id, created.id);
    assert_eq!(list.subwikis[0].name, "Focus");
    assert!(sub_root.exists());

    let renamed = app.subwiki_rename(&created.id, "Deep Focus").unwrap();
    assert_eq!(renamed.name, "Deep Focus");
    let info_subwikis = read_subwikis(&main_root);
    assert_eq!(info_subwikis.len(), 1);
    assert_eq!(info_subwikis[0].name, "Deep Focus");

    app.subwiki_delete(&created.id).unwrap();
    let after = app.subwiki_list().unwrap();
    assert!(after.subwikis.is_empty());
    assert!(!sub_root.exists());
    assert!(read_subwikis(&main_root).is_empty());
}

#[test]
fn switching_subwiki_changes_active_store_and_tiddler_visibility() {
    let temp = tempdir().unwrap();
    let main_root = temp.path().join("main");
    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();
    app.open_desktop_path(main_root.clone()).unwrap();

    app.put_tiddler(
        "MainOnly",
        field_map([("title", "MainOnly"), ("text", "main body")]),
    )
    .unwrap();
    let created = app
        .subwiki_add(main_root.join("subwiki-alpha"), "Alpha")
        .unwrap();
    app.subwiki_switch(Some(created.id.clone())).unwrap();
    app.put_tiddler(
        "SubOnly",
        field_map([("title", "SubOnly"), ("text", "sub body")]),
    )
    .unwrap();

    assert!(app.get_tiddler("SubOnly").is_ok());
    assert!(app.get_tiddler("MainOnly").is_err());
}

#[test]
fn switch_back_to_main_restores_main_store_visibility() {
    let temp = tempdir().unwrap();
    let main_root = temp.path().join("main");
    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();
    app.open_desktop_path(main_root.clone()).unwrap();

    app.put_tiddler(
        "MainOnly",
        field_map([("title", "MainOnly"), ("text", "main body")]),
    )
    .unwrap();
    let created = app
        .subwiki_add(main_root.join("subwiki-alpha"), "Alpha")
        .unwrap();
    app.subwiki_switch(Some(created.id.clone())).unwrap();
    app.put_tiddler(
        "SubOnly",
        field_map([("title", "SubOnly"), ("text", "sub body")]),
    )
    .unwrap();

    app.subwiki_switch(None).unwrap();
    assert!(app.get_tiddler("MainOnly").is_ok());
    assert!(app.get_tiddler("SubOnly").is_err());
}

#[test]
fn delete_active_subwiki_falls_back_to_main_and_removes_directory() {
    let temp = tempdir().unwrap();
    let main_root = temp.path().join("main");
    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();
    app.open_desktop_path(main_root.clone()).unwrap();

    app.put_tiddler(
        "MainOnly",
        field_map([("title", "MainOnly"), ("text", "main body")]),
    )
    .unwrap();
    let sub_root = main_root.join("subwiki-alpha");
    let created = app.subwiki_add(sub_root.clone(), "Alpha").unwrap();
    app.subwiki_switch(Some(created.id.clone())).unwrap();
    app.put_tiddler(
        "SubOnly",
        field_map([("title", "SubOnly"), ("text", "sub body")]),
    )
    .unwrap();

    app.subwiki_delete(&created.id).unwrap();
    assert!(!sub_root.exists());
    assert!(app.get_tiddler("MainOnly").is_ok());
    assert!(app.get_tiddler("SubOnly").is_err());
    let list = app.subwiki_list().unwrap();
    assert!(list.active_subwiki_id.is_none());
}

#[test]
fn configure_subwiki_renames_and_moves_folder() {
    let temp = tempdir().unwrap();
    let main_root = temp.path().join("main");
    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();
    app.open_desktop_path(main_root.clone()).unwrap();

    let old_root = main_root.join("areas").join("focus");
    let created = app.subwiki_add(old_root.clone(), "Focus").unwrap();
    fs::write(old_root.join("note.txt"), "hello").unwrap();

    let moved = app
        .subwiki_configure(
            &created.id,
            "Deep Focus",
            main_root.join("areas").join("deep-focus"),
        )
        .unwrap();
    assert_eq!(moved.name, "Deep Focus");
    assert_eq!(moved.path, "areas/deep-focus");
    assert!(!old_root.exists());
    assert!(main_root
        .join("areas")
        .join("deep-focus")
        .join("note.txt")
        .exists());

    let info_subwikis = read_subwikis(&main_root);
    assert_eq!(info_subwikis.len(), 1);
    assert_eq!(info_subwikis[0].name, "Deep Focus");
    assert_eq!(info_subwikis[0].path, "areas/deep-focus");
}

#[test]
fn configure_subwiki_rejects_path_outside_main_root() {
    let temp = tempdir().unwrap();
    let main_root = temp.path().join("main");
    let outside = temp.path().join("outside");
    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();
    app.open_desktop_path(main_root.clone()).unwrap();
    let created = app
        .subwiki_add(main_root.join("subwiki-alpha"), "Alpha")
        .unwrap();

    let error = app
        .subwiki_configure(&created.id, "Alpha", outside)
        .expect_err("configure should reject paths outside main root");
    assert!(error.contains("under the current main wiki root"));
}

#[test]
fn configure_subwiki_rejects_duplicate_path() {
    let temp = tempdir().unwrap();
    let main_root = temp.path().join("main");
    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();
    app.open_desktop_path(main_root.clone()).unwrap();
    let first = app.subwiki_add(main_root.join("alpha"), "Alpha").unwrap();
    let second = app.subwiki_add(main_root.join("beta"), "Beta").unwrap();

    let error = app
        .subwiki_configure(&second.id, "Beta", main_root.join("alpha"))
        .expect_err("configure should reject duplicate paths");
    assert!(error.contains("already configured as a subwiki"));
    let list = app.subwiki_list().unwrap();
    assert_eq!(list.subwikis.len(), 2);
    assert!(list.subwikis.iter().any(|entry| entry.id == first.id));
}

#[test]
fn configure_active_subwiki_path_keeps_store_usable() {
    let temp = tempdir().unwrap();
    let main_root = temp.path().join("main");
    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();
    app.open_desktop_path(main_root.clone()).unwrap();

    let old_root = main_root.join("alpha");
    let created = app.subwiki_add(old_root.clone(), "Alpha").unwrap();
    app.subwiki_switch(Some(created.id.clone())).unwrap();
    app.put_tiddler(
        "SubOnly",
        field_map([("title", "SubOnly"), ("text", "sub body")]),
    )
    .unwrap();

    let updated = app
        .subwiki_configure(&created.id, "Alpha 2", main_root.join("alpha-moved"))
        .unwrap();
    assert_eq!(updated.path, "alpha-moved");
    assert!(!old_root.exists());
    assert!(main_root.join("alpha-moved").exists());
    assert!(app.get_tiddler("SubOnly").is_ok());
}
