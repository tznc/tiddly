//! What the calendar's reply to a write does to the note, also when it is late or lost.

use super::round::run_round;
use super::round_tests::*;
use super::sides::*;

const TEXT: &str = "text/x-markdown";

fn write(device: &Device, title: &str, text: &str) {
    device.edit(title, "text", text);
    device.edit(title, "type", TEXT);
}

fn assert_text(device: &Device, title: &str, text: &str) {
    let note = (device.field(title, "text"), device.field(title, "type"));
    assert_eq!(note, (text.into(), TEXT.into()));
}

#[test]
fn text_that_the_calendar_rewords_stays_as_the_user_wrote_it() {
    let (device, cloud) = synced();
    cloud.rewords.set(true);
    write(&device, "Standup", "**One**");
    device.sync(&cloud);
    device.add("Lunch");
    write(&device, "Lunch", "**Two**");
    device.sync(&cloud);
    assert_eq!(device.sync(&cloud), Report::default());
    for (title, text) in [("Standup", "**One**"), ("Lunch", "**Two**")] {
        assert_text(&device, title, text);
    }

    // A later change of another value leaves the text alone too, on this and on a second computer.
    cloud.edit("1", |event| event.location = "Room 5".into());
    let other = self::device();
    other.wiki.borrow_mut().0 = device.wiki.borrow().0.clone();
    device.sync(&cloud);
    assert_text(&device, "Standup", "**One**");
    assert_eq!(device.field("Standup", "calendar-location"), "Room 5");
    other.wiki.borrow_mut().0 = device.wiki.borrow().0.clone();
    other.sync(&cloud);
    assert_text(&other, "Standup", "**One**");
    assert_text(&other, "Lunch", "**Two**");

    // New text from the calendar still arrives.
    cloud.edit("1", |event| event.description = "Cancelled?".into());
    device.sync(&cloud);
    assert_eq!(device.field("Standup", "text"), "Cancelled?");
}

#[test]
fn text_typed_after_a_lost_reply_is_kept_and_sent() {
    let (device, cloud) = synced();
    device.add("Lunch");
    write(&device, "Standup", "One");
    write(&device, "Lunch", "One");
    cloud.loses_replies.set(true);
    for _ in 0..2 {
        assert!(run_round(&device, &cloud, &device.calendar, None).is_err());
    }
    cloud.loses_replies.set(false);
    write(&device, "Standup", "Two");
    write(&device, "Lunch", "Two");
    device.sync(&cloud);
    assert_text(&device, "Standup", "Two");
    assert_text(&device, "Lunch", "Two");
    let events = cloud.events();
    assert_eq!(events.len(), 2);
    assert!(events.values().all(|event| event.data.description == "Two"));
}

#[test]
fn a_note_deleted_after_a_lost_reply_does_not_come_back() {
    let (device, cloud) = (device(), Cloud::default());
    device.add("Lunch");
    cloud.loses_replies.set(true);
    assert!(run_round(&device, &cloud, &device.calendar, None).is_err());
    cloud.loses_replies.set(false);
    device.wiki.borrow_mut().0.clear();
    device.sync(&cloud);
    assert!(device.titles().is_empty() && cloud.events().is_empty());
}

#[test]
fn events_that_a_round_brings_do_not_hide_many_deletions() {
    let (device, cloud) = (device(), Cloud::default());
    let put = |id: i32| drop(cloud.put(&id.to_string(), event(&format!("Event {id}"))));
    (0..6).for_each(put);
    device.sync(&cloud);
    device.wiki.borrow_mut().0.clear();
    (6..12).for_each(put);
    let round = run_round(&device, &cloud, &device.calendar, None);
    assert!(matches!(round, Err(RoundError::Question(_))), "{round:?}");
    assert_eq!(cloud.events().len(), 12);
}

#[test]
fn a_rename_in_the_calendar_does_not_replace_a_copy_of_the_note() {
    let (device, cloud) = synced();
    let mut copy = device.wiki.borrow().0["Standup"].clone();
    copy.insert("text".into(), "My own notes".into());
    device.wiki.borrow_mut().0.insert("Daily".into(), copy);
    cloud.edit("1", |event| event.title = "Daily".into());
    device.sync(&cloud);
    assert_eq!(device.titles(), ["Daily", "Daily (2)"]);
    assert_eq!(device.field("Daily", "text"), "My own notes");
}

#[test]
fn a_cancelled_event_is_not_made_again_by_a_computer_that_is_behind() {
    let (first, cloud) = synced();
    let behind = device();
    behind.sync(&cloud);
    first.edit("Standup", "calendar-location", "Room 5");
    first.sync(&cloud);
    // The wiki syncs before the calendar does.
    behind.wiki.borrow_mut().0 = first.wiki.borrow().0.clone();
    cloud.remove("1");
    behind.sync(&cloud);
    assert!(cloud.events().is_empty());
    assert!(behind.titles().is_empty());
}

#[test]
fn a_new_title_that_ends_in_a_number_is_sent() {
    let (device, cloud) = synced();
    let note = device.wiki.borrow_mut().0.remove("Standup").unwrap();
    let title = "Standup (2027)".to_string();
    device.wiki.borrow_mut().0.insert(title.clone(), note);
    cloud.edit("1", |event| event.location = "Room 5".into());
    device.sync(&cloud);
    assert_eq!(cloud.events()["1"].data.title, title);
    assert_eq!(device.titles(), [title]);
}
