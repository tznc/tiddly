use chrono::{DateTime, Utc};

use super::event::{EventData, When};
use super::ics_edit::{new_object, write};
use super::ics_read::read;

fn now() -> DateTime<Utc> {
    "2027-01-01T12:00:00Z".parse().unwrap()
}

fn event(start: &str, end: &str) -> EventData {
    EventData {
        title: "Standup".into(),
        when: When {
            start: start.into(),
            end: end.into(),
            all_day: start.len() == 10,
            ..When::default()
        },
        ..EventData::default()
    }
}

const RICH: &str = "BEGIN:VCALENDAR\r
VERSION:2.0\r
PRODID:-//Apple Inc.//iOS//EN\r
BEGIN:VEVENT\r
UID:u1\r
DTSTAMP:20261201T000000Z\r
SEQUENCE:2\r
SUMMARY;LANGUAGE=en:Stand\r
 up\r
DESCRIPTION;ALTREP=\"cid:a;b\":Bring notes\r
DTSTART;TZID=Europe/Berlin:20270104T090000\r
DURATION:PT15M\r
ATTENDEE;CN=\"Ada: L\";PARTSTAT=ACCEPTED:mailto:ada@example.com\r
X-APPLE-TRAVEL-ADVISORY-BEHAVIOR:AUTOMATIC\r
BEGIN:VALARM\r
ACTION:DISPLAY\r
DESCRIPTION:Reminder\r
TRIGGER:-PT10M\r
END:VALARM\r
END:VEVENT\r
BEGIN:VEVENT\r
UID:u1\r
RECURRENCE-ID;TZID=Europe/Berlin:20270111T090000\r
SUMMARY:Moved\r
DTSTART;TZID=Europe/Berlin:20270111T100000\r
END:VEVENT\r
END:VCALENDAR\r
";

#[test]
fn an_edit_changes_only_the_lines_of_what_differs() {
    let (uid, before) = read(RICH).unwrap();
    assert_eq!(uid, "u1");
    assert_eq!(before.title, "Standup");
    assert_eq!(before.description, "Bring notes");
    assert_eq!(before.when.start, "2027-01-04T08:00:00Z");
    assert_eq!(before.when.end, "2027-01-04T08:15:00Z");
    assert_eq!(write(RICH, &before, &before, now()).unwrap(), RICH);

    let mut after = before.clone();
    after.title = "Sync".into();
    after.location = "Room 4".into();
    let expected = RICH
        .replace("Stand\r\n up", "Sync")
        .replace("DTSTAMP:20261201T000000Z", "DTSTAMP:20270101T120000Z")
        .replace(
            "BEGIN:VALARM",
            "LOCATION:Room 4\r\nLAST-MODIFIED:20270101T120000Z\r\nBEGIN:VALARM",
        );
    assert_eq!(write(RICH, &before, &after, now()).unwrap(), expected);
}

#[test]
fn a_new_time_keeps_the_zone_of_the_event_and_replaces_a_duration() {
    let (_, before) = read(RICH).unwrap();
    let mut after = before.clone();
    after.when.start = "2027-01-04T10:00:00Z".into();
    after.when.end = "2027-01-04T11:00:00Z".into();
    let out = write(RICH, &before, &after, now()).unwrap();
    assert!(out.contains("DTSTART;TZID=Europe/Berlin:20270104T110000\r\n"));
    assert!(out.contains("DTEND;TZID=Europe/Berlin:20270104T120000\r\n"));
    assert!(out.contains("SEQUENCE:3\r\n") && !out.contains("DURATION"));
    assert!(out.contains("BEGIN:VTIMEZONE\r\nTZID:Europe/Berlin\r\n"));
    assert_eq!(read(&out).unwrap().1, after);
}

#[test]
fn a_new_event_reads_back_as_it_was_sent() {
    let mut full = event("2027-01-04T09:00:00Z", "2027-01-04T09:15:00Z");
    full.title = "Tea, cake; and \\n \u{2615}".repeat(9);
    full.location = "Room 4".into();
    full.description = "one\ntwo".into();
    full.status = "confirmed".into();
    let mut weekly = full.clone();
    weekly.when.rrule = "FREQ=WEEKLY;BYDAY=MO".into();
    weekly.when.time_zone = "America/New_York".into();
    let mut utc = weekly.clone();
    utc.when.time_zone = "UTC".into();
    let holiday = event("2027-01-04", "2027-01-07");
    let instant = event("2027-01-04T09:00:00Z", "2027-01-04T09:00:00Z");
    for event in [full, weekly, utc, holiday, instant] {
        let ics = new_object("u1", &event, now());
        assert!(ics.split("\r\n").all(|line| line.len() <= 75), "{ics}");
        assert_eq!(read(&ics), Some(("u1".into(), event)));
    }
}

#[test]
fn a_repeating_event_brings_the_rules_of_its_zone() {
    let mut weekly = event("2027-01-04T08:00:00Z", "2027-01-04T09:00:00Z");
    weekly.when.rrule = "FREQ=WEEKLY".into();
    weekly.when.time_zone = "Europe/Berlin".into();
    let ics = new_object("u1", &weekly, now());
    for rule in [
        "DTSTART:20260329T020000\r\nTZOFFSETFROM:+0100\r\nTZOFFSETTO:+0200",
        "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU",
        "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU",
    ] {
        assert!(ics.contains(rule), "{ics}");
    }
}

#[test]
fn text_cannot_add_a_property() {
    let mut bad = event("2027-01-04T09:00:00Z", "2027-01-04T10:00:00Z");
    bad.title = "a\r\nATTENDEE:mailto:x@example.com".into();
    bad.location = "b\rX-BAD:1".into();
    bad.when.rrule = "FREQ=DAILY\r\nX-BAD:2".into();
    let ics = new_object("u\r\nX-BAD:3", &bad, now());
    for line in ics.split(['\r', '\n']) {
        assert!(!line.starts_with("X-BAD") && !line.starts_with("ATTENDEE"));
    }
}

#[test]
fn a_series_with_changed_days_is_moved_only_in_the_calendar() {
    let series = RICH.replace("DURATION:PT15M", "DURATION:PT15M\r\nRRULE:FREQ=WEEKLY");
    let cancelled = series[..series.rfind("BEGIN:VEVENT").unwrap()].replace(
        "SEQUENCE",
        "EXDATE;TZID=Europe/Berlin:20270111T090000\r\nSEQUENCE",
    ) + "END:VCALENDAR\r\n";
    for ics in [series, cancelled] {
        let (_, before) = read(&ics).unwrap();
        let mut moved = before.clone();
        moved.when.start = "2027-01-04T07:00:00Z".into();
        assert!(write(&ics, &before, &moved, now()).is_err(), "{ics}");
        let mut renamed = before.clone();
        renamed.title = "Sync".into();
        assert!(write(&ics, &before, &renamed, now()).is_ok());
    }
}

#[test]
fn a_series_keeps_the_zone_that_its_file_names() {
    let file = |zone: &str| {
        format!(
            "BEGIN:VCALENDAR\r\nBEGIN:VTIMEZONE\r\nTZID:{zone}\r\nBEGIN:STANDARD\r\n\
             DTSTART:16010101T000000\r\nTZOFFSETFROM:-0800\r\nTZOFFSETTO:-0800\r\n\
             END:STANDARD\r\nEND:VTIMEZONE\r\nBEGIN:VEVENT\r\nUID:u1\r\n\
             DTSTART;TZID={zone}:20270104T200000\r\nRRULE:FREQ=WEEKLY;BYDAY=MO\r\n\
             END:VEVENT\r\nEND:VCALENDAR\r\n"
        )
    };
    let moved = |ics: &str| {
        let (_, before) = read(ics).unwrap();
        let mut after = before.clone();
        after.when.start = "2027-01-05T05:00:00Z".into();
        after.when.end = "2027-01-05T06:00:00Z".into();
        let out = write(ics, &before, &after, now());
        (before, out)
    };
    let (before, out) = moved(&file("Pacific Standard Time"));
    assert_eq!(before.when.time_zone, "America/Los_Angeles");
    let start = "DTSTART;TZID=America/Los_Angeles:20270104T210000";
    assert!(out.unwrap().contains(start));
    // Nothing says which days a rule means in a zone that only the file knows.
    assert!(moved(&file("Our Office")).1.is_err());
}
