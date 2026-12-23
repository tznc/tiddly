use std::collections::BTreeMap;
use std::fs;

use serde::Deserialize;
use tempfile::tempdir;

use super::*;
use crate::app_core::WikiStore;

const ROAM: &str = include_str!("../../../tests/fixtures/org/roam.org");
const DENOTE: &str =
    include_str!("../../../tests/fixtures/org/20220610T043241--project-plan__work_planning.org");
const TODO_STATE: &str = include_str!("../../../tests/fixtures/org/todo_state.json");

#[derive(Deserialize)]
struct Case {
    name: String,
    fields: BTreeMap<String, String>,
    next: String,
    now: String,
    patch: BTreeMap<String, Option<String>>,
}

#[test]
fn todo_state_matches_the_shared_fixture() {
    let seq = TodoSequence::parse("TODO NEXT WAIT | DONE CANCELLED");
    let cases: Vec<Case> = serde_json::from_str(TODO_STATE).unwrap();
    for case in cases {
        assert_eq!(
            apply_todo_state(&case.fields, &case.next, &seq, &case.now),
            case.patch,
            "{}",
            case.name
        );
    }
}

#[test]
fn headings_become_items() {
    let items = items("Gardening", ROAM);
    assert_eq!(items.len(), 3);
    let roses = &items[0];
    assert_eq!(roses.file, "Gardening");
    assert_eq!(roses.path, ["Prune the roses"]);
    assert_eq!(roses.todo.as_deref(), Some("TODO"));
    assert!(!roses.done);
    assert_eq!(roses.priority.as_deref(), Some("B"));
    assert_eq!(roses.scheduled.as_deref(), Some("2026-12-20T09:00 +1w"));
    assert_eq!(
        roses.id.as_deref(),
        Some("0c1d2e3f-4a5b-6c7d-8e9f-a0b1c2d3e4f5")
    );
    assert_eq!(roses.tags, ["garden"]);
    assert_eq!(&ROAM[roses.start..roses.start + 6], "* TODO");
    assert!(items[1].done);
    assert_eq!(items[1].closed.as_deref(), Some("2026-12-01T10:15"));
    assert_eq!(items[2].path, ["Order seeds", "Notes"]);
    let denote = super::items("Project plan", DENOTE);
    assert_eq!(denote[0].deadline.as_deref(), Some("2026-12-24 -2d"));
    assert!(
        denote[2].done,
        "CANCELLED is done in the file's own sequence"
    );
}

fn update(heading: &str, start: usize) -> OrgItemUpdate {
    let now = "2026-12-18T10:00".into();
    OrgItemUpdate {
        start,
        heading: heading.into(),
        now,
        ..OrgItemUpdate::default()
    }
}

#[test]
fn marking_a_repeating_item_done_advances_it() {
    let start = ROAM.find("* TODO [#B]").unwrap();
    let out = update_text(
        ROAM,
        &OrgItemUpdate {
            todo: Some("DONE".into()),
            ..update("Prune the roses", start)
        },
    );
    let expected = ROAM
        .replace("<2026-12-20 Sun 09:00 +1w>", "<2026-12-27 Sun 09:00 +1w>")
        .replace("[2026-12-13 Sun 09:12]", "[2026-12-18 Fri 10:00]");
    assert_eq!(out.unwrap(), expected);
}

#[test]
fn marking_a_plain_item_done_stamps_closed_and_reopening_clears_it() {
    let start = DENOTE.find("* NEXT").unwrap();
    let done = update_text(
        DENOTE,
        &OrgItemUpdate {
            todo: Some("DONE".into()),
            ..update("Draft the outline", start)
        },
    );
    let done = done.unwrap();
    let expected = DENOTE.replace("* NEXT Draft", "* DONE Draft").replace(
        "SCHEDULED: <2026-12-21 Mon>\n",
        "SCHEDULED: <2026-12-21 Mon> CLOSED: [2026-12-18 Fri 10:00]\n",
    );
    assert_eq!(done, expected);
    let reopened = update_text(
        &done,
        &OrgItemUpdate {
            todo: Some("NEXT".into()),
            ..update("Draft the outline", start)
        },
    );
    assert_eq!(reopened.unwrap(), DENOTE);
}

#[test]
fn priority_and_planning_updates_patch_the_heading() {
    let start = DENOTE.find("* WAIT").unwrap();
    let change = OrgItemUpdate {
        priority: Some("A".into()),
        scheduled: Some("2026-12-22T14:00".into()),
        ..update("Review with team", start)
    };
    let out = update_text(DENOTE, &change).unwrap();
    let expected = DENOTE.replace(
        "* WAIT Review with team :meeting:\n",
        "* WAIT [#A] Review with team :meeting:\nSCHEDULED: <2026-12-22 Tue 14:00>\n",
    );
    assert_eq!(out, expected);
    let cleared = OrgItemUpdate {
        priority: Some(String::new()),
        scheduled: Some(String::new()),
        ..update("Review with team", start)
    };
    assert_eq!(update_text(&out, &cleared).unwrap(), DENOTE);
}

#[test]
fn updates_reject_unknown_keywords_and_moved_headings() {
    let start = DENOTE.find("* WAIT").unwrap();
    assert!(update_text(
        DENOTE,
        &OrgItemUpdate {
            todo: Some("LATER".into()),
            ..update("Review with team", start)
        }
    )
    .is_err());
    assert!(update_text(
        DENOTE,
        &OrgItemUpdate {
            todo: Some("DONE".into()),
            ..update("Gone", start)
        }
    )
    .is_err());
    // A heading found by title alone still updates after earlier text moved it.
    let ok = update_text(
        DENOTE,
        &OrgItemUpdate {
            todo: Some("DONE".into()),
            ..update("Review with team", 3)
        },
    );
    assert!(ok.unwrap().contains("* DONE Review with team"));
}

#[test]
fn the_store_lists_and_updates_org_items() {
    let temp = tempdir().unwrap();
    let dir = temp.path().join("wiki/tiddlers");
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("roam.org"), ROAM).unwrap();
    fs::write(dir.join("note.tid"), "title: Note\n\n* TODO not org\n").unwrap();
    let mut store = WikiStore::new(temp.path().join("wiki")).unwrap();
    let items = store.org_items();
    assert_eq!(items.len(), 3);

    // An edit made in Emacs after loading is kept: the update applies to the file on disk.
    let external = format!("{ROAM}* TODO Added in Emacs\n");
    fs::write(dir.join("roam.org"), &external).unwrap();
    let change = OrgItemUpdate {
        file: "Gardening".into(),
        priority: Some("A".into()),
        ..update("Prune the roses", items[0].start)
    };
    let item = store.org_item_update(&change).unwrap();
    assert_eq!(item.priority.as_deref(), Some("A"));
    assert_eq!(
        fs::read_to_string(dir.join("roam.org")).unwrap(),
        external.replace("[#B]", "[#A]")
    );
    assert_eq!(store.org_items().len(), 4);
    assert!(store
        .org_item_update(&OrgItemUpdate {
            file: "Note".into(),
            ..change
        })
        .is_err());
}
