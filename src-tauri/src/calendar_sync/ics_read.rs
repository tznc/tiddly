//! Reads one calendar object, keeping each line as it was so that an edit can leave it alone.

use chrono::{DateTime, Datelike, Duration, NaiveDate, NaiveDateTime, SecondsFormat, Weekday};
use chrono_tz::Tz;

use super::event::{EventData, When};
use super::ms_recurrence::iana_name;
use super::zone::{from_clock, to_clock, zone_or_local};
use crate::ics::unescape_text;

pub(super) const CLOCK: &str = "%Y%m%dT%H%M%S";

/// One unfolded line. `raw` is the text as it was, folds and line ends included.
pub(super) struct Line {
    pub raw: String,
    pub name: String,
    pub params: Vec<String>,
    pub value: String,
}

impl Line {
    pub(super) fn parse(raw: String) -> Self {
        let mut flat = String::new();
        for (index, part) in raw.lines().enumerate() {
            flat.push_str(if index == 0 { part } else { &part[1..] });
        }
        // A quoted parameter can hold `:` and `;`.
        let mut quoted = false;
        let mut head = Vec::new();
        let (mut from, mut value) = (0, String::new());
        for (at, c) in flat.char_indices() {
            match c {
                '"' => quoted = !quoted,
                ';' | ':' if !quoted => {
                    head.push(flat[from..at].to_string());
                    from = at + 1;
                    if c == ':' {
                        value = flat[from..].to_string();
                        break;
                    }
                }
                _ => {}
            }
        }
        let mut head = head.into_iter();
        let name = head.next().unwrap_or_default().to_ascii_uppercase();
        Self {
            raw,
            name,
            params: head.collect(),
            value,
        }
    }

    pub(super) fn param(&self, key: &str) -> Option<&str> {
        self.params.iter().find_map(|param| {
            let (name, value) = param.split_once('=')?;
            name.eq_ignore_ascii_case(key)
                .then(|| value.trim_matches('"'))
        })
    }

    pub(super) fn is(&self, name: &str, value: &str) -> bool {
        self.name == name && self.value.eq_ignore_ascii_case(value)
    }
}

pub(super) fn lines(ics: &str) -> Vec<Line> {
    let mut raw: Vec<String> = Vec::new();
    for part in ics.split_inclusive('\n') {
        match raw.last_mut() {
            Some(last) if part.starts_with([' ', '\t']) => last.push_str(part),
            _ => raw.push(part.to_string()),
        }
    }
    raw.into_iter().map(Line::parse).collect()
}

/// Every component called `name`, as the indices of its `BEGIN` and `END` lines.
pub(super) fn components(lines: &[Line], name: &str) -> Vec<(usize, usize)> {
    let mut found = Vec::new();
    let mut begin = None;
    for (index, line) in lines.iter().enumerate() {
        if line.is("BEGIN", name) {
            begin = Some(index);
        } else if line.is("END", name) {
            found.extend(begin.take().map(|begin| (begin, index)));
        }
    }
    found
}

/// The indices of a component's own properties, without those of components inside it.
pub(super) fn properties(lines: &[Line], (begin, end): (usize, usize)) -> Vec<usize> {
    let mut depth = 0;
    let mut own = Vec::new();
    for (index, line) in lines.iter().enumerate().take(end).skip(begin + 1) {
        match line.name.as_str() {
            "BEGIN" => depth += 1,
            "END" => depth -= 1,
            _ if depth == 0 => own.push(index),
            _ => {}
        }
    }
    own
}

pub(super) fn property<'a>(lines: &'a [Line], own: &[usize], name: &str) -> Option<&'a Line> {
    own.iter()
        .map(|i| &lines[*i])
        .find(|line| line.name == name)
}

/// The event itself. The other `VEVENT`s change single occurrences of it. An invitation to one day
/// of a series has only that day.
pub(super) fn master(lines: &[Line]) -> Option<(usize, usize)> {
    let events = components(lines, "VEVENT");
    let is_day =
        |c: &(usize, usize)| property(lines, &properties(lines, *c), "RECURRENCE-ID").is_some();
    let series = events.iter().find(|c| !is_day(c));
    series.or(events.first()).copied()
}

fn offset_seconds(value: &str) -> Option<i64> {
    let sign = if value.starts_with('-') { -1 } else { 1 };
    let hours: i64 = value.get(1..3)?.parse().ok()?;
    let minutes: i64 = value.get(3..5)?.parse().ok()?;
    Some(sign * (hours * 3600 + minutes * 60))
}

/// When a yearly `BYMONTH`/`BYDAY` rule falls in `year`.
fn yearly(rule: &str, start: NaiveDateTime, year: i32) -> Option<NaiveDateTime> {
    let part = |key: &str| rule.split(';').find_map(|p| p.strip_prefix(key));
    let month: u32 = part("BYMONTH=")?.parse().ok()?;
    let day = part("BYDAY=")?;
    let split = day.len().checked_sub(2)?;
    let (nth, code) = (day.get(..split)?, day.get(split..)?);
    let nth: i32 = nth.parse().ok()?;
    let weekday = (0..7)
        .map(|n| Weekday::try_from(n).unwrap_or(Weekday::Mon))
        .find(|day| day.to_string()[..2].eq_ignore_ascii_case(code))?;
    let count = |n: u8| NaiveDate::from_weekday_of_month_opt(year, month, weekday, n);
    let date = if nth > 0 {
        count(u8::try_from(nth).ok()?)
    } else {
        count(5).or_else(|| count(4))
    }?;
    Some(date.and_time(start.time()))
}

/// A clock time in a zone that only the file describes, from its `VTIMEZONE` rules.
fn by_rules(lines: &[Line], zone: (usize, usize), clock: NaiveDateTime) -> Option<String> {
    let mut onsets = Vec::new();
    for kind in ["STANDARD", "DAYLIGHT"] {
        for (begin, end) in components(&lines[zone.0..=zone.1], kind) {
            let own = properties(lines, (zone.0 + begin, zone.0 + end));
            let value = |name| property(lines, &own, name).map(|l| l.value.as_str());
            let start = NaiveDateTime::parse_from_str(value("DTSTART")?, CLOCK).ok()?;
            let offset = offset_seconds(value("TZOFFSETTO")?)?;
            match value("RRULE") {
                Some(rule) => onsets.extend(
                    [clock.year() - 1, clock.year()]
                        .into_iter()
                        .filter_map(|year| yearly(rule, start, year))
                        .filter(|onset| *onset >= start)
                        .map(|onset| (onset, offset)),
                ),
                None => onsets.push((start, offset)),
            }
        }
    }
    onsets.sort();
    let at = onsets.iter().rev().find(|(onset, _)| *onset <= clock);
    let (_, offset) = at.or_else(|| onsets.first())?;
    let instant = clock - Duration::seconds(*offset);
    Some(instant.and_utc().to_rfc3339_opts(SecondsFormat::Secs, true))
}

/// The zone of a `TZID`: a Windows name, or an IANA name, also inside a path like
/// `/mozilla.org/.../Europe/Paris`.
pub(super) fn known_zone(name: &str) -> Option<Tz> {
    let parts: Vec<&str> = iana_name(name).split('/').collect();
    (0..parts.len()).find_map(|from| parts[from..].join("/").parse().ok())
}

/// A `DTSTART` or `DTEND` as a date or a UTC instant, and the zone it is written in.
fn read_time(lines: &[Line], line: &Line) -> Option<(String, bool, String)> {
    let value = line.value.trim();
    if value.len() == 8 {
        let date = NaiveDate::parse_from_str(value, "%Y%m%d").ok()?;
        return Some((date.to_string(), true, String::new()));
    }
    let clock = NaiveDateTime::parse_from_str(value.trim_end_matches('Z'), CLOCK).ok()?;
    if value.ends_with('Z') {
        return Some((from_clock(clock, Tz::UTC)?, false, "UTC".into()));
    }
    let Some(tzid) = line.param("TZID") else {
        return Some((from_clock(clock, zone_or_local(""))?, false, String::new()));
    };
    let rules = components(lines, "VTIMEZONE")
        .into_iter()
        .find(|c| property(lines, &properties(lines, *c), "TZID").is_some_and(|l| l.value == tzid));
    let zone = known_zone(tzid).or_else(|| {
        let own = properties(lines, rules?);
        known_zone(&property(lines, &own, "X-LIC-LOCATION")?.value)
    });
    if let Some(zone) = zone {
        return Some((from_clock(clock, zone)?, false, zone.name().into()));
    }
    let instant = rules.and_then(|rules| by_rules(lines, rules, clock));
    let instant = instant.or_else(|| from_clock(clock, zone_or_local("")))?;
    Some((instant, false, String::new()))
}

/// The end that a `DURATION` gives. Days keep the clock time; hours are exact.
fn after_duration(start: &str, duration: &str, all_day: bool, zone: &str) -> Option<String> {
    let (mut days, mut seconds, mut number) = (0i64, 0i64, 0i64);
    for c in duration.trim_start_matches(['+', 'P']).chars() {
        let (total, unit) = match c {
            '0'..='9' => {
                number = number.checked_mul(10)? + i64::from(c as u8 - b'0');
                continue;
            }
            'T' => continue,
            'W' => (&mut days, 7),
            'D' => (&mut days, 1),
            'H' => (&mut seconds, 3600),
            'M' => (&mut seconds, 60),
            'S' => (&mut seconds, 1),
            _ => return None,
        };
        *total = total.checked_add(std::mem::take(&mut number).checked_mul(unit)?)?;
    }
    let days = Duration::try_days(days)?;
    if all_day {
        let date: NaiveDate = start.parse().ok()?;
        return Some(date.checked_add_signed(days)?.to_string());
    }
    let zone = zone_or_local(zone);
    let later = from_clock(to_clock(start, zone)?.checked_add_signed(days)?, zone)?;
    let end = DateTime::parse_from_rfc3339(&later).ok()?.to_utc();
    let end = end.checked_add_signed(Duration::try_seconds(seconds)?)?;
    Some(end.to_rfc3339_opts(SecondsFormat::Secs, true))
}

/// The uid and the event of a calendar object; `None` without an event that has a start.
pub(crate) fn read(ics: &str) -> Option<(String, EventData)> {
    let lines = lines(ics);
    let own = properties(&lines, master(&lines)?);
    let value = |name| property(&lines, &own, name).map(|l| l.value.as_str());
    let text = |name| value(name).map(unescape_text).unwrap_or_default();
    let (start, all_day, zone) = read_time(&lines, property(&lines, &own, "DTSTART")?)?;
    let end = match property(&lines, &own, "DTEND") {
        Some(line) => read_time(&lines, line).map(|time| time.0),
        None => value("DURATION").and_then(|d| after_duration(&start, d, all_day, &zone)),
    };
    let end = if all_day {
        let next = start.parse::<NaiveDate>().ok()?.succ_opt()?.to_string();
        end.map_or(next.clone(), |end| end.max(next))
    } else {
        match end {
            Some(end) if end >= start => end,
            _ => start.clone(),
        }
    };
    let event = EventData {
        title: text("SUMMARY"),
        when: When {
            start,
            end,
            all_day,
            time_zone: if all_day { String::new() } else { zone },
            rrule: value("RRULE").unwrap_or_default().to_string(),
        },
        location: text("LOCATION"),
        description: text("DESCRIPTION"),
        status: text("STATUS").to_ascii_lowercase(),
    };
    Some((text("UID"), event.tidy()))
}
