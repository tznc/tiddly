//! The part of an event that syncs, its mapping to note fields, and the three-way merge.

use chrono::{DateTime, Duration, Local, NaiveDate, NaiveDateTime, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};

use crate::ics::CALENDAR_EVENT_TAG;
use crate::TwFields;

pub(crate) const UID: &str = "calendar-uid";
pub(crate) const SOURCE: &str = "calendar-source";
const START: &str = "calendar-start";
const END: &str = "calendar-end";
const ALL_DAY: &str = "calendar-all-day";
const TIME_ZONE: &str = "calendar-tz";
const RRULE: &str = "calendar-rrule";
const LOCATION: &str = "calendar-location";
const STATUS: &str = "calendar-status";

/// The calendar that made the note's event, so that a computer without a link to it can tell a
/// deleted event from one that was never sent.
pub(crate) const MARK: &str = "calendar-link";

/// Changes each time sync writes the note. A draft from before keeps the old one, so its values can
/// be told from the user's edits.
pub(crate) const STAMP: &str = "calendar-stamp";

/// When an event is. It merges as one value: half of two edits is a time nobody chose.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub(crate) struct When {
    /// `YYYY-MM-DD` for an all-day event, else UTC as `YYYY-MM-DDTHH:MM:SSZ`.
    pub start: String,
    /// Exclusive, also for an all-day event.
    pub end: String,
    pub all_day: bool,
    /// The IANA zone a repeating event keeps its clock time in; empty for this computer's.
    pub time_zone: String,
    /// The value of an RFC 5545 `RRULE`, or empty.
    pub rrule: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub(crate) struct EventData {
    pub title: String,
    pub when: When,
    pub location: String,
    pub description: String,
    pub status: String,
}

fn utc(value: DateTime<Utc>) -> String {
    value.to_rfc3339_opts(SecondsFormat::Secs, true)
}

/// An instant as UTC. A value without an offset is this computer's local time.
pub(crate) fn to_utc(value: &str) -> Option<String> {
    if let Ok(instant) = DateTime::parse_from_rfc3339(value) {
        return Some(utc(instant.to_utc()));
    }
    let clock = ["%Y-%m-%dT%H:%M:%S%.f", "%Y-%m-%dT%H:%M"]
        .iter()
        .find_map(|format| NaiveDateTime::parse_from_str(value, format).ok())?;
    // An hour that the clocks skip in spring counts as the hour after it.
    let local = clock.and_local_timezone(Local).earliest().or_else(|| {
        (clock + Duration::hours(1))
            .and_local_timezone(Local)
            .earliest()
    })?;
    Some(utc(local.to_utc()))
}

fn day(value: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(value.get(..10)?, "%Y-%m-%d").ok()
}

fn when_from(fields: &TwFields) -> Option<When> {
    let get = |name: &str| fields.get(name).cloned().unwrap_or_default();
    let (start, end) = (get(START), get(END));
    let all_day = get(ALL_DAY) == "yes";
    let (start, end) = if all_day {
        let first = day(&start)?;
        let next = first.succ_opt()?;
        (
            first.to_string(),
            day(&end).unwrap_or(next).max(next).to_string(),
        )
    } else {
        let start = to_utc(&start)?;
        let end = to_utc(&end).filter(|end| *end >= start);
        let hour_later = DateTime::parse_from_rfc3339(&start).ok()?.to_utc() + Duration::hours(1);
        (start, end.unwrap_or_else(|| utc(hour_later)))
    };
    Some(When {
        start,
        end,
        all_day,
        time_zone: get(TIME_ZONE),
        rrule: get(RRULE),
    })
}

fn text(value: &str) -> String {
    value.replace("\r\n", "\n").trim_end().to_string()
}

impl EventData {
    /// The form in which two copies of an event compare equal.
    pub(crate) fn tidy(mut self) -> Self {
        for value in [&mut self.location, &mut self.description, &mut self.status] {
            *value = text(value);
        }
        if self.when.rrule.is_empty() {
            self.when.time_zone.clear();
        }
        self
    }

    /// `None` for a note without a usable start.
    pub(crate) fn from_note(title: &str, fields: &TwFields) -> Option<Self> {
        let get = |name: &str| {
            fields
                .get(name)
                .map(|value| text(value))
                .unwrap_or_default()
        };
        let event = Self {
            title: title.to_string(),
            when: when_from(fields)?,
            location: get(LOCATION),
            description: get("text"),
            status: get(STATUS),
        };
        Some(event.tidy())
    }

    /// Writes what differs from the note, so an untouched value keeps the form it was stored in.
    /// A time without a zone becomes UTC: another computer's zone would move it. New text comes
    /// from the calendar, where others can write, so it is plain text.
    pub(crate) fn write_to(&self, fields: &mut TwFields) {
        let before = Self::from_note(&self.title, fields).unwrap_or_default();
        let floats = |name: &str| {
            let value = fields.get(name).filter(|value| !value.is_empty());
            value.is_some_and(|value| DateTime::parse_from_rfc3339(value).is_err())
        };
        let floats = !self.when.all_day && (floats(START) || floats(END));
        let mut set = |name: &str, value: &str| {
            if value.is_empty() {
                fields.remove(name);
            } else {
                fields.insert(name.to_string(), value.to_string());
            }
        };
        if self.when != before.when || floats {
            set(START, &self.when.start);
            set(END, &self.when.end);
            set(ALL_DAY, if self.when.all_day { "yes" } else { "no" });
            set(TIME_ZONE, &self.when.time_zone);
            set(RRULE, &self.when.rrule);
        }
        if self.location != before.location {
            set(LOCATION, &self.location);
        }
        if self.status != before.status {
            set(STATUS, &self.status);
        }
        if self.description != before.description {
            fields.insert("text".to_string(), self.description.clone());
            fields.insert("type".to_string(), "text/plain".to_string());
        }
    }

    /// The fields of a new note. Anyone can send an invitation, so its text is plain text: as
    /// wikitext it could run widgets.
    pub(crate) fn new_note(&self, uid: &str, source: &str) -> TwFields {
        let mut fields = TwFields::from([
            ("tags".to_string(), format!("[[{CALENDAR_EVENT_TAG}]]")),
            ("type".to_string(), "text/plain".to_string()),
            ("text".to_string(), String::new()),
            (UID.to_string(), uid.to_string()),
            (SOURCE.to_string(), source.to_string()),
        ]);
        self.write_to(&mut fields);
        fields
    }
}

/// A title that is safe for a note. A `$:/` title could replace a part of the app.
pub(crate) fn note_title(summary: &str) -> String {
    let words = summary.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut title = words.as_str();
    while let Some(rest) = title.strip_prefix("$:/") {
        title = rest.trim_start();
    }
    if title.is_empty() {
        "Untitled event".to_string()
    } else {
        title.to_string()
    }
}

/// Whether a note called `title` can be the note of an event called `summary`: `Standup (2)` is
/// the second note for a `Standup`.
pub(crate) fn is_title_for(title: &str, summary: &str) -> bool {
    let number = title.strip_prefix(&note_title(summary));
    number.is_some_and(|rest| {
        let digits = rest.strip_prefix(" (").and_then(|r| r.strip_suffix(')'));
        rest.is_empty() || digits.is_some_and(|d| d.parse::<u32>().is_ok())
    })
}

fn pick<T: PartialEq + Clone>(base: &T, local: &T, remote: &T) -> T {
    if remote == base { local } else { remote }.clone()
}

/// Joins two edits of `base`. Where both changed the same value, the remote one stands; the note's
/// version history keeps the other.
pub(crate) fn merge(base: &EventData, local: &EventData, remote: &EventData) -> EventData {
    EventData {
        title: pick(&base.title, &local.title, &remote.title),
        when: pick(&base.when, &local.when, &remote.when),
        location: pick(&base.location, &local.location, &remote.location),
        description: pick(&base.description, &local.description, &remote.description),
        status: pick(&base.status, &local.status, &remote.status),
    }
}

/// `base` with each value of `sent` that `now` shows has arrived.
pub(crate) fn arrived(base: &EventData, sent: &EventData, now: &EventData) -> EventData {
    fn one<T: PartialEq + Clone>(base: &T, sent: &T, now: &T) -> T {
        if sent == now { sent } else { base }.clone()
    }
    EventData {
        title: one(&base.title, &sent.title, &now.title),
        when: one(&base.when, &sent.when, &now.when),
        location: one(&base.location, &sent.location, &now.location),
        description: one(&base.description, &sent.description, &now.description),
        status: one(&base.status, &sent.status, &now.status),
    }
}
