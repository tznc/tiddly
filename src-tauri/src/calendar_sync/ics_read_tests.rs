use super::ics_read::read;

fn object(body: &str) -> String {
    let text = format!(
        "BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nUID:u1\n{body}\nEND:VEVENT\nEND:VCALENDAR\n"
    );
    text.replace('\n', "\r\n")
}

#[test]
fn an_event_is_read_without_its_alarms_and_single_occurrences() {
    let ics = "BEGIN:VCALENDAR\r
BEGIN:VEVENT\r
UID:u1\r
RECURRENCE-ID;TZID=Europe/Berlin:20270111T090000\r
SUMMARY:Moved\r
DTSTART;TZID=Europe/Berlin:20270111T100000\r
END:VEVENT\r
BEGIN:VEVENT\r
UID:u1\r
SUMMARY;ALTREP=\"cid:a;b\":Stand\r
 up\\, daily\r
STATUS:CONFIRMED\r
RRULE:FREQ=WEEKLY\r
DTSTART;TZID=Europe/Berlin:20270104T090000\r
DTEND;TZID=Europe/Berlin:20270104T091500\r
BEGIN:VALARM\r
DESCRIPTION:Reminder\r
END:VALARM\r
END:VEVENT\r
END:VCALENDAR\r
";
    let (uid, event) = read(ics).unwrap();
    assert_eq!(
        (uid.as_str(), event.title.as_str()),
        ("u1", "Standup, daily")
    );
    assert_eq!(event.description, "");
    assert_eq!(event.status, "confirmed");
    assert_eq!(event.when.start, "2027-01-04T08:00:00Z");
    assert_eq!(event.when.end, "2027-01-04T08:15:00Z");
    assert_eq!(event.when.time_zone, "Europe/Berlin");
    assert_eq!(event.when.rrule, "FREQ=WEEKLY");
}

#[test]
fn the_end_can_be_a_duration_or_missing() {
    let cases = [
        ("DTSTART:20270104T090000Z", "2027-01-04T09:00:00Z"),
        (
            "DTSTART:20270104T090000Z\nDURATION:P1DT1H30M",
            "2027-01-05T10:30:00Z",
        ),
        ("DTSTART;VALUE=DATE:20270104", "2027-01-05"),
        ("DTSTART;VALUE=DATE:20270104\nDURATION:P1W", "2027-01-11"),
        (
            "DTSTART;TZID=/mozilla.org/x/Europe/Berlin:20270104T090000\nDTEND:20270104T100000Z",
            "2027-01-04T10:00:00Z",
        ),
    ];
    for (body, end) in cases {
        assert_eq!(read(&object(body)).unwrap().1.when.end, end, "{body}");
    }
    assert_eq!(read(&object("SUMMARY:No start")), None);
}

#[test]
fn a_zone_that_is_not_iana_is_read_from_its_own_rules() {
    let zone = "BEGIN:VTIMEZONE
TZID:W. Europe
BEGIN:DAYLIGHT
DTSTART:16010325T020000
TZOFFSETTO:+0200
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU
END:DAYLIGHT
BEGIN:STANDARD
DTSTART:16011028T030000
TZOFFSETTO:+0100
RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU
END:STANDARD
END:VTIMEZONE
";
    for (day, utc) in [("20270104", "08:00"), ("20270705", "07:00")] {
        let body = format!("DTSTART;TZID=W. Europe:{day}T090000");
        let ics = object(&body).replace("BEGIN:VEVENT", &format!("{zone}BEGIN:VEVENT"));
        let start = read(&ics).unwrap().1.when.start;
        assert_eq!(&start[11..16], utc);
    }
}

#[test]
fn an_invitation_to_one_day_of_a_series_is_an_event() {
    let ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:u1\r\nSUMMARY:Guest\r\n\
               RECURRENCE-ID:20270111T090000Z\r\nDTSTART:20270111T100000Z\r\n\
               END:VEVENT\r\nEND:VCALENDAR\r\n";
    let (uid, event) = super::ics_read::read(ics).unwrap();
    assert_eq!((uid.as_str(), event.title.as_str()), ("u1", "Guest"));
    assert_eq!(event.when.start, "2027-01-11T10:00:00Z");
}
