//! Byte-range patches on an Org file. Each function returns the one [`Edit`] that makes a
//! change — a keyword line, a drawer property line, a headline or a planning line — or
//! `None` when the file already says that. Every other byte of the file stays as it was.

use std::ops::Range;

use super::{text_start, top_of_file, Drawer, Heading, OrgDoc, PlanningKind, Timestamp};

/// Replace `range` of the source with `text`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Edit {
    pub(crate) range: Range<usize>,
    pub(crate) text: String,
}

impl Edit {
    pub(crate) fn apply(&self, src: &str) -> String {
        format!(
            "{}{}{}",
            &src[..self.range.start],
            self.text,
            &src[self.range.end..]
        )
    }

    fn insert(at: usize, text: String) -> Option<Self> {
        Some(Self {
            range: at..at,
            text,
        })
    }
}

fn newline(src: &str) -> &'static str {
    if src.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    }
}

/// Inserts whole `lines` (each ending in a newline) at `at`, the start of a line or the end
/// of the file. A file without a final newline gets one before the new lines and none after.
fn insert_lines(src: &str, at: usize, lines: &[String]) -> Option<Edit> {
    let nl = newline(src);
    let text = lines
        .iter()
        .map(|line| format!("{line}{nl}"))
        .collect::<String>();
    if at == src.len() && at > text_start(src) && !src.ends_with('\n') {
        return Edit::insert(
            at,
            format!("{nl}{}", text.strip_suffix(nl).unwrap_or(&text)),
        );
    }
    Edit::insert(at, text)
}

/// Deletes a whole line. The last line of a file without a final newline takes the newline
/// before it along, so the file still ends without one.
fn delete_line(src: &str, line: &Range<usize>) -> Option<Edit> {
    let mut start = line.start;
    if line.end == src.len() && !src.ends_with('\n') && start > text_start(src) {
        start -= if src[..start].ends_with("\r\n") { 2 } else { 1 };
    }
    Some(Edit {
        range: start..line.end,
        text: String::new(),
    })
}

fn replace(range: Range<usize>, text: impl Into<String>) -> Option<Edit> {
    Some(Edit {
        range,
        text: text.into(),
    })
}

/// Sets (`Some`) or removes (`None`) the file keyword `#+KEY:`. A new keyword goes after the
/// last existing one (or after the top drawer), spelled in the case the file already uses.
pub(crate) fn set_keyword(src: &str, doc: &OrgDoc, key: &str, value: Option<&str>) -> Option<Edit> {
    match (doc.keyword(key), value) {
        (Some(existing), Some(value)) if existing.value == value => None,
        (Some(existing), Some(value)) if existing.value_range.is_empty() => {
            Edit::insert(existing.value_range.start, format!(" {value}"))
        }
        (Some(existing), Some(value)) => replace(existing.value_range.clone(), value),
        (Some(existing), None) => delete_line(src, &existing.line),
        (None, None) => None,
        (None, Some(value)) => {
            let at = match (doc.keywords.last(), &doc.drawer) {
                (Some(last), _) => last.line.end,
                (None, Some(drawer)) => drawer.range.end,
                (None, None) => top_of_file(src),
            };
            insert_lines(src, at, &[keyword_line(doc, key, value)])
        }
    }
}

/// `#+KEY:` spelled in the case of the file's first keyword.
fn keyword_line(doc: &OrgDoc, key: &str, value: &str) -> String {
    let lowercase = doc
        .keywords
        .first()
        .is_some_and(|first| first.key.chars().any(char::is_lowercase));
    let key = if lowercase {
        key.to_lowercase()
    } else {
        key.to_uppercase()
    };
    format!("#+{key}: {value}").trim_end().to_string()
}

/// Adds a `#+DATE:` line after `#+TITLE`, else at the top. Not after the last keyword, as
/// [`set_keyword`] does: that can be a `#+RESULTS:` or `#+CAPTION:` of the text below it.
pub(crate) fn add_date(src: &str, doc: &OrgDoc, value: &str) -> Option<Edit> {
    let top = doc
        .drawer
        .as_ref()
        .map_or(top_of_file(src), |d| d.range.end);
    let at = doc.keyword("title").map_or(top, |title| title.line.end);
    insert_lines(src, at, &[keyword_line(doc, "DATE", value)])
}

/// Sets or removes `:KEY:` in `drawer`, or creates the drawer at `create_at` when absent.
fn set_property(
    src: &str,
    drawer: Option<&Drawer>,
    create_at: usize,
    key: &str,
    value: Option<&str>,
) -> Option<Edit> {
    let existing = drawer.and_then(|drawer| drawer.get(key));
    match (existing, value) {
        (Some(property), Some(value)) if property.value == value => None,
        (Some(property), Some(value)) if property.value.is_empty() => {
            replace(property.value_range.clone(), format!(" {value}"))
        }
        (Some(property), Some(value)) => replace(property.value_range.clone(), value),
        (Some(property), None) => delete_line(src, &property.line),
        (None, None) => None,
        (None, Some(value)) => match drawer {
            Some(drawer) => insert_lines(src, drawer.end_line.start, &[format!(":{key}: {value}")]),
            None => insert_lines(
                src,
                create_at,
                &[
                    ":PROPERTIES:".into(),
                    format!(":{key}: {value}"),
                    ":END:".into(),
                ],
            ),
        },
    }
}

/// Sets or removes a property in the file-level drawer, creating the drawer at the top of
/// the file (where Org requires it) when there is none.
pub(crate) fn set_file_property(
    src: &str,
    doc: &OrgDoc,
    key: &str,
    value: Option<&str>,
) -> Option<Edit> {
    set_property(src, doc.drawer.as_ref(), top_of_file(src), key, value)
}

/// Sets or removes a property in a heading's drawer, creating the drawer after the
/// headline and planning line when there is none.
pub(crate) fn set_heading_property(
    src: &str,
    heading: &Heading,
    key: &str,
    value: Option<&str>,
) -> Option<Edit> {
    let after = heading
        .planning
        .as_ref()
        .map_or(heading.line.end, |planning| planning.line.end);
    set_property(src, heading.drawer.as_ref(), after, key, value)
}

/// Sets or removes a heading's TODO keyword.
pub(crate) fn set_todo(heading: &Heading, value: Option<&str>) -> Option<Edit> {
    match (&heading.todo_range, heading.todo.as_deref(), value) {
        (_, Some(current), Some(value)) if current == value => None,
        (Some(range), Some(current), Some(value)) => {
            replace(range.start..range.start + current.len(), value)
        }
        (Some(range), _, None) => replace(range.clone(), ""),
        (None, _, Some(value)) => Edit::insert(heading.title_start, format!("{value} ")),
        _ => None,
    }
}

/// Sets or removes a heading's `[#X]` priority cookie.
pub(crate) fn set_priority(heading: &Heading, value: Option<char>) -> Option<Edit> {
    match (&heading.priority_range, heading.priority, value) {
        (_, Some(current), Some(value)) if current == value => None,
        (Some(range), _, Some(value)) => {
            replace(range.start..range.start + 4, format!("[#{value}]"))
        }
        (Some(range), _, None) => replace(range.clone(), ""),
        (None, _, Some(value)) => {
            let at = heading
                .todo_range
                .as_ref()
                .map_or(heading.title_start, |range| range.end);
            Edit::insert(at, format!("[#{value}] "))
        }
        _ => None,
    }
}

/// Sets or removes one planning entry (`SCHEDULED:`, `DEADLINE:` or `CLOSED:`). `CLOSED`
/// stamps are inactive (`[…]`), the others active, unless the existing entry says otherwise.
pub(crate) fn set_planning(
    src: &str,
    heading: &Heading,
    kind: PlanningKind,
    ts: Option<&Timestamp>,
) -> Option<Edit> {
    let planning = heading.planning.as_ref();
    let existing =
        planning.and_then(|planning| planning.entries.iter().position(|entry| entry.kind == kind));
    let entry_text =
        |active: bool, ts: &Timestamp| format!("{} {}", kind.keyword(), ts.to_org(active));
    match (planning, existing, ts) {
        (Some(planning), Some(index), Some(ts)) => {
            let entry = &planning.entries[index];
            if entry.ts.as_ref() == Some(ts) {
                return None;
            }
            replace(entry.range.clone(), entry_text(entry.active, ts))
        }
        (Some(planning), Some(_), None) if planning.entries.len() == 1 => {
            delete_line(src, &planning.line)
        }
        (Some(planning), Some(index), None) => {
            // Take the spaces before the entry along, or after it when it comes first.
            let entry = &planning.entries[index];
            let range = match index {
                0 => entry.range.start..planning.entries[1].range.start,
                _ => planning.entries[index - 1].range.end..entry.range.end,
            };
            replace(range, "")
        }
        (Some(planning), None, Some(ts)) => {
            let end = planning
                .entries
                .last()
                .map_or(planning.line.start, |entry| entry.range.end);
            Edit::insert(
                end,
                format!(" {}", entry_text(kind != PlanningKind::Closed, ts)),
            )
        }
        (None, _, Some(ts)) => insert_lines(
            src,
            heading.line.end,
            &[entry_text(kind != PlanningKind::Closed, ts)],
        ),
        (_, None, None) | (None, Some(_), None) => None,
    }
}

#[cfg(test)]
#[path = "patch_tests.rs"]
mod tests;
