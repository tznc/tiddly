//! Which note belongs to which event, when notes and events move, copy or change names.

use super::deletes_tests::Meanwhile;
use super::round::run_round;
use super::round_tests::*;
use super::sides::*;

fn rename(device: &Device, from: &str, to: &str) {
    let mut wiki = device.wiki.borrow_mut();
    let note = wiki.0.remove(from).unwrap();
    wiki.0.insert(to.into(), note);
}

fn copy(device: &Device, from: &str, to: &str) {
    let mut wiki = device.wiki.borrow_mut();
    let note = wiki.0[from].clone();
    wiki.0.insert(to.into(), note);
}

/// A second computer that has the same notes but has never synced the calendar.
fn second(first: &Device) -> Device {
    let second = device();
    second.wiki.borrow_mut().0 = first.wiki.borrow().0.clone();
    second
}

fn titles(cloud: &Cloud) -> Vec<String> {
    let events = cloud.events().into_values();
    let mut titles: Vec<String> = events.map(|event| event.data.title).collect();
    titles.sort();
    titles
}

#[test]
fn an_event_that_gets_a_new_id_keeps_its_note() {
    for gone_first in [true, false] {
        let (device, cloud) = synced();
        device.edit("Standup", "tags", "CalendarEvent Urgent");
        let moved = RemoteEvent {
            id: "9".into(),
            ..cloud.events()["1"].clone()
        };
        let mut changes = [Change::Gone("1".into()), Change::Saved(Box::new(moved))];
        if !gone_first {
            changes.reverse();
        }
        cloud.log.borrow_mut().extend(changes);
        device.sync(&cloud);
        assert_eq!(device.titles(), ["Standup"]);
        assert_eq!(device.field("Standup", "tags"), "CalendarEvent Urgent");
        assert_eq!(device.sync(&cloud), Report::default());
        assert_eq!(cloud.events().len(), 1);
    }
}

#[test]
fn an_event_without_a_uid_does_not_take_over_a_note_without_one() {
    let (device, cloud) = (device(), Cloud::default());
    device.add("Groceries");
    device.edit("Groceries", "calendar-uid", "");
    let mut dentist = cloud.put("1", event("Dentist"));
    dentist.uid.clear();
    cloud.log.replace(vec![Change::Saved(Box::new(dentist))]);
    device.sync(&cloud);
    assert_eq!(device.titles(), ["Dentist", "Groceries"]);
    assert_eq!(titles(&cloud), ["Dentist", "Groceries"]);
    let other = second(&device);
    other.sync(&cloud);
    assert_eq!(other.titles(), ["Dentist", "Groceries"]);
}

#[test]
fn a_renamed_note_renames_its_event_whatever_else_changed() {
    let (device, cloud) = synced();
    rename(&device, "Standup", "Daily");
    cloud.edit("1", |event| event.location = "Room 5".into());
    device.sync(&cloud);
    device.sync(&cloud);
    assert_eq!(titles(&cloud), ["Daily"]);
    assert_eq!(device.field("Daily", "calendar-location"), "Room 5");
}

#[test]
fn a_note_renamed_while_it_is_sent_renames_its_event_in_the_next_round() {
    let (device, cloud) = synced();
    device.edit("Standup", "calendar-location", "Room 5");
    let slow = Meanwhile(&cloud, &|request| {
        if request == "write" {
            rename(&device, "Standup", "Daily");
        }
    });
    run_round(&device, &slow, &device.calendar, None).unwrap();
    device.sync(&cloud);
    assert_eq!(
        (device.titles(), titles(&cloud)),
        (vec!["Daily".into()], vec!["Daily".into()])
    );

    let (device, cloud) = (device_with(&["Lunch", "Tea"]), Cloud::default());
    let slow = Meanwhile(&cloud, &|request| {
        if request == "write" && device.titles().contains(&"Lunch".into()) {
            rename(&device, "Lunch", "Brunch");
        }
    });
    run_round(&device, &slow, &device.calendar, None).unwrap();
    device.sync(&cloud);
    assert_eq!(titles(&cloud), ["Brunch", "Tea"]);
    assert_eq!(device.titles(), ["Brunch", "Tea"]);
}

/// Notes written by hand: they have no uid.
fn device_with(titles: &[&str]) -> Device {
    let device = device();
    for title in titles {
        device.add(title);
        device.edit(title, "calendar-uid", "");
    }
    device
}

#[test]
fn a_numbered_title_stays_on_a_second_computer() {
    let (first, cloud) = synced();
    cloud.put("2", event("Standup"));
    cloud.put("3", event("Team  lunch"));
    first.sync(&cloud);
    let other = second(&first);
    other.sync(&cloud);
    assert_eq!(other.titles(), ["Standup", "Standup (2)", "Team lunch"]);
    assert_eq!(other.sync(&cloud), Report::default());
    assert_eq!(titles(&cloud), ["Standup", "Standup", "Team  lunch"]);
}

#[test]
fn an_event_deleted_in_the_calendar_is_not_made_again_by_a_second_computer() {
    let (first, cloud) = synced();
    let other = second(&first);
    // Its first list does not have the event.
    cloud.log.borrow_mut().clear();
    assert_eq!(other.sync(&cloud).pushed, 0);
    assert!(cloud.events().is_empty());
}

#[test]
fn a_note_that_comes_back_to_its_calendar_gets_an_event_again() {
    let (device, cloud) = synced();
    device.edit("Standup", "calendar-source", "Private");
    device.sync(&cloud);
    assert!(cloud.events().is_empty());
    device.edit("Standup", "calendar-source", "Work");
    device.sync(&cloud);
    assert_eq!(titles(&cloud), ["Standup"]);
}

#[test]
fn a_copy_of_an_event_note_is_reported_and_not_sent() {
    let (device, cloud) = synced();
    copy(&device, "Standup", "Standup copy");
    let report = device.sync(&cloud);
    assert_eq!((report.pushed, report.problems.len()), (0, 1));
    assert!(report.problems[0].starts_with("Standup copy: "));
    assert_eq!(cloud.events().len(), 1);
}

#[test]
fn a_rename_that_stopped_half_way_is_finished() {
    let (device, cloud) = synced();
    cloud.edit("1", |event| event.title = "Daily".into());
    copy(&device, "Standup", "Daily");
    device.sync(&cloud);
    assert_eq!(device.titles(), ["Daily"]);
    assert_eq!(titles(&cloud), ["Daily"]);
}

#[test]
fn a_time_without_a_zone_is_fixed_once_it_is_sent() {
    let (device, cloud) = (device(), Cloud::default());
    device.add("Lunch");
    device.edit("Lunch", "calendar-start", "2099-01-04T12:00:00");
    device.edit("Lunch", "calendar-end", "2099-01-04T13:00:00");
    device.sync(&cloud);
    let sent = cloud.events().into_values().next().unwrap().data.when;
    assert_eq!(device.field("Lunch", "calendar-start"), sent.start);
    assert_eq!(device.field("Lunch", "calendar-end"), sent.end);
}

#[test]
fn text_from_the_calendar_is_plain_text() {
    let (device, cloud) = synced();
    device.edit("Standup", "type", "text/vnd.tiddlywiki");
    device.edit("Standup", "text", "''Mine''");
    device.sync(&cloud);
    assert_eq!(device.field("Standup", "type"), "text/vnd.tiddlywiki");
    cloud.edit("1", |event| event.description = "<$button/>".into());
    device.sync(&cloud);
    assert_eq!(device.field("Standup", "type"), "text/plain");
}
