use std::fs;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tempfile::TempDir;

use super::event::{EventData, When};
use super::local::WikiSide;
use super::round::run_round;
use super::round_tests::{event, Cloud};
use super::sides::{LocalSide, Report};
use super::store::{add_calendar, allow_sends, init_schema, remove_calendar, Calendar};
use crate::app_core::{AppCore, PlatformMode};
use crate::{history, CoreLock, TwFields};

fn tea() -> EventData {
    EventData {
        title: "Tea".into(),
        when: When {
            start: "2026-06-01T10:00:00Z".into(),
            end: "2026-06-01T11:00:00Z".into(),
            ..When::default()
        },
        ..EventData::default()
    }
}

pub(super) struct App {
    pub core: CoreLock,
    pub calendar: Calendar,
    _dir: TempDir,
}

/// The app with one wiki open and one calendar linked to it. `marker` makes the folder a vault or
/// a graph.
pub(super) fn app(marker: Option<&str>) -> App {
    let dir = tempfile::tempdir().unwrap();
    let wiki = dir.path().join("wiki");
    fs::create_dir_all(marker.map_or(wiki.clone(), |marker| wiki.join(marker))).unwrap();
    let mut core = AppCore::new(dir.path().join("data"), PlatformMode::Desktop).unwrap();
    core.open_desktop_path_for_window(wiki, "main").unwrap();
    let store = core.wiki_store_for_invocation("main").unwrap();
    let mut calendar = Calendar {
        wiki_root: store.wiki_root().display().to_string(),
        account_id: "one".into(),
        remote_id: "work@example.com".into(),
        name: "Work".into(),
        writable: true,
        ..Default::default()
    };
    let connection = core.connection().unwrap();
    init_schema(&connection).unwrap();
    calendar.id = add_calendar(&connection, &calendar).unwrap();
    allow_sends(&connection, calendar.id).unwrap();
    App {
        core: CoreLock(Mutex::new(core)),
        calendar,
        _dir: dir,
    }
}

impl App {
    fn side(&self) -> WikiSide<'_> {
        WikiSide {
            core: &self.core,
            wiki_root: &self.calendar.wiki_root,
            calendar_id: self.calendar.id,
            changed: AtomicBool::default(),
        }
    }
    fn round(&self, cloud: &Cloud) -> (Report, bool) {
        let side = self.side();
        let report = run_round(&side, cloud, &self.calendar, None).unwrap();
        (report, side.changed.into_inner())
    }
    fn reopen(&self) {
        let mut core = self.core.lock().unwrap();
        core.reload_and_record_external_edits("main").unwrap();
    }
    pub fn note(&self, title: &str) -> Option<TwFields> {
        let core = self.core.lock().unwrap();
        let store = core.wiki_store_for_invocation("main").unwrap();
        store.get_tiddler(title).ok()
    }
    pub fn add(&self, title: &str) {
        let note = event(title).new_note("lunch@tiddly.local", "Work");
        let mut core = self.core.lock().unwrap();
        let store = core.wiki_store_for_invocation_mut("main").unwrap();
        store.save_tiddler(title, note).unwrap();
    }
    fn edit(&self, title: &str, name: &str, value: &str) {
        let mut fields = self.note(title).unwrap();
        fields.insert(name.into(), value.into());
        let mut core = self.core.lock().unwrap();
        let store = core.wiki_store_for_invocation_mut("main").unwrap();
        store.save_tiddler(title, fields).unwrap();
    }
}

#[test]
fn an_event_survives_its_file_in_every_kind_of_wiki() {
    let event = EventData {
        title: "Tea: with <<cake>>".into(),
        when: When {
            time_zone: "Europe/Berlin".into(),
            rrule: "FREQ=WEEKLY;BYDAY=MO".into(),
            ..tea().when
        },
        location: "Room 4, \"north\"".into(),
        description: "# Plan\n\n- one\n- two".into(),
        status: "TENTATIVE".into(),
    };
    for marker in [None, Some(".obsidian"), Some("logseq")] {
        let app = app(marker);
        let cloud = Cloud::default();
        cloud.put("1", event.clone());
        assert_eq!(app.round(&cloud).0.pulled, 1, "{marker:?}");
        app.reopen();
        assert_eq!(app.round(&cloud), (Report::default(), false), "{marker:?}");
        assert_eq!(cloud.events()["1"].data, event);
    }
}

#[test]
fn a_change_from_the_calendar_is_kept_in_the_version_history() {
    let app = app(None);
    let cloud = Cloud::default();
    cloud.put("1", tea());
    assert!(app.round(&cloud).1);
    cloud.put(
        "1",
        EventData {
            location: "Garden".into(),
            ..tea()
        },
    );
    app.round(&cloud);
    assert_eq!(app.note("Tea").unwrap()["calendar-location"], "Garden");
    let connection = app.core.lock().unwrap().connection().unwrap();
    let versions = history::list_versions(&connection, &app.calendar.wiki_root, "Tea").unwrap();
    assert_eq!(versions.len(), 2);

    app.edit("Tea", "calendar-location", "Roof");
    let count = || history::list_versions(&connection, &app.calendar.wiki_root, "Tea");
    let before = count().unwrap().len();
    assert_eq!(app.round(&cloud).0.pushed, 1);
    // Sending an edit makes no version of its own.
    assert_eq!(count().unwrap().len(), before);
    assert_eq!(cloud.events()["1"].data.location, "Roof");
}

#[test]
fn a_round_stops_once_its_calendar_is_unlinked() {
    let app = app(None);
    let connection = app.core.lock().unwrap().connection().unwrap();
    remove_calendar(&connection, app.calendar.id).unwrap();
    let side = app.side();
    let result = side.step(&mut |_, _| panic!("the wiki must stay as it is"));
    assert!(result.unwrap_err().contains("not linked"));
    assert!(!side.changed.load(Ordering::Relaxed));
}
