//! Repeat rules and time zone names as Microsoft Graph writes them.

use chrono::{Datelike, Duration, NaiveDate, NaiveDateTime, Weekday};
use chrono_tz::Tz;
use serde_json::{json, Value};

use super::zone::{from_clock, to_clock};

const CODES: [&str; 7] = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
const DAYS: [&str; 7] = [
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
    "sunday",
];
/// `BYSETPOS` and the number before a `BYDAY` day, and Graph's name for each.
const INDEXES: [(i32, &str); 5] = [
    (1, "first"),
    (2, "second"),
    (3, "third"),
    (4, "fourth"),
    (-1, "last"),
];

const REFUSED: &str = "Microsoft calendars cannot repeat an event in this way.";

fn day_name(code: &str) -> Option<&'static str> {
    Some(DAYS[CODES.iter().position(|c| *c == code)?])
}

fn index_name(number: i32) -> Option<&'static str> {
    INDEXES.iter().find(|i| i.0 == number).map(|i| i.1)
}

/// `2TU` as `(Some(2), "tuesday")`.
fn by_day(item: &str) -> Option<(Option<i32>, &'static str)> {
    let (number, code) = item.split_at_checked(item.len().checked_sub(2)?)?;
    let number = match number {
        "" => None,
        number => Some(number.parse().ok()?),
    };
    Some((number, day_name(code)?))
}

fn weekday_name(day: Weekday) -> &'static str {
    DAYS[day.num_days_from_monday() as usize]
}

/// The last day, in the event's zone, on which `until` still lets an occurrence start.
fn end_date(until: &str, start: NaiveDateTime, zone: Tz, all_day: bool) -> Option<NaiveDate> {
    let date = NaiveDate::parse_from_str(until.get(..8)?, "%Y%m%d").ok()?;
    if all_day || until.len() == 8 {
        return Some(date);
    }
    let clock = NaiveDateTime::parse_from_str(until.trim_end_matches('Z'), "%Y%m%dT%H%M%S").ok()?;
    let clock = if until.ends_with('Z') {
        to_clock(&format!("{}Z", clock.format("%Y-%m-%dT%H:%M:%S")), zone)?
    } else {
        clock
    };
    if clock.time() < start.time() {
        clock.date().pred_opt()
    } else {
        Some(clock.date())
    }
}

/// The Graph `recurrence` of an event that starts at `start`, a clock time in `zone`.
pub(super) fn to_graph(
    rrule: &str,
    start: NaiveDateTime,
    zone: Tz,
    all_day: bool,
) -> Result<Value, String> {
    convert(rrule, start, zone, all_day).ok_or_else(|| REFUSED.to_string())
}

fn convert(rrule: &str, start: NaiveDateTime, zone: Tz, all_day: bool) -> Option<Value> {
    let (mut freq, mut interval, mut count, mut until) = ("", 1u32, None, None);
    let (mut days, mut month_day, mut month) = (Vec::new(), None, None);
    let (mut position, mut week_start) = (None, "monday");
    for part in rrule.split(';').filter(|part| !part.is_empty()) {
        let (name, value) = part.split_once('=')?;
        match name {
            "FREQ" => freq = value,
            "INTERVAL" => interval = value.parse().ok().filter(|n| *n > 0)?,
            "COUNT" => count = Some(value.parse::<u32>().ok().filter(|n| *n > 0)?),
            "UNTIL" => until = Some(end_date(value, start, zone, all_day)?),
            "WKST" => week_start = day_name(value)?,
            "BYDAY" => days = value.split(',').map(by_day).collect::<Option<Vec<_>>>()?,
            "BYMONTHDAY" => month_day = Some(value.parse().ok().filter(|d| (1..=31).contains(d))?),
            "BYMONTH" => month = Some(value.parse().ok().filter(|m| (1..=12).contains(m))?),
            "BYSETPOS" => position = Some(value.parse::<i32>().ok()?),
            _ => return None,
        }
    }
    let names: Vec<&str> = days.iter().map(|day| day.1).collect();
    let plain = days.iter().all(|day| day.0.is_none()) && position.is_none();
    let mut pattern = match freq {
        "DAILY" if days.is_empty() && month_day.or(month).is_none() && position.is_none() => {
            json!({"type": "daily"})
        }
        // Every day that is one of these is the same as every week on these.
        "WEEKLY" | "DAILY"
            if plain && month_day.or(month).is_none() && (freq == "WEEKLY" || interval == 1) =>
        {
            let names = if names.is_empty() {
                vec![weekday_name(start.weekday())]
            } else {
                names
            };
            json!({"type": "weekly", "daysOfWeek": names, "firstDayOfWeek": week_start})
        }
        "MONTHLY" | "YEARLY" => {
            let yearly = freq == "YEARLY";
            // Without BYMONTH, a yearly BYDAY or BYMONTHDAY counts through the whole year.
            if (!yearly && month.is_some())
                || (yearly && month.is_none() && (!days.is_empty() || month_day.is_some()))
            {
                return None;
            }
            let mut pattern = if days.is_empty() {
                if position.is_some() {
                    return None;
                }
                let day = month_day.unwrap_or(start.day());
                // Outlook takes the last day of a month that is too short; an RRULE skips it.
                let shortest = match (yearly, month.unwrap_or(start.month())) {
                    (false, _) | (true, 2) => 28,
                    (true, 4 | 6 | 9 | 11) => 30,
                    _ => 31,
                };
                if day > shortest {
                    return None;
                }
                json!({"type": "absolute", "dayOfMonth": day})
            } else {
                let number = match (days[0].0, position) {
                    (Some(number), None) if days.len() == 1 => number,
                    (None, Some(number)) if days.iter().all(|day| day.0.is_none()) => number,
                    _ => return None,
                };
                if month_day.is_some() {
                    return None;
                }
                json!({"type": "relative", "daysOfWeek": names, "index": index_name(number)?})
            };
            let kind = pattern["type"].as_str()?;
            let period = if yearly { "Yearly" } else { "Monthly" };
            pattern["type"] = json!(format!("{kind}{period}"));
            if yearly {
                pattern["month"] = json!(month.unwrap_or(start.month()));
            }
            pattern
        }
        _ => return None,
    };
    pattern["interval"] = json!(interval);
    let mut range = json!({
        "startDate": start.date().to_string(),
        "recurrenceTimeZone": if all_day { "UTC" } else { zone.name() },
    });
    match (count, until) {
        (None, None) => range["type"] = json!("noEnd"),
        (Some(count), None) => {
            range["type"] = json!("numbered");
            range["numberOfOccurrences"] = json!(count);
        }
        (None, Some(date)) => {
            range["type"] = json!("endDate");
            range["endDate"] = json!(date.to_string());
        }
        _ => return None,
    }
    Some(json!({"pattern": pattern, "range": range}))
}

/// The `RRULE` value of a Graph `recurrence`.
pub(super) fn from_graph(recurrence: &Value, zone: Tz, all_day: bool) -> Option<String> {
    let (pattern, range) = (&recurrence["pattern"], &recurrence["range"]);
    let code = |day: &Value| {
        let day = day.as_str()?;
        DAYS.iter()
            .position(|name| name.eq_ignore_ascii_case(day))
            .map(|at| CODES[at])
    };
    let days = || {
        let days = pattern["daysOfWeek"].as_array()?;
        Some(days.iter().map(code).collect::<Option<Vec<_>>>()?.join(","))
    };
    let kind = pattern["type"].as_str()?;
    let mut parts = vec![format!(
        "FREQ={}",
        match kind {
            "daily" => "DAILY",
            "weekly" => "WEEKLY",
            "absoluteMonthly" | "relativeMonthly" => "MONTHLY",
            "absoluteYearly" | "relativeYearly" => "YEARLY",
            _ => return None,
        }
    )];
    let interval = pattern["interval"].as_u64().unwrap_or(1);
    if interval > 1 {
        parts.push(format!("INTERVAL={interval}"));
    }
    if kind.ends_with("Yearly") {
        parts.push(format!("BYMONTH={}", pattern["month"].as_u64()?));
    }
    if kind == "weekly" {
        parts.push(format!("BYDAY={}", days()?));
        // It changes the dates only when weeks are skipped.
        if let Some(first) = code(&pattern["firstDayOfWeek"]).filter(|c| *c != "MO") {
            if interval > 1 {
                parts.push(format!("WKST={first}"));
            }
        }
    } else if kind.starts_with("absolute") {
        parts.push(format!("BYMONTHDAY={}", pattern["dayOfMonth"].as_u64()?));
    } else if kind.starts_with("relative") {
        let index = pattern["index"].as_str().unwrap_or("first");
        let number = INDEXES.iter().find(|i| i.1.eq_ignore_ascii_case(index))?.0;
        let days = days()?;
        if days.contains(',') {
            parts.push(format!("BYDAY={days};BYSETPOS={number}"));
        } else {
            parts.push(format!("BYDAY={number}{days}"));
        }
    }
    match range["type"].as_str()? {
        "noEnd" => {}
        "numbered" => parts.push(format!("COUNT={}", range["numberOfOccurrences"].as_u64()?)),
        "endDate" => {
            let date: NaiveDate = range["endDate"].as_str()?.parse().ok()?;
            let until = if all_day {
                date.format("%Y%m%d").to_string()
            } else {
                let last = date.and_hms_opt(0, 0, 0)? + Duration::seconds(24 * 60 * 60 - 1);
                from_clock(last, zone)?.replace(['-', ':'], "")
            };
            parts.push(format!("UNTIL={until}"));
        }
        _ => return None,
    }
    Some(parts.join(";"))
}

/// The IANA name of a Windows time zone. Any other name is returned as it is.
pub(super) fn iana_name(name: &str) -> &str {
    let mut rows = WINDOWS_ZONES.lines().filter_map(|row| row.split_once('='));
    rows.find(|row| row.0 == name).map_or(name, |row| row.1)
}

/// Unicode CLDR `windowsZones.xml`, territory 001.
const WINDOWS_ZONES: &str = "\
Dateline Standard Time=Etc/GMT+12
UTC-11=Etc/GMT+11
Aleutian Standard Time=America/Adak
Hawaiian Standard Time=Pacific/Honolulu
Marquesas Standard Time=Pacific/Marquesas
Alaskan Standard Time=America/Anchorage
UTC-09=Etc/GMT+9
Pacific Standard Time (Mexico)=America/Tijuana
UTC-08=Etc/GMT+8
Pacific Standard Time=America/Los_Angeles
US Mountain Standard Time=America/Phoenix
Mountain Standard Time (Mexico)=America/Mazatlan
Mountain Standard Time=America/Denver
British Columbia Standard Time=America/Vancouver
Yukon Standard Time=America/Whitehorse
Alberta Standard Time=America/Edmonton
Central America Standard Time=America/Guatemala
Central Standard Time=America/Chicago
Easter Island Standard Time=Pacific/Easter
Central Standard Time (Mexico)=America/Mexico_City
Canada Central Standard Time=America/Regina
Manitoba Standard Time=America/Winnipeg
SA Pacific Standard Time=America/Bogota
Eastern Standard Time (Mexico)=America/Cancun
Eastern Standard Time=America/New_York
Haiti Standard Time=America/Port-au-Prince
Cuba Standard Time=America/Havana
US Eastern Standard Time=America/Indianapolis
Turks And Caicos Standard Time=America/Grand_Turk
Paraguay Standard Time=America/Asuncion
Atlantic Standard Time=America/Halifax
Venezuela Standard Time=America/Caracas
Central Brazilian Standard Time=America/Cuiaba
SA Western Standard Time=America/La_Paz
Pacific SA Standard Time=America/Santiago
Newfoundland Standard Time=America/St_Johns
Tocantins Standard Time=America/Araguaina
E. South America Standard Time=America/Sao_Paulo
SA Eastern Standard Time=America/Cayenne
Argentina Standard Time=America/Buenos_Aires
Greenland Standard Time=America/Godthab
Montevideo Standard Time=America/Montevideo
Magallanes Standard Time=America/Punta_Arenas
Saint Pierre Standard Time=America/Miquelon
Bahia Standard Time=America/Bahia
UTC-02=Etc/GMT+2
Azores Standard Time=Atlantic/Azores
Cape Verde Standard Time=Atlantic/Cape_Verde
UTC=Etc/UTC
GMT Standard Time=Europe/London
Greenwich Standard Time=Atlantic/Reykjavik
Sao Tome Standard Time=Africa/Sao_Tome
Morocco Standard Time=Africa/Casablanca
W. Europe Standard Time=Europe/Berlin
Central Europe Standard Time=Europe/Budapest
Romance Standard Time=Europe/Paris
Central European Standard Time=Europe/Warsaw
W. Central Africa Standard Time=Africa/Lagos
Jordan Standard Time=Asia/Amman
GTB Standard Time=Europe/Bucharest
Middle East Standard Time=Asia/Beirut
Egypt Standard Time=Africa/Cairo
E. Europe Standard Time=Europe/Chisinau
Syria Standard Time=Asia/Damascus
West Bank Standard Time=Asia/Hebron
South Africa Standard Time=Africa/Johannesburg
FLE Standard Time=Europe/Kiev
Israel Standard Time=Asia/Jerusalem
South Sudan Standard Time=Africa/Juba
Kaliningrad Standard Time=Europe/Kaliningrad
Sudan Standard Time=Africa/Khartoum
Libya Standard Time=Africa/Tripoli
Namibia Standard Time=Africa/Windhoek
Arabic Standard Time=Asia/Baghdad
Turkey Standard Time=Europe/Istanbul
Arab Standard Time=Asia/Riyadh
Belarus Standard Time=Europe/Minsk
Russian Standard Time=Europe/Moscow
E. Africa Standard Time=Africa/Nairobi
Iran Standard Time=Asia/Tehran
Arabian Standard Time=Asia/Dubai
Astrakhan Standard Time=Europe/Astrakhan
Azerbaijan Standard Time=Asia/Baku
Russia Time Zone 3=Europe/Samara
Mauritius Standard Time=Indian/Mauritius
Saratov Standard Time=Europe/Saratov
Georgian Standard Time=Asia/Tbilisi
Volgograd Standard Time=Europe/Volgograd
Caucasus Standard Time=Asia/Yerevan
Afghanistan Standard Time=Asia/Kabul
West Asia Standard Time=Asia/Tashkent
Ekaterinburg Standard Time=Asia/Yekaterinburg
Pakistan Standard Time=Asia/Karachi
Qyzylorda Standard Time=Asia/Qyzylorda
India Standard Time=Asia/Calcutta
Sri Lanka Standard Time=Asia/Colombo
Nepal Standard Time=Asia/Katmandu
Central Asia Standard Time=Asia/Bishkek
Bangladesh Standard Time=Asia/Dhaka
Omsk Standard Time=Asia/Omsk
Myanmar Standard Time=Asia/Rangoon
SE Asia Standard Time=Asia/Bangkok
Altai Standard Time=Asia/Barnaul
W. Mongolia Standard Time=Asia/Hovd
North Asia Standard Time=Asia/Krasnoyarsk
N. Central Asia Standard Time=Asia/Novosibirsk
Tomsk Standard Time=Asia/Tomsk
China Standard Time=Asia/Shanghai
North Asia East Standard Time=Asia/Irkutsk
Singapore Standard Time=Asia/Singapore
W. Australia Standard Time=Australia/Perth
Taipei Standard Time=Asia/Taipei
Ulaanbaatar Standard Time=Asia/Ulaanbaatar
Aus Central W. Standard Time=Australia/Eucla
Transbaikal Standard Time=Asia/Chita
Tokyo Standard Time=Asia/Tokyo
North Korea Standard Time=Asia/Pyongyang
Korea Standard Time=Asia/Seoul
Yakutsk Standard Time=Asia/Yakutsk
Cen. Australia Standard Time=Australia/Adelaide
AUS Central Standard Time=Australia/Darwin
E. Australia Standard Time=Australia/Brisbane
AUS Eastern Standard Time=Australia/Sydney
West Pacific Standard Time=Pacific/Port_Moresby
Tasmania Standard Time=Australia/Hobart
Vladivostok Standard Time=Asia/Vladivostok
Lord Howe Standard Time=Australia/Lord_Howe
Bougainville Standard Time=Pacific/Bougainville
Russia Time Zone 10=Asia/Srednekolymsk
Magadan Standard Time=Asia/Magadan
Norfolk Standard Time=Pacific/Norfolk
Sakhalin Standard Time=Asia/Sakhalin
Central Pacific Standard Time=Pacific/Guadalcanal
Russia Time Zone 11=Asia/Kamchatka
New Zealand Standard Time=Pacific/Auckland
UTC+12=Etc/GMT-12
Fiji Standard Time=Pacific/Fiji
Chatham Islands Standard Time=Pacific/Chatham
UTC+13=Etc/GMT-13
Tonga Standard Time=Pacific/Tongatapu
Samoa Standard Time=Pacific/Apia
Line Islands Standard Time=Pacific/Kiritimati";

#[cfg(test)]
mod tests {
    use super::*;

    fn graph(rrule: &str) -> Result<Value, String> {
        // A Monday at 09:00 in Berlin.
        let start = "2026-01-05T09:00:00".parse().unwrap();
        to_graph(rrule, start, chrono_tz::Europe::Berlin, false)
    }

    fn back(recurrence: &Value) -> Option<String> {
        from_graph(recurrence, chrono_tz::Europe::Berlin, false)
    }

    #[test]
    fn each_kind_of_rule_goes_to_graph_and_back() {
        for (rrule, kind) in [
            ("FREQ=DAILY;INTERVAL=3", "daily"),
            ("FREQ=WEEKLY;BYDAY=MO,WE", "weekly"),
            ("FREQ=WEEKLY;INTERVAL=2;BYDAY=TU;WKST=SU", "weekly"),
            ("FREQ=MONTHLY;BYMONTHDAY=15;COUNT=4", "absoluteMonthly"),
            ("FREQ=MONTHLY;BYDAY=-1FR", "relativeMonthly"),
            ("FREQ=MONTHLY;BYDAY=MO,TU;BYSETPOS=2", "relativeMonthly"),
            ("FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=15", "absoluteYearly"),
            ("FREQ=YEARLY;BYMONTH=11;BYDAY=4TH", "relativeYearly"),
        ] {
            let value = graph(rrule).unwrap();
            assert_eq!(value["pattern"]["type"], kind, "{rrule}");
            assert_eq!(back(&value).as_deref(), Some(rrule));
        }
    }

    #[test]
    fn what_a_rule_leaves_out_comes_from_the_start() {
        for (short, long) in [
            ("FREQ=WEEKLY", "FREQ=WEEKLY;BYDAY=MO"),
            ("FREQ=DAILY;BYDAY=MO,FR", "FREQ=WEEKLY;BYDAY=MO,FR"),
            ("FREQ=MONTHLY", "FREQ=MONTHLY;BYMONTHDAY=5"),
            ("FREQ=YEARLY", "FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=5"),
        ] {
            assert_eq!(graph(short).unwrap(), graph(long).unwrap(), "{short}");
        }
    }

    #[test]
    fn until_is_the_last_day_in_the_events_zone_that_can_still_start() {
        for (until, date) in [
            // 09:00 and 08:59 in Berlin.
            ("20260119T080000Z", "2026-01-19"),
            ("20260119T075900Z", "2026-01-18"),
            // Already the 20th in Berlin, before 09:00.
            ("20260119T233000Z", "2026-01-19"),
            ("20260119", "2026-01-19"),
        ] {
            let value = graph(&format!("FREQ=DAILY;UNTIL={until}")).unwrap();
            assert_eq!(value["range"]["endDate"], date, "{until}");
        }
        let value = graph("FREQ=DAILY;UNTIL=20260119").unwrap();
        let until = back(&value).unwrap();
        assert_eq!(until, "FREQ=DAILY;UNTIL=20260119T225959Z");
        assert_eq!(graph(&until).unwrap(), value);
    }

    #[test]
    fn a_rule_that_graph_cannot_express_is_refused() {
        for rrule in [
            "FREQ=HOURLY",
            "FREQ=DAILY;BYHOUR=9",
            "FREQ=DAILY;INTERVAL=2;BYDAY=MO",
            "FREQ=MONTHLY;BYMONTHDAY=-1",
            "FREQ=MONTHLY;BYDAY=5MO",
            "FREQ=MONTHLY;BYDAY=1MO,3MO",
            "FREQ=YEARLY;BYDAY=20MO",
            "FREQ=DAILY;COUNT=2;UNTIL=20260119",
            "FREQ=WEEKLY;BYDAY=é",
        ] {
            assert_eq!(graph(rrule), Err(REFUSED.to_string()), "{rrule}");
        }
    }

    #[test]
    fn a_windows_zone_name_is_read_as_its_iana_zone() {
        assert_eq!(iana_name("W. Europe Standard Time"), "Europe/Berlin");
        assert_eq!(iana_name("Pacific Standard Time"), "America/Los_Angeles");
        assert_eq!(iana_name("Asia/Kolkata"), "Asia/Kolkata");
        for row in WINDOWS_ZONES.lines() {
            let zone = row.split_once('=').unwrap().1;
            assert!(zone.parse::<Tz>().is_ok(), "{row}");
        }
    }
}
