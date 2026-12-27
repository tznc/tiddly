//! Org headings as agenda items. Headings are indexed, never turned into tiddlers; an
//! update patches the heading's own lines with the TODO rules of `applyTodoState` in
//! `org-core.ts` (repeaters advance, the keyword resets, `LAST_REPEAT` or `CLOSED` is stamped).

use std::collections::BTreeMap;

use chrono::{Datelike, Duration, NaiveDate, NaiveDateTime, NaiveTime, Timelike};
use serde::{Deserialize, Serialize};

use super::{
    parse, set_heading_property, set_planning, set_priority, set_todo, PlanningKind, Timestamp,
    TodoSequence,
};
use crate::app_core::{AppResult, WikiStore};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OrgItem {
    /// Title of the file's tiddler.
    pub(crate) file: String,
    /// Titles of the enclosing headings, then this heading's own.
    pub(crate) path: Vec<String>,
    /// Byte range of the heading's section in the file.
    pub(crate) start: usize,
    pub(crate) end: usize,
    pub(crate) level: usize,
    pub(crate) todo: Option<String>,
    pub(crate) done: bool,
    pub(crate) priority: Option<String>,
    /// Planning dates in the field form, `2026-12-20T09:00 +1w -2d`.
    pub(crate) scheduled: Option<String>,
    pub(crate) deadline: Option<String>,
    pub(crate) closed: Option<String>,
    pub(crate) tags: Vec<String>,
    /// The heading's `:ID:` property.
    pub(crate) id: Option<String>,
}

/// Changes to one heading. `None` leaves a value alone; an empty string removes it.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OrgItemUpdate {
    pub(crate) file: String,
    /// `start` of the item as listed; the heading title confirms it.
    pub(crate) start: usize,
    pub(crate) heading: String,
    pub(crate) todo: Option<String>,
    pub(crate) priority: Option<String>,
    pub(crate) scheduled: Option<String>,
    pub(crate) deadline: Option<String>,
    /// Local time, `YYYY-MM-DDTHH:MM`.
    pub(crate) now: String,
}

pub(crate) fn items(file: &str, text: &str) -> Vec<OrgItem> {
    let doc = parse(text);
    let mut path: Vec<(usize, String)> = Vec::new();
    let mut out = Vec::new();
    for heading in &doc.headings {
        path.retain(|(level, _)| *level < heading.level);
        path.push((heading.level, heading.title.clone()));
        let planned = |kind| {
            let entry = heading.planning.as_ref()?.get(kind)?;
            entry.ts.as_ref().map(Timestamp::to_field)
        };
        out.push(OrgItem {
            file: file.to_string(),
            path: path.iter().map(|(_, title)| title.clone()).collect(),
            start: heading.line.start,
            end: heading.end,
            level: heading.level,
            done: heading
                .todo
                .as_deref()
                .is_some_and(|todo| doc.todo.is_done(todo)),
            todo: heading.todo.clone(),
            priority: heading.priority.map(String::from),
            scheduled: planned(PlanningKind::Scheduled),
            deadline: planned(PlanningKind::Deadline),
            closed: planned(PlanningKind::Closed),
            tags: heading.tags.clone(),
            id: heading
                .drawer
                .as_ref()
                .and_then(|drawer| drawer.get("ID"))
                .map(|id| id.value.clone()),
        });
    }
    out
}

fn calendar(date: NaiveDate, time: Option<(u32, u32)>) -> NaiveDateTime {
    let (hour, minute) = time.unwrap_or((0, 0));
    date.and_time(NaiveTime::from_hms_opt(hour, minute, 0).unwrap_or_default())
}

/// Adds months the way JavaScript's `setUTCMonth` does: day overflow rolls forward.
fn add_months(at: NaiveDateTime, months: i64) -> NaiveDateTime {
    let total = i64::from(at.year()) * 12 + i64::from(at.month0()) + months;
    let first = NaiveDate::from_ymd_opt((total / 12) as i32, (total % 12) as u32 + 1, 1)
        .unwrap_or(at.date());
    (first + Duration::days(i64::from(at.day()) - 1)).and_time(at.time())
}

fn shift(at: NaiveDateTime, value: u32, unit: char) -> NaiveDateTime {
    let value = i64::from(value);
    match unit {
        'h' => at + Duration::hours(value),
        'd' => at + Duration::days(value),
        'w' => at + Duration::days(7 * value),
        'm' => add_months(at, value),
        _ => add_months(at, 12 * value),
    }
}

/// The next occurrence once the item is done at `now`, like `advanceTimestamp`.
fn advance(ts: &Timestamp, now: &str) -> Option<Timestamp> {
    let rep = ts.repeater.as_ref()?;
    let with_time = ts.time.is_some() || rep.unit == 'h';
    let now_ts = Timestamp::parse(now)?;
    let now_at = calendar(now_ts.date, now_ts.time);
    let today = calendar(now_ts.date, None);
    let at = match rep.kind.as_str() {
        "+" => shift(calendar(ts.date, ts.time), rep.value, rep.unit),
        ".+" if rep.unit == 'h' => shift(now_at, rep.value, rep.unit),
        ".+" => shift(calendar(now_ts.date, ts.time), rep.value, rep.unit),
        _ => {
            let mut at = shift(calendar(ts.date, ts.time), rep.value, rep.unit);
            while at <= if with_time { now_at } else { today } {
                at = shift(at, rep.value, rep.unit);
            }
            at
        }
    };
    let time = with_time.then(|| (at.time().hour(), at.time().minute()));
    Some(Timestamp {
        date: at.date(),
        time,
        ..ts.clone()
    })
}

/// Field changes for moving an item to keyword `next` (`""` for none), as `applyTodoState`
/// returns them: `None` removes a field.
pub(crate) fn apply_todo_state(
    fields: &BTreeMap<String, String>,
    next: &str,
    seq: &TodoSequence,
    now: &str,
) -> BTreeMap<String, Option<String>> {
    let get = |name: &str| fields.get(name).map_or("", |value| value.trim());
    let prev = match get("todo") {
        "" if get("outline-done") == "yes" => "DONE",
        todo => todo,
    };
    let mut patch = BTreeMap::new();
    patch.insert(
        "todo".to_string(),
        Some(next.to_string()).filter(|next| !next.is_empty()),
    );
    if seq.is_done(next) && !seq.is_done(prev) {
        let mut repeated = false;
        for name in ["scheduled", "deadline"] {
            if let Some(advanced) = Timestamp::parse(get(name)).and_then(|ts| advance(&ts, now)) {
                patch.insert(name.to_string(), Some(advanced.to_field()));
                repeated = true;
            }
        }
        if repeated {
            let reset = seq.active.first().map_or(prev, String::as_str);
            patch.insert("todo".to_string(), Some(reset.to_string()));
            patch.insert("last-repeat".to_string(), Some(now.to_string()));
        } else {
            patch.insert("closed".to_string(), Some(now.to_string()));
        }
    } else if !seq.is_done(next) && !get("closed").is_empty() {
        patch.insert("closed".to_string(), None);
    }
    patch
}

fn stamp(value: &str) -> AppResult<Timestamp> {
    Timestamp::parse(value).ok_or_else(|| format!("Not an Org timestamp: {value}"))
}

/// Applies `update` to the heading it names and returns the new file text.
pub(crate) fn update_text(text: &str, update: &OrgItemUpdate) -> AppResult<String> {
    let doc = parse(text);
    let index = doc
        .headings
        .iter()
        .position(|heading| heading.line.start == update.start && heading.title == update.heading)
        .or_else(|| {
            let mut same = doc
                .headings
                .iter()
                .enumerate()
                .filter(|(_, heading)| heading.title == update.heading);
            same.next()
                .filter(|_| same.next().is_none())
                .map(|(index, _)| index)
        })
        .ok_or_else(|| format!("Heading not found: {}", update.heading))?;
    let item = &items("", text)[index];

    let mut patch: BTreeMap<String, Option<String>> = BTreeMap::new();
    let explicit = [
        ("priority", &update.priority),
        ("scheduled", &update.scheduled),
        ("deadline", &update.deadline),
    ];
    for (name, value) in explicit {
        if let Some(value) = value {
            patch.insert(
                name.to_string(),
                Some(value.clone()).filter(|value| !value.is_empty()),
            );
        }
    }
    if let Some(next) = &update.todo {
        if !next.is_empty() && !doc.todo.contains(next) {
            return Err(format!("Unknown TODO keyword: {next}"));
        }
        let mut fields = BTreeMap::new();
        let current = [
            ("todo", &item.todo),
            ("scheduled", &item.scheduled),
            ("deadline", &item.deadline),
        ];
        for (name, value) in current.into_iter().chain([("closed", &item.closed)]) {
            if let Some(value) = patch.get(name).cloned().unwrap_or_else(|| value.clone()) {
                fields.insert(name.to_string(), value);
            }
        }
        patch.extend(apply_todo_state(&fields, next, &doc.todo, &update.now));
    }

    let mut text = text.to_string();
    for (name, value) in patch {
        let doc = parse(&text);
        let heading = &doc.headings[index];
        let planning = |kind| -> AppResult<_> {
            let ts = value.as_deref().map(stamp).transpose()?;
            Ok(set_planning(&text, heading, kind, ts.as_ref()))
        };
        let edit = match name.as_str() {
            "todo" => set_todo(heading, value.as_deref()),
            "priority" => set_priority(
                heading,
                value.as_deref().and_then(|value| value.chars().next()),
            ),
            "scheduled" => planning(PlanningKind::Scheduled)?,
            "deadline" => planning(PlanningKind::Deadline)?,
            "closed" => planning(PlanningKind::Closed)?,
            _ => {
                let at = value
                    .as_deref()
                    .map(stamp)
                    .transpose()?
                    .map(|ts| ts.to_org(false));
                set_heading_property(&text, heading, "LAST_REPEAT", at.as_deref())
            }
        };
        if let Some(edit) = edit {
            text = edit.apply(&text);
        }
    }
    Ok(text)
}

impl WikiStore {
    /// Every heading of every `.org` file in the wiki.
    pub(crate) fn org_items(&self) -> Vec<OrgItem> {
        let org_files = self
            .tiddlers
            .iter()
            .filter(|(_, stored)| super::is_org_path(&stored.path));
        org_files
            .flat_map(|(title, stored)| {
                items(title, stored.fields.get("text").map_or("", String::as_str))
            })
            .collect()
    }

    /// Updates one heading in the file as it is on disk now and returns the updated item.
    pub(crate) fn org_item_update(&mut self, update: &OrgItemUpdate) -> AppResult<OrgItem> {
        let stored = self
            .tiddlers
            .get(&update.file)
            .ok_or_else(|| format!("Tiddler not found: {}", update.file))?;
        let path = stored.path.clone();
        if !super::is_org_path(&path) {
            return Err(format!("Not an Org file: {}", update.file));
        }
        let mut fields = self.read_org_file(&path)?;
        for name in ["title", "revision", "created"] {
            if let Some(value) = self.tiddlers[&update.file].fields.get(name) {
                fields.insert(name.into(), value.clone());
            }
        }
        if let Some(stored) = self.tiddlers.get_mut(&update.file) {
            stored.fields = fields.clone();
        }
        let text = update_text(fields.get("text").map_or("", String::as_str), update)?;
        fields.insert("text".into(), text.clone());
        self.save_tiddler(&update.file, fields)?;
        // The save can add a `#+DATE` line above the heading.
        let saved = self.tiddlers[&update.file].fields.get("text");
        let found = items(&update.file, saved.map_or("", String::as_str))
            .into_iter()
            .find(|item| item.path.last() == Some(&update.heading));
        found.ok_or_else(|| format!("Heading not found: {}", update.heading))
    }
}

#[cfg(test)]
#[path = "items_tests.rs"]
mod tests;
