//! Which notes of the wiki go to a calendar that was just linked.

use super::round::{is_past, run_round};
use super::round_tests::*;
use super::sides::*;
use super::store;

#[test]
fn notes_from_before_the_link_wait_for_the_user() {
    let (device, cloud) = (just_linked("work"), Cloud::default());
    cloud.put("1", event("Standup"));
    device.add("Lunch");
    let question = Question {
        ask: Ask::SendNotes,
        count: 1,
    };
    let round = |agreed| run_round(&device, &cloud, &device.calendar, agreed);
    assert_eq!(round(None), Err(RoundError::Question(question)));
    assert_eq!(device.titles(), ["Lunch", "Standup"]);
    assert_eq!(cloud.events().len(), 1);

    // Edits of linked events do not wait.
    device.edit("Standup", "calendar-location", "Room 5");
    assert!(round(None).is_err());
    assert_eq!(cloud.events()["1"].data.location, "Room 5");

    assert_eq!(round(Some(question)).unwrap().pushed, 1);
    device.add("Tea");
    device.edit("Tea", "calendar-uid", "tea@tiddly.local");
    assert_eq!(device.sync(&cloud).pushed, 1);
}

#[test]
fn a_note_written_after_an_empty_first_round_is_sent_at_once() {
    let (device, cloud) = (just_linked("work"), Cloud::default());
    device.sync(&cloud);
    device.add("Lunch");
    assert_eq!(device.sync(&cloud).pushed, 1);
}

#[test]
fn notes_of_another_calendar_with_the_same_name_are_never_sent() {
    let (old, cloud) = synced();
    cloud.put("2", event("Review"));
    old.sync(&cloud);
    let (new, family) = (just_linked("family"), Cloud::default());
    new.wiki.borrow_mut().0 = old.wiki.borrow().0.clone();
    let report = new.sync(&family);
    assert_eq!(report.pushed, 0);
    assert_eq!(report.problems.len(), 1);
    assert!(report.problems[0].starts_with("2 event notes"));
    assert!(family.events().is_empty());

    // The user can still move one.
    new.edit("Review", "calendar-link", "");
    let question = Question {
        ask: Ask::SendNotes,
        count: 1,
    };
    let _ = run_round(&new, &family, &new.calendar, Some(question));
    assert_eq!(family.events().len(), 1);
}

#[test]
fn an_event_deleted_while_its_calendar_was_not_linked_stays_deleted() {
    let (before, _) = synced();
    let again = just_linked("work");
    again.wiki.borrow_mut().0 = before.wiki.borrow().0.clone();
    let cloud = Cloud::default();
    assert_eq!(again.sync(&cloud), Report::default());
    assert!(cloud.events().is_empty());
}

#[test]
fn a_read_only_calendar_never_asks_to_delete_its_events() {
    let (mut device, cloud) = (device(), Cloud::default());
    (0..6).for_each(|id| drop(cloud.put(&id.to_string(), event(&format!("Event {id}")))));
    device.sync(&cloud);
    device.calendar.writable = false;
    device.wiki.borrow_mut().0.clear();
    assert_eq!(device.sync(&cloud), Report::default());
}

#[test]
fn a_series_that_ran_out_is_past() {
    let past = |start: &str, rrule: &str| {
        let mut series = event("Course");
        series.when.start = format!("{start}T09:00:00Z");
        series.when.end = format!("{start}T10:00:00Z");
        series.when.rrule = rrule.into();
        is_past(&series)
    };
    assert!(past("2015-01-05", "FREQ=WEEKLY;COUNT=10"));
    assert!(past("2015-01-05", "FREQ=DAILY;INTERVAL=2;COUNT=10"));
    assert!(!past("2015-01-05", "FREQ=WEEKLY;COUNT=5000"));
    assert!(!past("2015-01-05", "FREQ=WEEKLY"));
    assert!(!past("2099-01-05", "FREQ=WEEKLY;COUNT=10"));
}

#[test]
fn a_note_can_move_between_two_linked_calendars() {
    let (device, work) = synced();
    let mut home = device.calendar.clone();
    home.remote_id = "home".into();
    home.name = "Home".into();
    home.id = store::add_calendar(&device.db, &home).unwrap();
    store::allow_sends(&device.db, home.id).unwrap();
    let cloud = Cloud::default();
    device.edit("Standup", "calendar-source", "Home");
    assert_eq!(run_round(&device, &cloud, &home, None).unwrap().pushed, 1);
    device.sync(&work);
    assert_eq!((work.events().len(), cloud.events().len()), (0, 1));
    assert_eq!(
        run_round(&device, &cloud, &home, None),
        Ok(Report::default())
    );
}
