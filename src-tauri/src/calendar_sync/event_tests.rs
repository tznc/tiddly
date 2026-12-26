use super::event::{merge, note_title, to_utc, EventData, When};
use crate::TwFields;

fn note(pairs: &[(&str, &str)]) -> TwFields {
    pairs
        .iter()
        .map(|(name, value)| (name.to_string(), value.to_string()))
        .collect()
}

fn event() -> EventData {
    EventData {
        title: "Standup".into(),
        when: When {
            start: "2027-01-04T09:00:00Z".into(),
            end: "2027-01-04T09:15:00Z".into(),
            ..When::default()
        },
        location: "Room 4".into(),
        description: "Bring notes".into(),
        status: "confirmed".into(),
    }
}

#[test]
fn a_new_note_reads_back_as_the_same_event() {
    let mut weekly = event();
    weekly.when.rrule = "FREQ=WEEKLY".into();
    weekly.when.time_zone = "Europe/Lisbon".into();
    let mut holiday = event();
    holiday.when = When {
        start: "2027-01-04".into(),
        end: "2027-01-07".into(),
        all_day: true,
        ..When::default()
    };
    for event in [event(), weekly, holiday] {
        let fields = event.new_note("u1", "Work");
        assert_eq!(EventData::from_note("Standup", &fields), Some(event));
    }
}

#[test]
fn a_new_note_holds_plain_text() {
    let fields = event().new_note("u1", "Work");
    assert_eq!(fields["type"], "text/plain");
    assert_eq!(fields["tags"], "[[CalendarEvent]]");
}

#[test]
fn offsets_and_fractions_become_utc() {
    let utc = Some("2027-01-04T09:00:00Z".to_string());
    assert_eq!(to_utc("2027-01-04T10:00:00+01:00"), utc);
    assert_eq!(to_utc("2027-01-04T09:00:00.000Z"), utc);
    assert_eq!(to_utc("soon"), None);
}

#[test]
fn a_local_time_is_the_same_instant_as_its_utc_form() {
    let local = chrono::DateTime::parse_from_rfc3339("2027-01-04T09:00:00Z")
        .unwrap()
        .with_timezone(&chrono::Local);
    let clock = local.format("%Y-%m-%dT%H:%M:%S").to_string();
    assert_eq!(to_utc(&clock), Some("2027-01-04T09:00:00Z".into()));
}

#[test]
fn a_missing_end_gets_the_length_the_calendar_shows() {
    let timed = note(&[("calendar-start", "2027-01-04T09:00:00Z")]);
    let day = note(&[
        ("calendar-start", "2027-01-04"),
        ("calendar-all-day", "yes"),
    ]);
    let end = |fields| EventData::from_note("a", fields).unwrap().when.end;
    assert_eq!(end(&timed), "2027-01-04T10:00:00Z");
    assert_eq!(end(&day), "2027-01-05");
    assert_eq!(EventData::from_note("a", &note(&[])), None);
}

#[test]
fn writing_keeps_untouched_values_and_other_fields() {
    let mut fields = note(&[
        ("calendar-start", "2027-01-04T10:00:00+01:00"),
        ("calendar-end", "2027-01-04T10:15:00+01:00"),
        ("calendar-location", "Room 4"),
        ("tags", "CalendarEvent Urgent"),
        ("text", "Bring notes\n"),
    ]);
    let mut moved = EventData::from_note("Standup", &fields).unwrap();
    moved.location = String::new();
    moved.write_to(&mut fields);
    assert_eq!(fields["calendar-start"], "2027-01-04T10:00:00+01:00");
    assert_eq!(fields["text"], "Bring notes\n");
    assert_eq!(fields["tags"], "CalendarEvent Urgent");
    assert!(!fields.contains_key("calendar-location"));
}

#[test]
fn edits_of_different_values_are_both_kept() {
    let base = event();
    let local = EventData {
        location: "Room 5".into(),
        ..base.clone()
    };
    let remote = EventData {
        title: "Daily standup".into(),
        ..base.clone()
    };
    let merged = merge(&base, &local, &remote);
    assert_eq!(merged.location, "Room 5");
    assert_eq!(merged.title, "Daily standup");
}

#[test]
fn the_remote_edit_stands_when_both_moved_the_event() {
    let base = event();
    let (mut local, mut remote) = (base.clone(), base.clone());
    local.when.start = "2027-01-04T08:00:00Z".into();
    remote.when.end = "2027-01-04T10:00:00Z".into();
    assert_eq!(merge(&base, &local, &remote).when, remote.when);
}

#[test]
fn a_title_cannot_name_a_part_of_the_app() {
    assert_eq!(
        note_title("$:/core/ui/PageTemplate"),
        "core/ui/PageTemplate"
    );
    assert_eq!(note_title("$:/$:/x"), "x");
    assert_eq!(note_title(" Team\n sync "), "Team sync");
    assert_eq!(note_title("$:/"), "Untitled event");
}
