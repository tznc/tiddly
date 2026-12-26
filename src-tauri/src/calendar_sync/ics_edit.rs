//! Writes an event into a calendar object. An edit rewrites only the lines of the values that
//! changed, so alarms, attendees, overrides and unknown properties stay as they are.

use chrono::{DateTime, Datelike, Duration, NaiveDate, NaiveDateTime, Offset, TimeZone, Utc};
use chrono_tz::Tz;

use super::event::{EventData, When};
use super::ics_read::{components, known_zone, lines, master, properties, property, Line, CLOCK};
use super::zone::{to_clock, zone_or_local};

/// A value on one line: no control character can start a second property.
fn clean(value: &str) -> String {
    value.chars().filter(|c| !c.is_control()).collect()
}

fn escape(value: &str) -> String {
    let value = value.replace("\r\n", "\n").replace('\r', "\n");
    value
        .split('\n')
        .map(|line| {
            let line = line.replace('\\', "\\\\");
            let line = line.replace(';', "\\;").replace(',', "\\,");
            line.chars()
                .filter(|c| *c == '\t' || !c.is_control())
                .collect::<String>()
        })
        .collect::<Vec<_>>()
        .join("\\n")
}

/// A line folded at 75 octets, between characters.
fn fold(line: &str, ending: &str) -> String {
    let mut out = String::new();
    let mut length = 0;
    for c in line.chars() {
        if length + c.len_utf8() > 75 {
            out.push_str(ending);
            out.push(' ');
            length = 1;
        }
        length += c.len_utf8();
        out.push(c);
    }
    out + ending
}

struct Object {
    lines: Vec<Line>,
    ending: &'static str,
}

impl Object {
    fn new(ics: &str) -> Self {
        let ending = if ics.contains("\r\n") { "\r\n" } else { "\n" };
        Self {
            lines: lines(ics),
            ending,
        }
    }

    fn line(&self, text: &str) -> Line {
        Line::parse(fold(text, self.ending))
    }

    fn get(&self, name: &str) -> Option<&Line> {
        let own = properties(&self.lines, master(&self.lines)?);
        property(&self.lines, &own, name)
    }

    /// Sets a property of the event, or removes it. Parameters stay, but for those that
    /// `replaced` names.
    fn set(&mut self, name: &str, value: Option<(Vec<String>, String)>, replaced: &[&str]) {
        let Some(event) = master(&self.lines) else {
            return;
        };
        let mut own = properties(&self.lines, event);
        own.retain(|i| self.lines[*i].name == name);
        let Some((params, value)) = value else {
            for index in own.into_iter().rev() {
                self.lines.remove(index);
            }
            return;
        };
        let mut head = name.to_string();
        let old = own.first().map(|i| self.lines[*i].params.as_slice());
        let kept = old.unwrap_or_default().iter().filter(|param| {
            let key = param.split('=').next().unwrap_or_default();
            !replaced.iter().any(|r| key.eq_ignore_ascii_case(r))
        });
        for param in params.iter().chain(kept) {
            head = format!("{head};{param}");
        }
        let line = self.line(&format!("{head}:{value}"));
        match own.first() {
            Some(index) => self.lines[*index] = line,
            None => {
                // Properties come before the alarms.
                let inside = self.lines[event.0 + 1..event.1].iter();
                let alarm = inside.take_while(|l| l.name != "BEGIN").count();
                self.lines.insert(event.0 + 1 + alarm, line);
            }
        }
    }

    fn set_text(&mut self, name: &str, value: &str) {
        let value = (!value.is_empty()).then(|| (Vec::new(), escape(value)));
        // `ALTREP` points to a copy of the old text.
        self.set(name, value, &["ALTREP"]);
    }

    /// Writes a start or an end in the form that suits the event and the line it replaces.
    fn set_time(&mut self, name: &str, instant: &str, when: &When) {
        let old = self.get(name).or_else(|| self.get("DTSTART"));
        let tzid = old.and_then(|line| line.param("TZID"));
        let floating = old.is_some_and(|l| {
            tzid.is_none() && l.value.len() > 8 && !l.value.trim_end().ends_with('Z')
        });
        let zone = if !when.rrule.is_empty() {
            Some(zone_or_local(&when.time_zone))
        } else {
            tzid.and_then(known_zone)
        };
        let clock = |zone| to_clock(instant, zone).map(|c| c.format(CLOCK).to_string());
        let (params, value) = if when.all_day {
            (vec!["VALUE=DATE".into()], Some(instant.replace('-', "")))
        } else if let Some(zone) = zone.filter(|zone| *zone != Tz::UTC) {
            self.add_zone(zone, instant);
            (vec![format!("TZID={}", zone.name())], clock(zone))
        } else if floating && zone.is_none() {
            (Vec::new(), clock(zone_or_local("")))
        } else {
            (Vec::new(), clock(Tz::UTC).map(|c| c + "Z"))
        };
        let value = value.map(|value| (params, clean(&value)));
        self.set(name, value, &["VALUE", "TZID"]);
    }

    /// Adds the `VTIMEZONE` that RFC 5545 asks for, with the rules of the year before `instant`.
    fn add_zone(&mut self, zone: Tz, instant: &str) {
        let there = components(&self.lines, "VTIMEZONE").into_iter().any(|c| {
            let own = properties(&self.lines, c);
            property(&self.lines, &own, "TZID").is_some_and(|l| l.value == zone.name())
        });
        let first = components(&self.lines, "VEVENT").first().map(|c| c.0);
        let (false, Some(first)) = (there, first) else {
            return;
        };
        let year = instant.get(..4).and_then(|y| y.parse::<i32>().ok());
        let text = time_zone(zone, year.unwrap_or(1970) - 1);
        let lines: Vec<Line> = text.iter().map(|line| self.line(line)).collect();
        self.lines.splice(first..first, lines);
    }

    fn apply(&mut self, before: &EventData, after: &EventData) {
        if before.title != after.title {
            self.set_text("SUMMARY", &after.title);
        }
        if before.location != after.location {
            self.set_text("LOCATION", &after.location);
        }
        if before.description != after.description {
            self.set_text("DESCRIPTION", &after.description);
        }
        if before.status != after.status {
            self.set_text("STATUS", &after.status.to_ascii_uppercase());
        }
        let (old, new) = (&before.when, &after.when);
        let form = old.all_day != new.all_day
            || old.time_zone != new.time_zone
            || old.rrule.is_empty() != new.rrule.is_empty();
        let duration = self.get("DURATION").is_some();
        let start = form || old.start != new.start;
        let end = form || old.end != new.end || (duration && start);
        if start {
            self.set_time("DTSTART", &new.start, new);
        }
        if end {
            self.set("DURATION", None, &[]);
            if new.end == new.start {
                self.set("DTEND", None, &[]);
            } else {
                self.set_time("DTEND", &new.end, new);
            }
        }
        if old.rrule != new.rrule {
            let rule = (!new.rrule.is_empty()).then(|| (Vec::new(), clean(&new.rrule)));
            self.set("RRULE", rule, &[]);
        }
    }

    fn text(&self) -> String {
        self.lines.iter().map(|line| line.raw.as_str()).collect()
    }
}

fn time_zone(zone: Tz, year: i32) -> Vec<String> {
    let offset = |at: NaiveDateTime| zone.offset_from_utc_datetime(&at).fix().local_minus_utc();
    let written = |seconds: i32| {
        let sign = if seconds < 0 { '-' } else { '+' };
        let minutes = seconds.abs() / 60;
        format!("{sign}{:02}{:02}", minutes / 60, minutes % 60)
    };
    let mut at = NaiveDate::from_ymd_opt(year, 1, 1)
        .unwrap_or_default()
        .and_time(Default::default());
    let mut old = offset(at);
    let mut changes = Vec::new();
    while at.year() <= year {
        at += Duration::minutes(15);
        let new = offset(at);
        if new != old {
            changes.push((at + Duration::seconds(old.into()), old, new));
            old = new;
        }
    }
    let mut out = vec!["BEGIN:VTIMEZONE".into(), format!("TZID:{}", zone.name())];
    let mut add = |kind: &str, start: String, from: i32, to: i32, rule: Option<String>| {
        out.push(format!("BEGIN:{kind}"));
        out.push(format!("DTSTART:{start}"));
        out.push(format!("TZOFFSETFROM:{}", written(from)));
        out.push(format!("TZOFFSETTO:{}", written(to)));
        out.extend(rule);
        out.push(format!("END:{kind}"));
    };
    if changes.is_empty() {
        add("STANDARD", "19700101T000000".into(), old, old, None);
    }
    for (clock, from, to) in changes {
        let kind = if to > from { "DAYLIGHT" } else { "STANDARD" };
        let last = (clock + Duration::days(7)).month() != clock.month();
        let nth = if last {
            -1
        } else {
            (clock.day0() / 7 + 1) as i32
        };
        let day = clock.weekday().to_string()[..2].to_ascii_uppercase();
        let month = clock.month();
        let rule = format!("RRULE:FREQ=YEARLY;BYMONTH={month};BYDAY={nth}{day}");
        add(kind, clock.format(CLOCK).to_string(), from, to, Some(rule));
    }
    out.push("END:VTIMEZONE".into());
    out
}

fn stamp(now: DateTime<Utc>) -> String {
    now.format("%Y%m%dT%H%M%SZ").to_string()
}

/// Why the times of a series cannot be changed here, if they cannot.
fn fixed_times(object: &Object) -> Option<&'static str> {
    let changes_days = ["RECURRENCE-ID", "EXDATE", "RDATE"];
    if object
        .lines
        .iter()
        .any(|line| changes_days.contains(&line.name.as_str()))
    {
        // They name days by their old time, and would not match the new one.
        return Some("Some of its days were changed or cancelled. Move it in the calendar.");
    }
    let zone = object.get("DTSTART")?.param("TZID")?;
    // The rule counts days in that zone.
    known_zone(zone)
        .is_none()
        .then_some("Its time zone is not known. Move it in the calendar.")
}

/// `ics` with the difference between `before` and `after` written into it.
pub(crate) fn write(
    ics: &str,
    before: &EventData,
    after: &EventData,
    now: DateTime<Utc>,
) -> Result<String, String> {
    let mut object = Object::new(ics);
    let (old, new) = (&before.when, &after.when);
    let same_start =
        (&old.start, old.all_day, &old.time_zone) == (&new.start, new.all_day, &new.time_zone);
    if !old.rrule.is_empty() && !same_start {
        if let Some(reason) = fixed_times(&object) {
            return Err(reason.to_string());
        }
    }
    object.apply(before, after);
    if object.text() == ics {
        return Ok(ics.to_string());
    }
    // Attendees are told of a new time or status by a higher number.
    if before.when != after.when || before.status != after.status {
        let old = object
            .get("SEQUENCE")
            .and_then(|l| l.value.trim().parse().ok());
        let next: u32 = old.unwrap_or(0u32).saturating_add(1);
        object.set("SEQUENCE", Some((Vec::new(), next.to_string())), &[]);
    }
    for name in ["DTSTAMP", "LAST-MODIFIED"] {
        object.set(name, Some((Vec::new(), stamp(now))), &[]);
    }
    Ok(object.text())
}

/// A new calendar object.
pub(crate) fn new_object(uid: &str, event: &EventData, now: DateTime<Utc>) -> String {
    let skeleton = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Tiddly//Calendar//EN",
        "BEGIN:VEVENT",
        &format!("UID:{}", escape(uid)),
        &format!("DTSTAMP:{}", stamp(now)),
        "END:VEVENT",
        "END:VCALENDAR",
    ];
    let text: String = skeleton.iter().map(|line| fold(line, "\r\n")).collect();
    let mut object = Object::new(&text);
    object.apply(&EventData::default(), event);
    object.text()
}
