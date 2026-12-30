//! Org-mode envelope parser. It reads only what Tiddly derives fields and agenda items
//! from — file keywords, the top-level property drawer, headlines, planning lines and
//! heading property drawers — and records the byte range of each, so a change can patch
//! one line and leave every other byte exactly as Emacs wrote it. The body is never
//! parsed into an AST and never re-serialised.

use std::ops::Range;

mod ids;
mod items;
mod moves;
mod patch;
mod store;
mod timestamp;
mod words;
pub(crate) use ids::link_aliases;
pub(crate) use items::{OrgItem, OrgItemUpdate};
pub(crate) use moves::{PATH_FIELD, RENAMED_FROM};
pub(crate) use patch::{
    add_date, set_file_property, set_heading_property, set_keyword, set_planning, set_priority,
    set_todo,
};
pub(crate) use store::{
    is_org_path, is_side_file, keep_copy, wants_org_file, FileStamp, OrgConflict, EXTENSION,
    ORG_TYPE,
};
pub(crate) use timestamp::Timestamp;
pub(crate) use words::org_words;

/// TODO keywords: the not-done states, then the done states.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct TodoSequence {
    pub(crate) active: Vec<String>,
    pub(crate) done: Vec<String>,
}

impl Default for TodoSequence {
    /// Emacs' default `org-todo-keywords`: `TODO | DONE`.
    fn default() -> Self {
        Self {
            active: vec!["TODO".into()],
            done: vec!["DONE".into()],
        }
    }
}

impl TodoSequence {
    /// Parses a `#+TODO:` value such as `TODO(t) WAIT(w@/!) | DONE(d!)`, like
    /// `parseTodoSequence` in `org-core.ts`.
    pub(crate) fn parse(spec: &str) -> Self {
        let clean = |part: &str| -> Vec<String> {
            part.split_whitespace()
                .map(|word| {
                    word.find('(')
                        .filter(|_| word.ends_with(')'))
                        .map_or(word, |at| &word[..at])
                })
                .filter(|word| !word.is_empty())
                .map(String::from)
                .collect()
        };
        match spec.split_once('|') {
            Some((left, right)) => Self {
                active: clean(left),
                done: clean(right),
            },
            None => {
                let mut active = clean(spec);
                match active.pop() {
                    Some(last) => Self {
                        active,
                        done: vec![last],
                    },
                    None => Self::default(),
                }
            }
        }
    }

    pub(crate) fn contains(&self, keyword: &str) -> bool {
        self.active
            .iter()
            .chain(&self.done)
            .any(|known| known == keyword)
    }

    pub(crate) fn is_done(&self, keyword: &str) -> bool {
        self.done.iter().any(|known| known == keyword)
    }
}

/// An in-buffer setting line, `#+KEY: value`.
#[derive(Clone, Debug)]
pub(crate) struct Keyword {
    pub(crate) key: String,
    pub(crate) value: String,
    /// The whole line, newline included.
    pub(crate) line: Range<usize>,
    /// The trimmed value; empty, at the end of the line, when there is none.
    pub(crate) value_range: Range<usize>,
}

/// `:KEY: value` inside a property drawer.
#[derive(Clone, Debug)]
pub(crate) struct Property {
    pub(crate) key: String,
    pub(crate) value: String,
    pub(crate) line: Range<usize>,
    pub(crate) value_range: Range<usize>,
}

/// A `:PROPERTIES:` … `:END:` drawer.
#[derive(Clone, Debug)]
pub(crate) struct Drawer {
    /// From the start of the `:PROPERTIES:` line to the end of the `:END:` line.
    pub(crate) range: Range<usize>,
    /// The `:END:` line, where new properties are inserted.
    pub(crate) end_line: Range<usize>,
    pub(crate) properties: Vec<Property>,
}

impl Drawer {
    /// Property names are case-insensitive in Org.
    pub(crate) fn get(&self, key: &str) -> Option<&Property> {
        self.properties
            .iter()
            .find(|property| property.key.eq_ignore_ascii_case(key))
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum PlanningKind {
    Scheduled,
    Deadline,
    Closed,
}

impl PlanningKind {
    pub(crate) const ALL: [PlanningKind; 3] = [Self::Scheduled, Self::Deadline, Self::Closed];

    pub(crate) fn keyword(self) -> &'static str {
        match self {
            Self::Scheduled => "SCHEDULED:",
            Self::Deadline => "DEADLINE:",
            Self::Closed => "CLOSED:",
        }
    }
}

/// One `KEYWORD: <timestamp>` pair on a planning line.
#[derive(Clone, Debug)]
pub(crate) struct PlanningEntry {
    pub(crate) kind: PlanningKind,
    /// From the keyword to the closing bracket.
    pub(crate) range: Range<usize>,
    pub(crate) active: bool,
    /// `None` when the timestamp text is not one Tiddly understands; it is kept as is.
    pub(crate) ts: Option<Timestamp>,
}

#[derive(Clone, Debug)]
pub(crate) struct Planning {
    pub(crate) line: Range<usize>,
    pub(crate) entries: Vec<PlanningEntry>,
}

impl Planning {
    pub(crate) fn get(&self, kind: PlanningKind) -> Option<&PlanningEntry> {
        self.entries.iter().find(|entry| entry.kind == kind)
    }
}

#[derive(Clone, Debug)]
pub(crate) struct Heading {
    pub(crate) level: usize,
    /// The headline, newline included.
    pub(crate) line: Range<usize>,
    /// Where the title text starts, after the stars and spaces: a new TODO keyword goes here.
    pub(crate) title_start: usize,
    pub(crate) todo: Option<String>,
    /// The keyword and the spaces after it.
    pub(crate) todo_range: Option<Range<usize>>,
    pub(crate) priority: Option<char>,
    /// The `[#X]` cookie and the spaces after it.
    pub(crate) priority_range: Option<Range<usize>>,
    pub(crate) title: String,
    pub(crate) tags: Vec<String>,
    pub(crate) planning: Option<Planning>,
    pub(crate) drawer: Option<Drawer>,
    /// End of this heading's section: the start of the next headline, or the end of the file.
    pub(crate) end: usize,
}

#[derive(Clone, Debug)]
pub(crate) struct OrgDoc {
    /// Keywords before the first headline.
    pub(crate) keywords: Vec<Keyword>,
    /// The file-level property drawer.
    pub(crate) drawer: Option<Drawer>,
    pub(crate) headings: Vec<Heading>,
    pub(crate) todo: TodoSequence,
    /// `"\r\n"` when the file uses CRLF line endings, else `"\n"`.
    #[allow(dead_code)] // Patches read the line ending from the text itself.
    pub(crate) newline: &'static str,
}

impl OrgDoc {
    /// Keyword names are case-insensitive. The first one wins.
    pub(crate) fn keyword(&self, key: &str) -> Option<&Keyword> {
        self.keywords
            .iter()
            .find(|keyword| keyword.key.eq_ignore_ascii_case(key))
    }
}

#[derive(Clone, Copy)]
struct Line<'a> {
    /// Content without the line ending.
    text: &'a str,
    start: usize,
    /// End including the line ending.
    end: usize,
}

/// Where the file's text starts: after a byte-order mark, which every patch keeps first.
fn text_start(src: &str) -> usize {
    src.len() - src.strip_prefix('\u{feff}').unwrap_or(src).len()
}

fn split_lines(src: &str) -> Vec<Line<'_>> {
    let mut lines = Vec::new();
    let mut start = text_start(src);
    while start < src.len() {
        let end = src[start..]
            .find('\n')
            .map_or(src.len(), |at| start + at + 1);
        let text = src[start..end]
            .trim_end_matches('\n')
            .trim_end_matches('\r');
        lines.push(Line { text, start, end });
        start = end;
    }
    lines
}

/// The lines outside `#+BEGIN_x` … `#+END_x` blocks, whose `#+` lines are only text. As in
/// Org, a block with no end before the next headline is not a block.
fn outside_blocks<'a>(lines: &[Line<'a>]) -> Vec<Line<'a>> {
    let mut out = Vec::new();
    let mut at = 0;
    while at < lines.len() {
        let line = lines[at].text.trim().to_ascii_lowercase();
        let end = line.strip_prefix("#+begin_").and_then(|rest| {
            let end = format!("#+end_{}", rest.split_whitespace().next()?);
            lines[at + 1..]
                .iter()
                .take_while(|line| stars(line.text).is_none())
                .position(|line| line.text.trim().eq_ignore_ascii_case(&end))
        });
        match end {
            Some(end) => at += end + 2,
            None => {
                out.push(lines[at]);
                at += 1;
            }
        }
    }
    out
}

/// Byte range of `part`, a subslice of `line.text`.
fn range_of(line: &Line, part: &str) -> Range<usize> {
    let offset = part.as_ptr() as usize - line.text.as_ptr() as usize;
    line.start + offset..line.start + offset + part.len()
}

fn stars(text: &str) -> Option<usize> {
    let level = text.bytes().take_while(|byte| *byte == b'*').count();
    let rest = &text[level..];
    (level > 0 && (rest.is_empty() || rest.starts_with([' ', '\t']))).then_some(level)
}

fn parse_keyword(line: &Line) -> Option<Keyword> {
    let trimmed = line.text.trim_start();
    let rest = trimmed.strip_prefix("#+")?;
    let colon = rest.find(':')?;
    let key = &rest[..colon];
    if key.is_empty() || key.contains(char::is_whitespace) {
        return None;
    }
    let value = rest[colon + 1..].trim();
    let value_range = if value.is_empty() {
        line.start + line.text.len()..line.start + line.text.len()
    } else {
        range_of(line, value)
    };
    Some(Keyword {
        key: key.to_string(),
        value: value.to_string(),
        line: line.start..line.end,
        value_range,
    })
}

fn parse_property(line: &Line) -> Option<Property> {
    let trimmed = line.text.trim_start();
    let rest = trimmed.strip_prefix(':')?;
    let colon = rest.find(':')?;
    let key = &rest[..colon];
    if key.is_empty() || key.contains(char::is_whitespace) {
        return None;
    }
    let after = &rest[colon + 1..];
    let value = after.trim();
    let value_range = if value.is_empty() {
        range_of(line, after)
    } else {
        range_of(line, value)
    };
    Some(Property {
        key: key.to_string(),
        value: value.to_string(),
        line: line.start..line.end,
        value_range,
    })
}

/// A line Org allows before the file-level property drawer. Keywords are accepted too.
fn may_precede_drawer(line: &Line) -> bool {
    let text = line.text.trim();
    text.is_empty() || text == "#" || text.starts_with("# ") || parse_keyword(line).is_some()
}

/// Where a new line at the top of the file goes: after a byte-order mark, and after an
/// Emacs `-*- … -*-` cookie, which Emacs reads only on the first line.
fn top_of_file(src: &str) -> usize {
    split_lines(src)
        .first()
        .filter(|line| may_precede_drawer(line) && line.text.matches("-*-").count() >= 2)
        .map_or(text_start(src), |line| line.end)
}

/// A property drawer starting at `lines[at]`, ending before the next headline.
fn parse_drawer(lines: &[Line], at: usize) -> Option<Drawer> {
    if !lines
        .get(at)?
        .text
        .trim()
        .eq_ignore_ascii_case(":PROPERTIES:")
    {
        return None;
    }
    let mut properties = Vec::new();
    for line in &lines[at + 1..] {
        if stars(line.text).is_some() {
            return None;
        }
        if line.text.trim().eq_ignore_ascii_case(":END:") {
            return Some(Drawer {
                range: lines[at].start..line.end,
                end_line: line.start..line.end,
                properties,
            });
        }
        properties.extend(parse_property(line));
    }
    None
}

fn parse_planning(line: &Line) -> Option<Planning> {
    let mut entries = Vec::new();
    let mut rest = line.text.trim_start();
    while !rest.is_empty() {
        let kind = PlanningKind::ALL
            .into_iter()
            .find(|kind| rest.starts_with(kind.keyword()))?;
        let start = range_of(line, rest).start;
        let after = rest[kind.keyword().len()..].trim_start();
        let active = after.starts_with('<');
        let close = match after.chars().next()? {
            '<' => '>',
            '[' => ']',
            _ => return None,
        };
        let stop = after.find(close)? + 1;
        let end = range_of(line, after).start + stop;
        entries.push(PlanningEntry {
            kind,
            range: start..end,
            active,
            ts: Timestamp::parse(&after[..stop]),
        });
        rest = after[stop..].trim_start();
    }
    (!entries.is_empty()).then_some(Planning {
        line: line.start..line.end,
        entries,
    })
}

/// Splits a trailing `:tag1:tag2:` group off a headline title.
fn split_tags(title: &str) -> (&str, Vec<String>) {
    let trimmed = title.trim_end();
    let at = trimmed.rfind([' ', '\t']).map_or(0, |at| at + 1);
    let group = &trimmed[at..];
    let is_tag_char = |c: char| c.is_alphanumeric() || matches!(c, '_' | '@' | '#' | '%');
    let valid = group.len() > 2
        && group.starts_with(':')
        && group.ends_with(':')
        && group[1..group.len() - 1]
            .split(':')
            .all(|tag| !tag.is_empty() && tag.chars().all(is_tag_char));
    if !valid {
        return (trimmed, Vec::new());
    }
    let tags = group[1..group.len() - 1]
        .split(':')
        .map(String::from)
        .collect();
    (trimmed[..at].trim_end(), tags)
}

fn parse_heading(lines: &[Line], at: usize, level: usize, todo: &TodoSequence) -> Heading {
    let line = lines[at];
    let mut rest = line.text[level..].trim_start();
    let title_start = range_of(&line, rest).start;
    let mut heading = Heading {
        level,
        line: line.start..line.end,
        title_start,
        todo: None,
        todo_range: None,
        priority: None,
        priority_range: None,
        title: String::new(),
        tags: Vec::new(),
        planning: None,
        drawer: None,
        end: line.end,
    };
    let word = rest.split([' ', '\t']).next().unwrap_or_default();
    if todo.contains(word) {
        let after = rest[word.len()..].trim_start();
        heading.todo = Some(word.to_string());
        heading.todo_range = Some(range_of(&line, rest).start..range_of(&line, after).start);
        rest = after;
    }
    let bytes = rest.as_bytes();
    if bytes.len() >= 4
        && rest.starts_with("[#")
        && bytes[3] == b']'
        && bytes[2].is_ascii_alphanumeric()
    {
        let after = rest[4..].trim_start();
        heading.priority = Some(bytes[2] as char);
        heading.priority_range = Some(range_of(&line, rest).start..range_of(&line, after).start);
        rest = after;
    }
    let (title, tags) = split_tags(rest);
    heading.title = title.to_string();
    heading.tags = tags;

    let mut next = at + 1;
    heading.planning = lines.get(next).and_then(parse_planning);
    if heading.planning.is_some() {
        next += 1;
    }
    heading.drawer = parse_drawer(lines, next);
    heading
}

/// Parses the envelope of an Org file. Never fails: anything unrecognised is body text.
pub(crate) fn parse(src: &str) -> OrgDoc {
    let lines = split_lines(src);
    let newline = if src.contains("\r\n") { "\r\n" } else { "\n" };

    let mut todo: Option<TodoSequence> = None;
    let settings = outside_blocks(&lines);
    for keyword in settings.iter().filter_map(parse_keyword) {
        if ["TODO", "SEQ_TODO", "TYP_TODO"]
            .iter()
            .any(|key| keyword.key.eq_ignore_ascii_case(key))
        {
            let seq = TodoSequence::parse(&keyword.value);
            let merged = todo.get_or_insert(TodoSequence {
                active: Vec::new(),
                done: Vec::new(),
            });
            merged.active.extend(seq.active);
            merged.done.extend(seq.done);
        }
    }
    let todo = todo.unwrap_or_default();

    let first_heading = lines
        .iter()
        .position(|line| stars(line.text).is_some())
        .unwrap_or(lines.len());
    let first_heading_at = lines
        .get(first_heading)
        .map_or(src.len(), |line| line.start);
    let keywords: Vec<Keyword> = settings
        .iter()
        .take_while(|line| line.start < first_heading_at)
        .filter_map(parse_keyword)
        .collect();
    let drawer_at = lines[..first_heading]
        .iter()
        .position(|line| !may_precede_drawer(line));
    let drawer = drawer_at.and_then(|at| parse_drawer(&lines[..first_heading], at));

    let mut headings: Vec<Heading> = Vec::new();
    for (at, line) in lines.iter().enumerate().skip(first_heading) {
        if let Some(level) = stars(line.text) {
            if let Some(previous) = headings.last_mut() {
                previous.end = line.start;
            }
            headings.push(parse_heading(&lines, at, level, &todo));
        }
    }
    if let Some(last) = headings.last_mut() {
        last.end = src.len();
    }

    OrgDoc {
        keywords,
        drawer,
        headings,
        todo,
        newline,
    }
}

#[cfg(test)]
mod tests;
