//! A draft is a copy of its note. Saving one that was opened before a round writes old values.

use super::round_tests::*;
use super::sides::*;

/// Opens a draft of a note; the result saves it with `edits`.
fn draft(device: &Device, title: &str) -> impl Fn(&Device, &[(&str, &str)]) {
    let (title, copy) = (title.to_string(), device.wiki.borrow().0[title].clone());
    move |device, edits| {
        let mut fields = copy.clone();
        for (name, value) in edits {
            fields.insert(name.to_string(), value.to_string());
        }
        device.wiki.borrow_mut().0.insert(title.clone(), fields);
    }
}

const LATER: &str = "2099-01-04T09:30:00Z";

#[test]
fn a_draft_from_before_a_round_does_not_undo_the_calendars_change() {
    let (device, cloud) = synced();
    let save = draft(&device, "Standup");
    cloud.edit("1", |event| event.when.start = LATER.into());
    device.sync(&cloud);
    save(&device, &[("calendar-location", "Room 5")]);
    device.sync(&cloud);
    let event = &cloud.events()["1"].data;
    assert_eq!(
        (event.when.start.as_str(), event.location.as_str()),
        (LATER, "Room 5")
    );
    assert_eq!(device.field("Standup", "calendar-start"), LATER);
    assert_eq!(device.sync(&cloud), Report::default());
}

#[test]
fn a_draft_is_compared_with_the_event_it_was_opened_on() {
    let (device, cloud) = synced();
    let save = draft(&device, "Standup");
    cloud.edit("1", |event| event.when.start = LATER.into());
    for room in ["Room 1", "Room 2", "Room 3"] {
        cloud.edit("1", |event| event.location = room.into());
        device.sync(&cloud);
    }
    // The calendar changes again before the draft is seen.
    save(&device, &[("text", "Bring notes")]);
    cloud.edit("1", |event| event.location = "Room 4".into());
    device.sync(&cloud);
    let event = &cloud.events()["1"].data;
    assert_eq!(
        (event.location.as_str(), event.description.as_str()),
        ("Room 4", "Bring notes")
    );
    assert_eq!(event.when.start, LATER);
    assert_eq!(device.field("Standup", "calendar-location"), "Room 4");
}

#[test]
fn a_draft_from_before_the_event_was_made_stays_with_the_event() {
    for uid in ["standup@tiddly.local", ""] {
        let (device, cloud) = (device(), Cloud::default());
        device.add("Lunch");
        device.edit("Lunch", "calendar-uid", uid);
        let save = draft(&device, "Lunch");
        device.sync(&cloud);
        let id = cloud.events().into_keys().next().unwrap();
        cloud.edit(&id, |event| event.when.start = LATER.into());
        device.sync(&cloud);
        save(&device, &[("calendar-location", "Room 5")]);
        assert_eq!(device.sync(&cloud).problems, [""; 0]);
        let events = cloud.events();
        assert_eq!(events.len(), 1);
        let event = &events[&id].data;
        assert_eq!(
            (event.when.start.as_str(), event.location.as_str()),
            (LATER, "Room 5")
        );
        assert_eq!(device.sync(&cloud), Report::default());
    }
}

#[test]
fn an_edit_back_to_an_earlier_value_is_still_an_edit() {
    let (device, cloud) = synced();
    device.edit("Standup", "calendar-location", "Room 5");
    device.sync(&cloud);
    device.edit("Standup", "calendar-location", "");
    device.sync(&cloud);
    assert_eq!(cloud.events()["1"].data.location, "");
}

#[test]
fn a_draft_of_a_deleted_event_does_not_make_it_again() {
    let (device, cloud) = synced();
    let save = draft(&device, "Standup");
    cloud.remove("1");
    device.sync(&cloud);
    save(&device, &[("calendar-location", "Room 5")]);
    device.sync(&cloud);
    assert!(cloud.events().is_empty());
    assert_eq!(device.titles(), ["Standup"]);
}
