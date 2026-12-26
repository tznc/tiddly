//! Clock time in a named zone. A repeating event keeps its clock time when the offset changes.

use chrono::{DateTime, Duration, NaiveDateTime, SecondsFormat, TimeZone, Utc};
use chrono_tz::Tz;

/// The IANA zone called `name`, or this computer's when the name is empty or not known.
pub(crate) fn zone_or_local(name: &str) -> Tz {
    name.parse()
        .ok()
        .or_else(|| iana_time_zone::get_timezone().ok()?.parse().ok())
        .unwrap_or(Tz::UTC)
}

/// The clock time in `zone` at `instant`, an RFC 3339 value.
pub(crate) fn to_clock(instant: &str, zone: Tz) -> Option<NaiveDateTime> {
    let instant = DateTime::parse_from_rfc3339(instant).ok()?;
    Some(instant.with_timezone(&zone).naive_local())
}

/// The instant of a clock time in `zone`, as `YYYY-MM-DDTHH:MM:SSZ`. An hour that the clocks skip
/// in spring counts as the hour after it.
pub(crate) fn from_clock(clock: NaiveDateTime, zone: Tz) -> Option<String> {
    let instant = zone.from_local_datetime(&clock).earliest().or_else(|| {
        let later = clock + Duration::hours(1);
        zone.from_local_datetime(&later).earliest()
    })?;
    Some(
        instant
            .with_timezone(&Utc)
            .to_rfc3339_opts(SecondsFormat::Secs, true),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clock_time_goes_both_ways_over_a_change_of_offset() {
        let berlin = zone_or_local("Europe/Berlin");
        for (utc, clock) in [
            ("2026-01-05T08:00:00Z", "2026-01-05 09:00:00"),
            ("2026-07-06T07:00:00Z", "2026-07-06 09:00:00"),
        ] {
            let local = to_clock(utc, berlin).unwrap();
            assert_eq!(local.to_string(), clock);
            assert_eq!(from_clock(local, berlin).as_deref(), Some(utc));
        }
        // 02:30 does not exist on 29 March 2026.
        let skipped = "2026-03-29T02:30:00".parse().unwrap();
        let after = from_clock(skipped, berlin);
        assert_eq!(after.as_deref(), Some("2026-03-29T01:30:00Z"));
    }

    #[test]
    fn a_name_that_is_not_known_is_this_computers_zone() {
        assert_eq!(zone_or_local("Mars/Olympus"), zone_or_local(""));
    }
}
