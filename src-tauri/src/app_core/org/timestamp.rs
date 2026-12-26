//! Org timestamps, parsed and formatted with the same rules as `org-core.ts`: the field
//! form is `2026-12-20T09:00 +1w -2d`, the Org form `<2026-12-20 Sun 09:00 +1w -2d>`.

use chrono::NaiveDate;

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Repeater {
    /// `+`, `++` or `.+`.
    pub(crate) kind: String,
    pub(crate) value: u32,
    /// One of `h`, `d`, `w`, `m`, `y`.
    pub(crate) unit: char,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Warning {
    pub(crate) value: u32,
    pub(crate) unit: char,
    /// `--N`: warn only for the first occurrence.
    pub(crate) first: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Timestamp {
    pub(crate) date: NaiveDate,
    /// Hour and minute.
    pub(crate) time: Option<(u32, u32)>,
    pub(crate) repeater: Option<Repeater>,
    pub(crate) warning: Option<Warning>,
}

const UNITS: &[char] = &['h', 'd', 'w', 'm', 'y'];

fn is_digits(text: &str) -> bool {
    !text.is_empty() && text.bytes().all(|byte| byte.is_ascii_digit())
}

/// `N` followed by a unit, as in `+1w` once the prefix is stripped.
fn amount(text: &str) -> Option<(u32, char)> {
    let unit = text.chars().last().filter(|unit| UNITS.contains(unit))?;
    let digits = &text[..text.len() - 1];
    is_digits(digits)
        .then(|| digits.parse().ok())
        .flatten()
        .map(|value| (value, unit))
}

fn parse_date(text: &str) -> Option<NaiveDate> {
    let bytes = text.as_bytes();
    let shaped = bytes.len() == 10
        && bytes[4] == b'-'
        && bytes[7] == b'-'
        && is_digits(&text[..4])
        && is_digits(&text[5..7])
        && is_digits(&text[8..]);
    if !shaped {
        return None;
    }
    NaiveDate::from_ymd_opt(
        text[..4].parse().ok()?,
        text[5..7].parse().ok()?,
        text[8..].parse().ok()?,
    )
}

fn parse_time(token: &str) -> Option<&str> {
    let (hour, minute) = token.split_once(':')?;
    (is_digits(hour) && hour.len() <= 2 && is_digits(minute) && minute.len() == 2).then_some(token)
}

fn is_weekday(token: &str) -> bool {
    let word = token.strip_suffix('.').unwrap_or(token);
    word.chars().count() >= 2 && word.chars().all(char::is_alphabetic)
}

impl Timestamp {
    /// Parses the field form and Org timestamps (active or inactive). Returns `None` for
    /// anything `parseTimestamp` in `org-core.ts` rejects.
    pub(crate) fn parse(input: &str) -> Option<Self> {
        let body = input.trim();
        let body = body.strip_prefix(|c| c == '<' || c == '[').unwrap_or(body);
        let body = body.strip_suffix(|c| c == '>' || c == ']').unwrap_or(body);
        let mut tokens = body.split_whitespace();
        let first = tokens.next()?;
        let (date, inline_time) = match first.split_once('T') {
            Some((date, time)) if date.len() == 10 => {
                (date, Some(time).filter(|time| !time.is_empty()))
            }
            _ => (first, None),
        };
        let mut ts = Timestamp {
            date: parse_date(date)?,
            time: None,
            repeater: None,
            warning: None,
        };
        for token in inline_time.into_iter().chain(tokens) {
            if let Some(time) = parse_time(token).filter(|_| ts.time.is_none()) {
                let (hour, minute) = time.split_once(':')?;
                let (hour, minute): (u32, u32) = (hour.parse().ok()?, minute.parse().ok()?);
                if hour > 23 || minute > 59 {
                    return None;
                }
                ts.time = Some((hour, minute));
            } else if let Some(repeater) = Self::repeater(token).filter(|_| ts.repeater.is_none()) {
                ts.repeater = Some(repeater);
            } else if let Some(warning) = Self::warning(token).filter(|_| ts.warning.is_none()) {
                ts.warning = Some(warning);
            } else if !(is_weekday(token) && ts.time.is_none()) {
                return None;
            }
        }
        Some(ts)
    }

    fn repeater(token: &str) -> Option<Repeater> {
        let kind = [".+", "++", "+"]
            .into_iter()
            .find(|kind| token.starts_with(kind))?;
        // Like `REPEATER_RE`: a step of zero never reaches the future.
        let (value, unit) =
            amount(&token[kind.len()..]).filter(|(value, _)| (1..=9999).contains(value))?;
        Some(Repeater {
            kind: kind.to_string(),
            value,
            unit,
        })
    }

    fn warning(token: &str) -> Option<Warning> {
        let first = token.starts_with("--");
        let rest = token.strip_prefix(if first { "--" } else { "-" })?;
        let (value, unit) = amount(rest)?;
        Some(Warning { value, unit, first })
    }

    fn suffix(&self) -> String {
        let mut out = String::new();
        if let Some(rep) = &self.repeater {
            out.push_str(&format!(" {}{}{}", rep.kind, rep.value, rep.unit));
        }
        if let Some(warning) = &self.warning {
            let dashes = if warning.first { "--" } else { "-" };
            out.push_str(&format!(" {dashes}{}{}", warning.value, warning.unit));
        }
        out
    }

    /// Field form: `YYYY-MM-DD[THH:MM][ repeater][ warning]`.
    pub(crate) fn to_field(&self) -> String {
        let mut out = self.date.format("%Y-%m-%d").to_string();
        if let Some((hour, minute)) = self.time {
            out.push_str(&format!("T{hour:02}:{minute:02}"));
        }
        out + &self.suffix()
    }

    /// Org form, `<…>` when active and `[…]` when inactive, with the English day name.
    pub(crate) fn to_org(&self, active: bool) -> String {
        let mut out = self.date.format("%Y-%m-%d %a").to_string();
        if let Some((hour, minute)) = self.time {
            out.push_str(&format!(" {hour:02}:{minute:02}"));
        }
        out.push_str(&self.suffix());
        if active {
            format!("<{out}>")
        } else {
            format!("[{out}]")
        }
    }
}
