//! Minimal RFC 5545 (iCalendar) `VEVENT` parser for `.ics` import.
//!
//! Deliberately narrow: extracts only the fields tiddly-calendar needs (UID,
//! SUMMARY, DTSTART/DTEND, LOCATION, DESCRIPTION, STATUS, ORGANIZER, RRULE,
//! and the calendar's `X-WR-CALNAME`) and normalizes dates to ISO 8601.
//! `TZID` offsets are not resolved -- a `TZID`'d `DTSTART` is kept as literal
//! wall-clock time, which is a reasonable best effort for a desktop import
//! that has no timezone database of its own.

use std::collections::BTreeMap;

use crate::TwFields;

pub(crate) const CALENDAR_EVENT_TAG: &str = "CalendarEvent";

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct IcsEvent {
    pub uid: Option<String>,
    pub summary: Option<String>,
    pub description: Option<String>,
    pub location: Option<String>,
    pub status: Option<String>,
    pub organizer: Option<String>,
    pub rrule: Option<String>,
    pub start: Option<String>,
    pub end: Option<String>,
    pub all_day: bool,
    pub calendar_source: Option<String>,
}

impl IcsEvent {
    /// Tiddler fields for this event, excluding `title` -- the caller assigns
    /// that separately so it can dedupe/reuse an existing tiddler by uid.
    pub(crate) fn to_fields(&self) -> TwFields {
        let mut fields: TwFields = BTreeMap::new();
        fields.insert("tags".to_string(), format!("[[{CALENDAR_EVENT_TAG}]]"));
        fields.insert("type".to_string(), "text/vnd.tiddlywiki".to_string());
        if let Some(uid) = &self.uid {
            fields.insert("calendar-uid".to_string(), uid.clone());
        }
        if let Some(start) = &self.start {
            fields.insert("calendar-start".to_string(), start.clone());
        }
        if let Some(end) = &self.end {
            fields.insert("calendar-end".to_string(), end.clone());
        }
        fields.insert(
            "calendar-all-day".to_string(),
            if self.all_day {
                "yes".to_string()
            } else {
                "no".to_string()
            },
        );
        if let Some(location) = &self.location {
            fields.insert("calendar-location".to_string(), location.clone());
        }
        if let Some(status) = &self.status {
            fields.insert("calendar-status".to_string(), status.clone());
        }
        if let Some(organizer) = &self.organizer {
            fields.insert("calendar-organizer".to_string(), organizer.clone());
        }
        if let Some(rrule) = &self.rrule {
            fields.insert("calendar-rrule".to_string(), rrule.clone());
        }
        if let Some(source) = &self.calendar_source {
            fields.insert("calendar-source".to_string(), source.clone());
        }
        fields.insert(
            "text".to_string(),
            self.description.clone().unwrap_or_default(),
        );
        fields
    }

    pub(crate) fn display_title(&self) -> String {
        self.summary
            .clone()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "Untitled event".to_string())
    }
}

/// Unfolds RFC 5545 line continuations: a line beginning with a single space
/// or tab is a continuation of the previous line.
fn unfold_lines(contents: &str) -> Vec<String> {
    let normalized = contents.replace("\r\n", "\n");
    let mut lines: Vec<String> = Vec::new();
    for raw_line in normalized.split('\n') {
        if (raw_line.starts_with(' ') || raw_line.starts_with('\t')) && !lines.is_empty() {
            let last = lines.last_mut().expect("checked !lines.is_empty()");
            last.push_str(&raw_line[1..]);
        } else {
            lines.push(raw_line.to_string());
        }
    }
    lines
}

struct Property {
    name: String,
    params: BTreeMap<String, String>,
    value: String,
}

fn parse_property_line(line: &str) -> Option<Property> {
    let colon = line.find(':')?;
    let (head, value) = (&line[..colon], &line[colon + 1..]);
    let mut parts = head.split(';');
    let name = parts.next()?.trim().to_ascii_uppercase();
    if name.is_empty() {
        return None;
    }
    let mut params = BTreeMap::new();
    for part in parts {
        if let Some((key, val)) = part.split_once('=') {
            params.insert(key.trim().to_ascii_uppercase(), val.trim().to_string());
        }
    }
    Some(Property {
        name,
        params,
        value: unescape_text(value),
    })
}

pub(crate) fn unescape_text(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut chars = value.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '\\' {
            out.push(c);
            continue;
        }
        match chars.peek() {
            Some('n') | Some('N') => {
                out.push('\n');
                chars.next();
            }
            Some(',') => {
                out.push(',');
                chars.next();
            }
            Some(';') => {
                out.push(';');
                chars.next();
            }
            Some('\\') => {
                out.push('\\');
                chars.next();
            }
            _ => out.push('\\'),
        }
    }
    out
}

/// Normalizes an ICS `DATE` (`YYYYMMDD`) or `DATE-TIME` (`YYYYMMDD[T]HHMMSS[Z]`)
/// value to ISO 8601. Returns `None` if malformed.
fn normalize_datetime(raw: &str, is_date_value: bool) -> Option<(String, bool)> {
    let raw = raw.trim();
    let looks_like_date_only = raw.len() == 8 && raw.chars().all(|c| c.is_ascii_digit());
    if is_date_value || looks_like_date_only {
        if !looks_like_date_only {
            return None;
        }
        return Some((
            format!("{}-{}-{}", &raw[0..4], &raw[4..6], &raw[6..8]),
            true,
        ));
    }

    let (date_part, time_part) = raw.split_once('T')?;
    if date_part.len() != 8 || !date_part.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let zulu = time_part.ends_with('Z');
    let time_digits = time_part.trim_end_matches('Z');
    if time_digits.len() < 6 || !time_digits[..6].chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let iso = format!(
        "{}-{}-{}T{}:{}:{}{}",
        &date_part[0..4],
        &date_part[4..6],
        &date_part[6..8],
        &time_digits[0..2],
        &time_digits[2..4],
        &time_digits[4..6],
        if zulu { "Z" } else { "" },
    );
    Some((iso, false))
}

fn apply_property(event: &mut IcsEvent, property: &Property) {
    match property.name.as_str() {
        "UID" => event.uid = Some(property.value.clone()),
        "SUMMARY" => event.summary = Some(property.value.clone()),
        "DESCRIPTION" => event.description = Some(property.value.clone()),
        "LOCATION" => event.location = Some(property.value.clone()),
        "STATUS" => event.status = Some(property.value.clone()),
        "ORGANIZER" => {
            let value = property.params.get("CN").cloned().unwrap_or_else(|| {
                property
                    .value
                    .trim_start_matches("mailto:")
                    .trim_start_matches("MAILTO:")
                    .to_string()
            });
            event.organizer = Some(value);
        }
        "RRULE" => event.rrule = Some(property.value.clone()),
        "DTSTART" => {
            let is_date = property
                .params
                .get("VALUE")
                .map(|v| v == "DATE")
                .unwrap_or(false);
            if let Some((iso, all_day)) = normalize_datetime(&property.value, is_date) {
                event.start = Some(iso);
                event.all_day = event.all_day || all_day;
            }
        }
        "DTEND" => {
            let is_date = property
                .params
                .get("VALUE")
                .map(|v| v == "DATE")
                .unwrap_or(false);
            if let Some((iso, _all_day)) = normalize_datetime(&property.value, is_date) {
                event.end = Some(iso);
            }
        }
        _ => {}
    }
}

/// Parses every `VEVENT` block across (possibly concatenated) `VCALENDAR`s in
/// `contents`. Events without a usable `DTSTART` are dropped -- the caller has
/// no day to file them under. A single malformed `VEVENT` does not abort the
/// rest of the import.
pub(crate) fn parse_events(contents: &str) -> Vec<IcsEvent> {
    let lines = unfold_lines(contents);
    let mut events = Vec::new();
    let mut current: Option<IcsEvent> = None;
    let mut calendar_name: Option<String> = None;

    for line in &lines {
        let Some(property) = parse_property_line(line) else {
            continue;
        };
        match property.name.as_str() {
            "BEGIN" if property.value.eq_ignore_ascii_case("VEVENT") => {
                current = Some(IcsEvent::default());
            }
            "END" if property.value.eq_ignore_ascii_case("VEVENT") => {
                if let Some(mut event) = current.take() {
                    if event.calendar_source.is_none() {
                        event.calendar_source = calendar_name.clone();
                    }
                    if event.start.is_some() {
                        events.push(event);
                    }
                }
            }
            "X-WR-CALNAME" if current.is_none() => {
                calendar_name = Some(property.value.clone());
            }
            _ => {
                if let Some(event) = current.as_mut() {
                    apply_property(event, &property);
                }
            }
        }
    }
    events
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_a_single_timed_event() {
        let ics = "BEGIN:VCALENDAR\r\n\
VERSION:2.0\r\n\
X-WR-CALNAME:Work\r\n\
BEGIN:VEVENT\r\n\
UID:abc-123\r\n\
SUMMARY:Team sync\r\n\
DTSTART:20260814T090000Z\r\n\
DTEND:20260814T100000Z\r\n\
LOCATION:Room 4\r\n\
DESCRIPTION:Weekly sync\\, all hands\r\n\
END:VEVENT\r\n\
END:VCALENDAR\r\n";
        let events = parse_events(ics);
        assert_eq!(events.len(), 1);
        let event = &events[0];
        assert_eq!(event.uid.as_deref(), Some("abc-123"));
        assert_eq!(event.summary.as_deref(), Some("Team sync"));
        assert_eq!(event.start.as_deref(), Some("2026-08-14T09:00:00Z"));
        assert_eq!(event.end.as_deref(), Some("2026-08-14T10:00:00Z"));
        assert_eq!(event.location.as_deref(), Some("Room 4"));
        assert_eq!(event.description.as_deref(), Some("Weekly sync, all hands"));
        assert!(!event.all_day);
        assert_eq!(event.calendar_source.as_deref(), Some("Work"));
    }

    #[test]
    fn parses_an_all_day_event() {
        let ics = "BEGIN:VCALENDAR\r\n\
BEGIN:VEVENT\r\n\
UID:holiday-1\r\n\
SUMMARY:Public Holiday\r\n\
DTSTART;VALUE=DATE:20260814\r\n\
DTEND;VALUE=DATE:20260815\r\n\
END:VEVENT\r\n\
END:VCALENDAR\r\n";
        let events = parse_events(ics);
        assert_eq!(events.len(), 1);
        assert!(events[0].all_day);
        assert_eq!(events[0].start.as_deref(), Some("2026-08-14"));
        assert_eq!(events[0].end.as_deref(), Some("2026-08-15"));
    }

    #[test]
    fn unfolds_continuation_lines() {
        let ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:1\r\nDTSTART:20260814T090000Z\r\nSUMMARY:Long \r\n title\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        let events = parse_events(ics);
        assert_eq!(events[0].summary.as_deref(), Some("Long title"));
    }

    #[test]
    fn parses_multiple_events() {
        let ics = "BEGIN:VCALENDAR\r\n\
BEGIN:VEVENT\r\nUID:1\r\nSUMMARY:First\r\nDTSTART:20260814T090000Z\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nUID:2\r\nSUMMARY:Second\r\nDTSTART:20260815T090000Z\r\nEND:VEVENT\r\n\
END:VCALENDAR\r\n";
        let events = parse_events(ics);
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].uid.as_deref(), Some("1"));
        assert_eq!(events[1].uid.as_deref(), Some("2"));
    }

    #[test]
    fn skips_events_without_dtstart() {
        let ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:no-start\r\nSUMMARY:Missing start\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        assert!(parse_events(ics).is_empty());
    }

    #[test]
    fn organizer_prefers_cn_param_over_mailto_value() {
        let ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:1\r\nDTSTART:20260814T090000Z\r\nORGANIZER;CN=Ada Lovelace:mailto:ada@example.com\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        let events = parse_events(ics);
        assert_eq!(events[0].organizer.as_deref(), Some("Ada Lovelace"));
    }

    #[test]
    fn display_title_falls_back_when_summary_missing() {
        let event = IcsEvent::default();
        assert_eq!(event.display_title(), "Untitled event");
    }

    #[test]
    fn to_fields_includes_calendar_event_tag_and_body_text() {
        let event = IcsEvent {
            description: Some("Notes".to_string()),
            ..IcsEvent::default()
        };
        let fields = event.to_fields();
        assert_eq!(
            fields.get("tags").map(String::as_str),
            Some("[[CalendarEvent]]")
        );
        assert_eq!(fields.get("text").map(String::as_str), Some("Notes"));
        assert_eq!(
            fields.get("calendar-all-day").map(String::as_str),
            Some("no")
        );
    }
}
