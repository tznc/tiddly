use super::round::run_round;
use super::round_tests::*;
use super::sides::*;

#[test]
fn a_new_note_becomes_an_event_once() {
    let (device, cloud) = (device(), Cloud::default());
    device.add("Lunch");
    assert_eq!(device.sync(&cloud).pushed, 1);
    assert_eq!(device.sync(&cloud), Report::default());
    let events = cloud.events();
    assert_eq!(events.len(), 1);
    let event = events.values().next().unwrap();
    assert_eq!(event.data.title, "Lunch");
    assert_eq!(device.field("Lunch", "calendar-uid"), event.uid);
}

#[test]
fn edits_on_both_sides_are_joined() {
    let (device, cloud) = synced();
    device.edit("Standup", "calendar-location", "Room 5");
    cloud.edit("1", |event| event.description = "Bring notes".into());
    device.sync(&cloud);
    assert_eq!(cloud.events()["1"].data.location, "Room 5");
    assert_eq!(cloud.events()["1"].data.description, "Bring notes");
    assert_eq!(device.field("Standup", "text"), "Bring notes");
    assert_eq!(device.sync(&cloud), Report::default());
}

#[test]
fn a_second_event_with_the_same_name_keeps_its_name_in_the_calendar() {
    let (device, cloud) = synced();
    cloud.put("2", event("Standup"));
    assert_eq!(device.sync(&cloud).pushed, 0);
    assert_eq!(device.titles(), ["Standup", "Standup (2)"]);
    device.edit("Standup (2)", "calendar-location", "Room 5");
    device.sync(&cloud);
    assert_eq!(cloud.events()["2"].data.title, "Standup");
    assert_eq!(cloud.events()["2"].data.location, "Room 5");
}

#[test]
fn an_edit_survives_a_deletion_on_the_other_side() {
    let (device, cloud) = synced();
    device.wiki.borrow_mut().0.clear();
    cloud.edit("1", |event| event.location = "Room 5".into());
    device.sync(&cloud);
    assert_eq!(device.titles(), ["Standup"]);

    let (device, cloud) = synced();
    device.edit("Standup", "calendar-location", "Room 5");
    cloud.remove("1");
    device.sync(&cloud);
    assert_eq!(device.titles(), ["Standup"]);
    assert_eq!(
        cloud.events().values().next().unwrap().data.location,
        "Room 5"
    );
}

#[test]
fn many_deletions_wait_for_the_user() {
    let (device, cloud) = (device(), Cloud::default());
    for id in 0..6 {
        cloud.put(&id.to_string(), event(&format!("Event {id}")));
    }
    device.sync(&cloud);
    device.wiki.borrow_mut().0.clear();
    let round = |allow| run_round(&device, &cloud, &device.calendar, allow);
    assert_eq!(
        round(None),
        Err(RoundError::Question(Question {
            count: 6,
            ask: Ask::DeleteEvents
        }))
    );
    assert_eq!(cloud.events().len(), 6);
    assert_eq!(
        round(Some(Question {
            count: 6,
            ask: Ask::DeleteEvents
        }))
        .unwrap()
        .pushed,
        6
    );
    assert!(cloud.events().is_empty());
}

#[test]
fn a_note_of_another_calendar_stays_in_the_wiki() {
    let (device, cloud) = (device(), Cloud::default());
    device.add("Secret");
    device.edit("Secret", "calendar-source", "Private");
    assert_eq!(device.sync(&cloud), Report::default());
    assert!(cloud.events().is_empty());
}

#[test]
fn a_read_only_calendar_is_never_written() {
    let (mut device, cloud) = synced();
    device.calendar.writable = false;
    device.edit("Standup", "calendar-location", "Room 5");
    device.add("Lunch");
    assert_eq!(device.sync(&cloud).pushed, 0);
    assert_eq!(cloud.events().len(), 1);
}

#[test]
fn a_refused_event_is_reported_and_does_not_stop_the_round() {
    let (device, cloud) = synced();
    cloud.refuse.set(true);
    device.add("Lunch");
    device.edit("Standup", "calendar-location", "Room 5");
    let report = device.sync(&cloud);
    assert_eq!(report.problems, ["Lunch: no"]);
    assert_eq!(cloud.events()["1"].data.location, "Room 5");
}

#[test]
fn two_devices_with_the_same_new_note_make_one_event() {
    let (laptop, desktop, cloud) = (device(), device(), Cloud::default());
    laptop.add("Lunch");
    desktop.add("Lunch");
    laptop.sync(&cloud);
    desktop.sync(&cloud);
    assert_eq!(cloud.events().len(), 1);
    assert_eq!(desktop.titles(), ["Lunch"]);
}

#[test]
fn an_event_deleted_in_the_wiki_leaves_the_calendar() {
    let (device, cloud) = synced();
    device.wiki.borrow_mut().0.clear();
    device.sync(&cloud);
    assert!(cloud.events().is_empty());
}

#[test]
fn an_old_note_that_no_event_matches_is_not_sent() {
    // After a calendar is linked again, events from before the import still have their notes.
    let (cloud, device) = (Cloud::default(), device());
    device.add("Standup");
    device.edit("Standup", "calendar-start", "2020-01-06T09:00:00Z");
    device.edit("Standup", "calendar-end", "2020-01-06T09:15:00Z");
    assert_eq!(device.sync(&cloud), Report::default());

    device.edit(
        "Standup",
        "calendar-rrule",
        "FREQ=DAILY;UNTIL=20200301T000000Z",
    );
    assert_eq!(device.sync(&cloud), Report::default());

    device.edit("Standup", "calendar-rrule", "FREQ=DAILY");
    assert_eq!(device.sync(&cloud).pushed, 1);
}
