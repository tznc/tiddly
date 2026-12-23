use std::{fs, path::Path};

use tempfile::tempdir;
use tiddly_lib::{AppCore, PlatformMode, TwFields};

fn field_map<const N: usize>(pairs: [(&str, &str); N]) -> TwFields {
    pairs
        .into_iter()
        .map(|(name, value)| (name.to_string(), value.to_string()))
        .collect()
}

#[test]
fn desktop_without_last_selection_starts_in_onboarding() {
    let temp = tempdir().unwrap();
    let app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();
    let state = app.shared_app_state(true).unwrap();

    assert_eq!(state.platform, "desktop");
    assert!(state.theme_enabled);
    assert_eq!(state.data_root, temp.path().display().to_string());
    assert!(state.onboarding);
    assert!(state.current_wiki.is_none());
    assert!(state.recent_wikis.is_empty());
}

#[test]
fn opening_a_desktop_folder_provisions_wiki_and_persists_selection() {
    let temp = tempdir().unwrap();
    let wiki_root = temp.path().join("client-wiki");
    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();

    app.open_desktop_path(wiki_root.clone()).unwrap();
    let state = app.shared_app_state(true).unwrap();
    let canonical_root = fs::canonicalize(&wiki_root).unwrap();

    assert!(!state.onboarding);
    assert_eq!(
        state.current_wiki.as_ref().unwrap().root_path,
        canonical_root.display().to_string()
    );
    assert!(wiki_root.join("tiddlers").exists());
    assert!(wiki_root.join("tiddlywiki.info").exists());
    assert!(temp.path().join("tiddly.db").exists());
}

#[test]
fn desktop_reopens_the_last_selected_wiki() {
    let temp = tempdir().unwrap();
    let wiki_root = temp.path().join("client-wiki");

    let mut first = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();
    first.open_desktop_path(wiki_root.clone()).unwrap();
    let canonical_root = fs::canonicalize(&wiki_root).unwrap();

    let second = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();
    let state = second.shared_app_state(true).unwrap();

    assert_eq!(
        state.current_wiki.as_ref().unwrap().root_path,
        canonical_root.display().to_string()
    );
    assert!(!state.onboarding);
}

#[test]
fn desktop_recent_wikis_are_capped_and_sorted_newest_first() {
    let temp = tempdir().unwrap();
    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();

    for index in 0..12 {
        app.open_desktop_path(temp.path().join(format!("wiki-{index}")))
            .unwrap();
    }

    let state = app.shared_app_state(true).unwrap();
    assert!(state.recent_wikis[0].display_name.starts_with("wiki-11"));
    assert!(state.recent_wikis[9].display_name.starts_with("wiki-2"));
}

#[test]
fn mobile_first_startup_provisions_a_default_wiki() {
    let temp = tempdir().unwrap();
    let app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Mobile).unwrap();
    let state = app.shared_app_state(true).unwrap();

    assert_eq!(state.platform, "mobile");
    assert!(!state.onboarding);
    assert_eq!(state.mobile_wikis.len(), 1);
    assert!(Path::new(&state.current_wiki.as_ref().unwrap().root_path).exists());
    assert!(temp.path().join("wikis").exists());
}

#[test]
fn creating_and_switching_mobile_wikis_updates_the_active_store() {
    let temp = tempdir().unwrap();
    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Mobile).unwrap();
    let initial_root = app
        .shared_app_state(true)
        .unwrap()
        .current_wiki
        .unwrap()
        .root_path;

    app.create_mobile_wiki("Travel Notes").unwrap();
    let created_state = app.shared_app_state(true).unwrap();
    let created_root = created_state
        .current_wiki
        .as_ref()
        .unwrap()
        .root_path
        .clone();
    assert!(Path::new(&created_root).exists());
    assert_ne!(created_root, initial_root);

    let first_id = created_state
        .mobile_wikis
        .iter()
        .find(|wiki| wiki.root_path == initial_root)
        .unwrap()
        .id
        .clone();
    app.switch_wiki(&first_id).unwrap();
    app.put_tiddler(
        "TripPlan",
        field_map([("title", "TripPlan"), ("text", "Pack notebooks")]),
    )
    .unwrap();

    assert!(fs::read_dir(Path::new(&initial_root).join("tiddlers"))
        .unwrap()
        .any(|entry| entry
            .unwrap()
            .file_name()
            .to_string_lossy()
            .contains("TripPlan")));
    assert!(!fs::read_dir(Path::new(&created_root).join("tiddlers"))
        .unwrap()
        .any(|entry| entry
            .unwrap()
            .file_name()
            .to_string_lossy()
            .contains("TripPlan")));
}

#[test]
fn opening_and_switching_desktop_wikis_saves_tiddler_under_tmp_wiki_folder() {
    let temp = tempdir().unwrap();
    let wiki_a = temp.path().join("wiki-a");
    let wiki_b = temp.path().join("wiki-b");
    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();

    app.open_desktop_path(wiki_a.clone()).unwrap();
    let root_a = fs::canonicalize(&wiki_a).unwrap();

    app.open_desktop_path(wiki_b.clone()).unwrap();
    let created_state = app.shared_app_state(true).unwrap();
    let root_b = fs::canonicalize(&wiki_b).unwrap();
    assert!(root_b.exists());
    assert_ne!(root_a, root_b);

    let first_id = created_state
        .recent_wikis
        .iter()
        .find(|wiki| wiki.root_path == root_a.display().to_string())
        .unwrap()
        .id
        .clone();
    app.switch_wiki(&first_id).unwrap();
    app.put_tiddler(
        "TripPlan",
        field_map([("title", "TripPlan"), ("text", "Pack notebooks")]),
    )
    .unwrap();

    let tiddler_path = wiki_a.join("tiddlers").join("TripPlan.tid");
    assert!(
        tiddler_path.exists(),
        "expected TripPlan.tid under the tmp wiki directory"
    );
    assert!(
        tiddler_path.starts_with(temp.path()),
        "saved tiddler must be inside the tmp directory"
    );
    assert!(!wiki_b.join("tiddlers").join("TripPlan.tid").exists());
}

#[test]
fn reload_active_wiki_from_disk_picks_up_external_tid_edits() {
    let temp = tempdir().unwrap();
    let wiki_root = temp.path().join("reload-wiki");
    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();

    app.open_desktop_path(wiki_root.clone()).unwrap();

    let external_tid = wiki_root.join("tiddlers").join("OutsideEdit.tid");
    fs::write(
        &external_tid,
        concat!(
            "title: OutsideEdit\n",
            "type: text/vnd.tiddlywiki\n",
            "revision: 99\n",
            "created: 20200101120000000\n",
            "modified: 20200101120000000\n",
            "tags: \n",
            "\n",
            "From filesystem.\n",
        ),
    )
    .unwrap();

    app.reload_active_wiki_from_disk().unwrap();

    let fields = app.get_tiddler("OutsideEdit").unwrap();
    assert_eq!(
        fields.get("text").map(|s| s.as_str()),
        Some("From filesystem.\n")
    );
}

#[test]
fn empty_wiki_folder_seeds_getting_started_and_system_tiddlers() {
    let temp = tempdir().unwrap();
    let wiki_root = temp.path().join("fresh-wiki");
    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();

    app.open_desktop_path(wiki_root.clone()).unwrap();

    let tiddlers_dir = wiki_root.join("tiddlers");
    let seeded: Vec<String> = fs::read_dir(&tiddlers_dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .collect();

    assert!(
        seeded.iter().any(|f| f == "GettingStarted.tid"),
        "GettingStarted.tid missing: {seeded:?}"
    );
    assert!(
        seeded.iter().any(|f| f == "$__StoryList.tid"),
        "$__StoryList.tid missing: {seeded:?}"
    );
    assert!(
        seeded.iter().any(|f| f == "$__DefaultTiddlers.tid"),
        "$__DefaultTiddlers.tid missing: {seeded:?}"
    );
    assert!(
        seeded.iter().any(|f| f == "$__SiteTitle.tid"),
        "$__SiteTitle.tid missing: {seeded:?}"
    );
    assert!(
        seeded.iter().any(|f| f == "$__HistoryList.tid"),
        "$__HistoryList.tid missing: {seeded:?}"
    );
}

#[test]
fn non_empty_wiki_folder_existing_story_list_is_not_overwritten_on_open() {
    let temp = tempdir().unwrap();
    let wiki_root = temp.path().join("existing-wiki");
    let tiddlers_dir = wiki_root.join("tiddlers");
    fs::create_dir_all(&tiddlers_dir).unwrap();

    // Pre-write a $:/StoryList with custom content.
    let story_list_path = tiddlers_dir.join("$__StoryList.tid");
    fs::write(
        &story_list_path,
        concat!(
            "title: $:/StoryList\n",
            "list: [[MyNote]] [[AnotherNote]]\n",
            "\n",
        ),
    )
    .unwrap();

    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();
    app.open_desktop_path(wiki_root.clone()).unwrap();

    let contents = fs::read_to_string(&story_list_path).unwrap();
    assert!(
        contents.contains("[[MyNote]] [[AnotherNote]]"),
        "existing $:/StoryList was overwritten: {contents}"
    );
}

#[test]
fn reload_from_disk_does_not_overwrite_existing_state_tiddlers() {
    let temp = tempdir().unwrap();
    let wiki_root = temp.path().join("reload-state-wiki");
    let mut app = AppCore::new(temp.path().to_path_buf(), PlatformMode::Desktop).unwrap();

    // Open fresh wiki — seeds $:/StoryList = [[GettingStarted]].
    app.open_desktop_path(wiki_root.clone()).unwrap();

    // Externally rewrite $:/StoryList on disk to reflect user edits.
    let story_list_path = wiki_root.join("tiddlers").join("$__StoryList.tid");
    fs::write(
        &story_list_path,
        concat!(
            "title: $:/StoryList\n",
            "list: [[UserNote]] [[AnotherNote]]\n",
            "\n",
        ),
    )
    .unwrap();

    // reload_from_disk must pick up the new value, not re-seed.
    app.reload_active_wiki_from_disk().unwrap();

    let fields = app.get_tiddler("$:/StoryList").unwrap();
    assert_eq!(
        fields.get("list").map(|s| s.as_str()),
        Some("[[UserNote]] [[AnotherNote]]"),
        "reload_from_disk overwrote $:/StoryList"
    );
}
