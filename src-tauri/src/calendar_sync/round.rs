//! One sync round of one linked calendar.

use std::collections::BTreeMap;

use chrono::{Duration, SecondsFormat, Utc};
use rusqlite::Connection;
use sha2::{Digest, Sha256};

use super::event::{merge, note_title, EventData, SOURCE, UID};
use super::push;
use super::sides::*;
use super::store::{self, Calendar, Link};
use crate::app_core::AppResult;

/// Changes handled in one hold of the core lock.
const STEP: usize = 50;
/// A round that would delete this many events, and more than half of them, asks first. A wiki
/// folder that is not mounted looks the same as every note deleted.
const MANY_DELETES: usize = 5;

/// How far back a calendar is imported.
const PAST_DAYS: i64 = 90;

/// The first moment of the import, `days_later` days into it.
fn past(days_later: i64) -> String {
    (Utc::now() - Duration::days(PAST_DAYS - days_later)).to_rfc3339_opts(SecondsFormat::Secs, true)
}

pub(crate) fn since() -> String {
    past(0)
}

/// Whether an event is too old for an import to have found it. The day in between covers an event
/// that ages while the round runs.
pub(super) fn is_past(event: &EventData) -> bool {
    let last = match event.when.rrule.split_once("UNTIL=") {
        Some((_, until)) => until,
        None if event.when.rrule.is_empty() => &event.when.end,
        None => return false,
    };
    let day =
        |value: &str| -> String { value.chars().filter(char::is_ascii_digit).take(8).collect() };
    day(last) < day(&past(1))
}

pub(super) fn field<'a>(note: &'a Note, name: &str) -> &'a str {
    note.fields
        .get(name)
        .map(String::as_str)
        .unwrap_or_default()
}

/// The same on each device that has the note, so two devices create one event.
pub(super) fn create_key(calendar: &Calendar, note: &Note) -> String {
    let parts = [
        &calendar.remote_id,
        field(note, UID),
        field(note, "created"),
    ];
    let digest = Sha256::digest(parts.join("\n"));
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// This calendar's notes, split into those of a link and the others.
pub(super) struct Shelf {
    pub linked: BTreeMap<String, Note>,
    pub others: Vec<Note>,
}

pub(super) fn shelve(calendar: &Calendar, notes: &dyn Notes, links: &[Link]) -> Shelf {
    let mut others: Vec<Note> = notes
        .events()
        .into_iter()
        .filter(|note| field(note, SOURCE) == calendar.name)
        .collect();
    let mut linked = BTreeMap::new();
    // A copied note has the same uid, so the note that kept its title goes first.
    for exact in [true, false] {
        for link in links {
            if linked.contains_key(&link.remote_id) {
                continue;
            }
            let found = others.iter().position(|note| {
                field(note, UID) == link.uid && (!exact || note.title == link.title)
            });
            if let Some(index) = found {
                linked.insert(link.remote_id.clone(), others.remove(index));
            }
        }
    }
    Shelf { linked, others }
}

/// The note as an event. Its title counts as unchanged while it is the one sync gave it, which can
/// differ from the event's own: `Standup (2)`.
pub(super) fn local_event(note: &Note, link: Option<&Link>) -> Option<EventData> {
    let mut event = EventData::from_note(&note.title, &note.fields)?;
    if let Some(link) = link.filter(|link| link.title == note.title) {
        event.title = link.base.title.clone();
    }
    Some(event)
}

fn free_title(notes: &dyn Notes, summary: &str) -> String {
    let base = note_title(summary);
    let mut title = base.clone();
    let mut number = 2;
    while notes.exists(&title) {
        title = format!("{base} ({number})");
        number += 1;
    }
    title
}

/// Merges `remote` into its note, or writes a new one, and remembers `remote` as agreed.
pub(super) fn absorb(
    calendar: &Calendar,
    notes: &mut dyn Notes,
    connection: &Connection,
    note: Option<&Note>,
    base: Option<&Link>,
    remote: RemoteEvent,
) -> AppResult<()> {
    let data = remote.data.tidy();
    let uid = if remote.uid.is_empty() {
        &remote.id
    } else {
        &remote.uid
    };
    let title = match note {
        None => {
            let title = free_title(notes, &data.title);
            notes.save(&title, data.new_note(uid, &calendar.name))?;
            title
        }
        Some(note) => {
            // A note whose start cannot be read has no edit to keep.
            let local = local_event(note, base).unwrap_or_else(|| data.clone());
            // Without an agreed copy the remote event stands.
            let merged = merge(base.map_or(&local, |link| &link.base), &local, &data);
            let mut fields = note.fields.clone();
            merged.write_to(&mut fields);
            fields.insert(UID.into(), uid.clone());
            if merged.title != local.title {
                let title = free_title(notes, &merged.title);
                notes.save(&title, fields)?;
                notes.delete(&note.title)?;
                title
            } else {
                if fields != note.fields {
                    notes.save(&note.title, fields)?;
                }
                note.title.clone()
            }
        }
    };
    let link = Link {
        uid: uid.clone(),
        remote_id: remote.id,
        title,
        etag: remote.etag,
        base: data,
    };
    store::put_link(connection, calendar.id, &link)
}

fn pull_one(
    calendar: &Calendar,
    notes: &mut dyn Notes,
    connection: &Connection,
    change: Change,
) -> AppResult<bool> {
    let links = store::links(connection, calendar.id)?;
    let shelf = shelve(calendar, notes, &links);
    let find = |id: &str| links.iter().find(|link| link.remote_id == id);
    match change {
        Change::Saved(remote) => {
            let link = find(&remote.id);
            let same = link.is_some_and(|link| link.base == remote.data.clone().tidy());
            let note = shelf.linked.get(&remote.id).or_else(|| {
                shelf.others.iter().find(|note| {
                    link.is_none()
                        && (field(note, UID) == remote.uid
                            || remote.key.as_ref() == Some(&create_key(calendar, note)))
                })
            });
            if let (Some(link), true) = (link, same) {
                // Only the etag is new. A deleted note stays deleted and is pushed as such.
                let link = Link {
                    etag: remote.etag,
                    ..link.clone()
                };
                store::put_link(connection, calendar.id, &link)?;
                return Ok(false);
            }
            absorb(calendar, notes, connection, note, link, *remote)?;
            Ok(true)
        }
        Change::Gone(id) => {
            let Some(link) = find(&id) else {
                return Ok(false);
            };
            if let Some(note) = shelf.linked.get(&id) {
                // An edited note is kept, and the push makes its event again.
                if local_event(note, Some(link)).as_ref() == Some(&link.base) {
                    notes.delete(&note.title)?;
                }
            }
            store::drop_link(connection, calendar.id, &id)?;
            Ok(true)
        }
    }
}

fn too_many(deleted: usize, linked: usize) -> bool {
    deleted >= MANY_DELETES && deleted * 2 > linked
}

/// Runs one round. `allow_many_deletes` is the user's answer to [`RoundError::ManyDeletes`].
pub(crate) fn run_round(
    local: &dyn LocalSide,
    remote: &dyn Remote,
    calendar: &Calendar,
    allow_many_deletes: bool,
) -> Result<Report, RoundError> {
    let (mut cursor, mut known, mut missing) = (None, BTreeMap::new(), 0);
    local.step(&mut |notes, connection| {
        let links = store::links(connection, calendar.id)?;
        missing = links.len() - shelve(calendar, notes, &links).linked.len();
        cursor = store::cursor(connection, calendar.id)?;
        known = links
            .into_iter()
            .map(|link| (link.remote_id, link.etag))
            .collect();
        Ok(())
    })?;
    if !allow_many_deletes && too_many(missing, known.len()) {
        return Err(RoundError::ManyDeletes {
            count: missing,
            in_wiki: false,
        });
    }

    let found = remote.changes(cursor.as_deref(), &known)?;
    let mut changes = found.changes;
    if let Some(all) = &found.all_ids {
        // A list can leave out an event that still exists, for example one moved out of its dates.
        for id in known.keys().filter(|id| !all.contains(*id)) {
            changes.push(match remote.get(id)? {
                Some(event) => Change::Saved(Box::new(event)),
                None => Change::Gone(id.clone()),
            });
        }
    }
    let gone = |change: &&Change| matches!(change, Change::Gone(id) if known.contains_key(id));
    let gone = changes.iter().filter(gone).count();
    if !allow_many_deletes && too_many(gone, known.len()) {
        return Err(RoundError::ManyDeletes {
            count: gone,
            in_wiki: true,
        });
    }

    let mut report = Report::default();
    for step in changes.chunks(STEP) {
        local.step(&mut |notes, connection| {
            for change in step {
                let changed = pull_one(calendar, notes, connection, change.clone())?;
                report.pulled += usize::from(changed);
            }
            Ok(())
        })?;
    }
    local.step(&mut |_, connection| {
        store::set_cursor(connection, calendar.id, found.cursor.as_deref())
    })?;
    if calendar.writable {
        push::push(local, remote, calendar, &mut report)?;
    }
    Ok(report)
}
