//! Events as Microsoft Graph writes them, read with `Prefer: outlook.timezone="UTC"`.

use chrono::{Duration, NaiveDate, NaiveDateTime, NaiveTime};
use chrono_tz::Tz;
use serde_json::{json, Value};

use super::event::{EventData, When};
use super::ms_recurrence::{from_graph, iana_name, to_graph};
use super::sides::{RemoteError, RemoteEvent};
use super::zone::{to_clock, zone_or_local};

fn instant(clock: NaiveDateTime) -> String {
    clock.format("%Y-%m-%dT%H:%M:%SZ").to_string()
}

fn utc_clock(value: &Value) -> Option<NaiveDateTime> {
    let value = value["dateTime"].as_str()?;
    NaiveDateTime::parse_from_str(value, "%Y-%m-%dT%H:%M:%S%.f").ok()
}

/// The day of an all-day bound. Midnight in the event's own zone is another time in UTC.
fn date(clock: NaiveDateTime, zone: Option<Tz>) -> NaiveDate {
    if clock.time() == NaiveTime::MIN {
        return clock.date();
    }
    let local = zone.and_then(|zone| to_clock(&instant(clock), zone));
    // The nearest midnight, for a zone that is not known.
    (local.unwrap_or(clock) + Duration::hours(12)).date()
}

pub(super) fn event_from(value: &Value) -> Option<RemoteEvent> {
    let text = |value: &Value| value.as_str().unwrap_or_default().to_string();
    let recurrence = &value["recurrence"];
    let zone_name = recurrence["range"]["recurrenceTimeZone"]
        .as_str()
        .filter(|name| !name.is_empty())
        .or(value["originalStartTimeZone"].as_str());
    let zone: Option<Tz> = zone_name.and_then(|name| iana_name(name).parse().ok());
    let all_day = value["isAllDay"].as_bool().unwrap_or_default();
    let (start, end) = (utc_clock(&value["start"])?, utc_clock(&value["end"])?);
    let (start, end) = if all_day {
        (date(start, zone).to_string(), date(end, zone).to_string())
    } else {
        (instant(start), instant(end))
    };
    let rule_zone = zone.unwrap_or_else(|| zone_or_local(""));
    let when = When {
        start,
        end,
        all_day,
        time_zone: zone
            .filter(|_| !all_day)
            .map(|zone| zone.name().to_string())
            .unwrap_or_default(),
        rrule: from_graph(recurrence, rule_zone, all_day).unwrap_or_default(),
    };
    let status = if value["isCancelled"] == true {
        "CANCELLED"
    } else if value["showAs"] == "tentative" {
        "TENTATIVE"
    } else {
        ""
    };
    let data = EventData {
        title: text(&value["subject"]),
        when,
        location: text(&value["location"]["displayName"]),
        description: text(&value["body"]["content"]),
        status: status.to_string(),
    };
    Some(RemoteEvent {
        id: value["id"].as_str()?.to_string(),
        etag: value["@odata.etag"].as_str()?.to_string(),
        uid: text(&value["iCalUId"]),
        key: value["transactionId"].as_str().map(str::to_string),
        data: data.tidy(),
    })
}

/// The properties that say when an event is. Graph takes them only together.
pub(super) fn times(when: &When) -> Result<Value, RemoteError> {
    let zone = zone_or_local(&when.time_zone);
    // A repeating event is written as clock time in its zone, so that it keeps that time.
    let clock = |value: &str| {
        if when.all_day {
            let day: NaiveDate = value.parse().ok()?;
            day.and_hms_opt(0, 0, 0)
        } else if when.rrule.is_empty() {
            to_clock(value, Tz::UTC)
        } else {
            to_clock(value, zone)
        }
    };
    let name = if when.all_day || when.rrule.is_empty() {
        "UTC"
    } else {
        zone.name()
    };
    let bound = |clock: NaiveDateTime| {
        let clock = clock.format("%Y-%m-%dT%H:%M:%S").to_string();
        json!({"dateTime": clock, "timeZone": name})
    };
    let bad_time = || RemoteError::Rejected("The event has a time that cannot be read.".into());
    let start = clock(&when.start).ok_or_else(bad_time)?;
    let end = clock(&when.end).ok_or_else(bad_time)?;
    let recurrence = match when.rrule.as_str() {
        "" => Value::Null,
        rule => to_graph(rule, start, zone, when.all_day).map_err(RemoteError::Rejected)?,
    };
    Ok(json!({
        "isAllDay": when.all_day,
        "start": bound(start),
        "end": bound(end),
        "recurrence": recurrence,
    }))
}

fn tentative(status: &str) -> bool {
    status.eq_ignore_ascii_case("tentative")
}

/// The Graph properties in which `after` differs from `before`.
pub(super) fn changed(before: &EventData, after: &EventData) -> Result<Value, RemoteError> {
    let mut patch = json!({});
    if before.title != after.title {
        patch["subject"] = json!(after.title);
    }
    if before.description != after.description {
        patch["body"] = json!({"contentType": "text", "content": after.description});
    }
    if before.location != after.location {
        patch["location"] = json!({"displayName": after.location});
    }
    if tentative(&before.status) != tentative(&after.status) {
        let show = if tentative(&after.status) {
            "tentative"
        } else {
            "busy"
        };
        patch["showAs"] = json!(show);
    }
    if before.when != after.when {
        let new = times(&after.when)?;
        for name in ["isAllDay", "start", "end"] {
            patch[name] = new[name].clone();
        }
        // Sending an unchanged series again could undo its edited occurrences.
        if times(&before.when).map_or(true, |old| old["recurrence"] != new["recurrence"]) {
            patch["recurrence"] = new["recurrence"].clone();
        }
    }
    Ok(patch)
}

/// Graph cannot store every status, and writes some repeat rules another way. Where the reply says
/// the same as what was sent, the sent form stays, so the note is left alone.
pub(super) fn as_sent(mut saved: RemoteEvent, sent: &EventData) -> RemoteEvent {
    if saved.data.status.is_empty() && !tentative(&sent.status) {
        saved.data.status = sent.status.clone();
    }
    if times(&saved.data.when).ok() == times(&sent.when).ok() {
        saved.data.when = sent.when.clone();
    }
    saved
}

/// The body that creates `event`.
pub(super) fn new_event(key: &str, event: &EventData) -> Result<Value, RemoteError> {
    let mut body = times(&event.when)?;
    body["subject"] = json!(event.title);
    body["body"] = json!({"contentType": "text", "content": event.description});
    body["location"] = json!({"displayName": event.location});
    body["transactionId"] = json!(key);
    if tentative(&event.status) {
        body["showAs"] = json!("tentative");
    }
    Ok(body)
}
