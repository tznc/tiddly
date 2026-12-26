use serde_json::{json, Value};

use super::event::{EventData, When};
use super::ms_event::*;
use super::sides::RemoteError;

/// An event as Graph sends it, with `more` over it.
pub(crate) fn graph(id: &str, more: Value) -> Value {
    let mut event = json!({
        "id": id,
        "@odata.etag": "W/1",
        "iCalUId": "uid-1",
        "type": "singleInstance",
        "subject": "Tea",
        "start": {"dateTime": "2026-03-02T08:00:00.0000000", "timeZone": "UTC"},
        "end": {"dateTime": "2026-03-02T09:00:00.0000000", "timeZone": "UTC"},
        "originalStartTimeZone": "W. Europe Standard Time",
        "showAs": "busy",
    });
    for (name, value) in more.as_object().unwrap() {
        event[name] = value.clone();
    }
    event
}

pub(crate) fn tea() -> EventData {
    EventData {
        title: "Tea".into(),
        when: When {
            start: "2026-03-02T08:00:00Z".into(),
            end: "2026-03-02T09:00:00Z".into(),
            ..When::default()
        },
        ..EventData::default()
    }
}

#[test]
fn a_new_repeating_event_comes_back_as_it_was_sent() {
    let mut event = tea();
    event.when.rrule = "FREQ=WEEKLY".into();
    event.when.time_zone = "Europe/Berlin".into();
    event.location = "Kitchen".into();
    event.description = "Bring cake".into();
    event.status = "CONFIRMED".into();
    let body = new_event("key", &event).unwrap();
    assert_eq!(body["transactionId"], "key");
    let start = json!({"dateTime": "2026-03-02T09:00:00", "timeZone": "Europe/Berlin"});
    assert_eq!(body["start"], start);
    assert_eq!(body["recurrence"]["range"]["startDate"], "2026-03-02");

    let reply = graph(
        "e1",
        json!({
            "location": {"displayName": "Kitchen", "locationType": "default"},
            "body": {"contentType": "text", "content": "Bring cake\r\n\r\n"},
            "recurrence": {
                "pattern": {"type": "weekly", "interval": 1, "daysOfWeek": ["monday"],
                    "firstDayOfWeek": "sunday", "month": 0, "index": "first"},
                "range": {"type": "noEnd", "startDate": "2026-03-02",
                    "recurrenceTimeZone": "W. Europe Standard Time"},
            },
        }),
    );
    // The form that Graph keeps, or a later edit there would look like a new time.
    let saved = as_sent(event_from(&reply).unwrap(), &event);
    assert_eq!(saved.data.when, event_from(&reply).unwrap().data.when);
    event.when.rrule = "FREQ=WEEKLY;BYDAY=MO".into();
    assert_eq!(saved.data, event);
    assert_eq!((saved.uid.as_str(), saved.etag.as_str()), ("uid-1", "W/1"));
}

#[test]
fn only_what_differs_is_in_an_update() {
    let mut after = tea();
    after.title = "Coffee".into();
    assert_eq!(changed(&tea(), &after), Ok(json!({"subject": "Coffee"})));

    after = tea();
    after.when.end = "2026-03-02T10:00:00Z".into();
    let patch = changed(&tea(), &after).unwrap();
    assert_eq!(patch["isAllDay"], false);
    assert_eq!(patch["start"]["dateTime"], "2026-03-02T08:00:00");
    assert_eq!(patch["end"]["dateTime"], "2026-03-02T10:00:00");
    assert_eq!(patch.get("recurrence"), None);

    after.when.rrule = "FREQ=HOURLY".into();
    let refused = changed(&tea(), &after);
    assert!(matches!(refused, Err(RemoteError::Rejected(_))));
}

#[test]
fn an_all_day_event_keeps_its_date_in_any_zone() {
    let cases = [
        ("UTC", "2026-03-02T00:00:00", "2026-03-03T00:00:00"),
        (
            "New Zealand Standard Time",
            "2026-03-01T11:00:00",
            "2026-03-02T11:00:00",
        ),
        (
            "Pacific Standard Time",
            "2026-03-02T08:00:00",
            "2026-03-03T08:00:00",
        ),
        (
            "tzone://Microsoft/Custom",
            "2026-03-01T22:00:00",
            "2026-03-02T22:00:00",
        ),
    ];
    for (zone, start, end) in cases {
        let more = json!({"isAllDay": true, "originalStartTimeZone": zone,
            "start": {"dateTime": start}, "end": {"dateTime": end}});
        let when = event_from(&graph("e1", more)).unwrap().data.when;
        let days = (when.start.as_str(), when.end.as_str());
        assert_eq!(days, ("2026-03-02", "2026-03-03"), "{zone}");
    }
}

#[test]
fn a_status_that_graph_cannot_store_is_not_sent_and_stays() {
    let mut after = tea();
    after.status = "CANCELLED".into();
    assert_eq!(changed(&tea(), &after), Ok(json!({})));
    let reply = event_from(&graph("e1", json!({}))).unwrap();
    assert_eq!(as_sent(reply, &after).data, after);

    after.status = "tentative".into();
    assert_eq!(changed(&tea(), &after), Ok(json!({"showAs": "tentative"})));
    let reply = event_from(&graph("e1", json!({"showAs": "tentative"}))).unwrap();
    assert_eq!(as_sent(reply, &after).data.status, "TENTATIVE");
}

#[test]
fn a_day_that_some_months_do_not_have_is_refused() {
    // Outlook would use the last day of a short month; the wiki's rule skips the month.
    let on = |start: &str, rrule: &str| {
        let mut event = tea();
        event.when.start = format!("{start}T08:00:00Z");
        event.when.end = format!("{start}T09:00:00Z");
        event.when.time_zone = "UTC".into();
        event.when.rrule = rrule.into();
        times(&event.when).is_ok()
    };
    assert!(!on("2026-03-31", "FREQ=MONTHLY"));
    assert!(!on("2026-03-02", "FREQ=MONTHLY;BYMONTHDAY=29"));
    assert!(!on("2028-02-29", "FREQ=YEARLY"));
    assert!(on("2026-03-28", "FREQ=MONTHLY"));
    assert!(on("2026-03-31", "FREQ=YEARLY"));
}
