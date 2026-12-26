//! One sync round of one linked calendar.

use std::collections::{BTreeMap, BTreeSet};

use chrono::{DateTime, Duration, NaiveDate, Utc};
use rusqlite::Connection;
use sha2::{Digest, Sha256};

use super::event::{
    arrived, is_title_for, merge, note_title, EventData, When, MARK, SOURCE, STAMP, UID,
};
use super::push;
use super::sides::*;
use super::store::{self, Calendar, Link, Trail};
use crate::app_core::AppResult;
use crate::TwFields;

/// Changes handled in one hold of the core lock.
const STEP: usize = 50;
/// Earlier versions of an event kept for drafts that are still open.
const TRAIL: usize = 10;
/// A round that would delete this many events, and more than half of them, asks first. A wiki
/// folder that is not mounted looks the same as every note deleted.
const MANY_DELETES: usize = 5;

/// How far back a calendar is imported.
const PAST_DAYS: i64 = 90;

/// The first moment that an import covers.
pub(crate) fn since() -> DateTime<Utc> {
    Utc::now() - Duration::days(PAST_DAYS)
}

/// Whether an event is too old for an import to have found it. The day in between covers an event
/// that ages while the round runs.
/// A day by which a series with a `COUNT` has ended for certain. It can end long before.
fn last_counted_day(when: &When) -> Option<NaiveDate> {
    let part = |name: &str| {
        let mut parts = when
            .rrule
            .split(';')
            .filter_map(|part| part.split_once('='));
        parts.find(|part| part.0 == name).map(|part| part.1)
    };
    let count: i64 = part("COUNT")?.parse().ok()?;
    let interval: i64 = part("INTERVAL").unwrap_or("1").parse().ok()?;
    // The longest wait for a next day, such as 29 February.
    let days = match part("FREQ")? {
        "DAILY" | "WEEKLY" if part("BYMONTH").is_none() => 7,
        "MONTHLY" if part("BYMONTH").is_none() => 100,
        "YEARLY" => 8 * 366,
        _ => return None,
    };
    let start: NaiveDate = when.start.get(..10)?.parse().ok()?;
    let days = count.checked_mul(interval)?.checked_mul(days)?;
    start.checked_add_signed(Duration::try_days(days)?)
}

pub(super) fn is_past(event: &EventData) -> bool {
    let rule = &event.when.rrule;
    let counted;
    let last = match rule.split_once("UNTIL=") {
        Some((_, until)) => until,
        None if rule.is_empty() => &event.when.end,
        None => match last_counted_day(&event.when) {
            Some(day) => {
                counted = day.to_string();
                &counted
            }
            None => return false,
        },
    };
    let day =
        |value: &str| -> String { value.chars().filter(char::is_ascii_digit).take(8).collect() };
    day(last) < (since() + Duration::days(1)).format("%Y%m%d").to_string()
}

pub(super) fn field<'a>(note: &'a Note, name: &str) -> &'a str {
    note.fields
        .get(name)
        .map(String::as_str)
        .unwrap_or_default()
}

fn digest(parts: &[&str]) -> String {
    let digest = Sha256::digest(parts.join("\n"));
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// The note's uid. A note written by hand has none: it gets the same one on each device.
pub(super) fn note_uid(note: &Note) -> String {
    match field(note, UID) {
        "" => digest(&[&note.title, field(note, "created")]),
        uid => uid.to_string(),
    }
}

/// The same on each device that has the note, so two devices create one event.
pub(super) fn create_key(calendar: &Calendar, note: &Note) -> String {
    let uid = note_uid(note);
    digest(&[&calendar.remote_id, &uid, field(note, "created")])
}

/// The value of [`MARK`] on the notes of this calendar's events.
pub(super) fn mark(calendar: &Calendar) -> String {
    digest(&[&calendar.remote_id])[..16].to_string()
}

/// Lets a note whose event is gone be sent as a new one.
pub(super) fn unmark(notes: &mut dyn Notes, note: &Note) -> AppResult<()> {
    let mut fields = note.fields.clone();
    match fields.remove(MARK) {
        Some(_) => notes.save(&note.title, fields),
        None => Ok(()),
    }
}

/// This calendar's notes, split into those of a link and the others.
pub(super) struct Shelf {
    pub linked: BTreeMap<String, Note>,
    pub others: Vec<Note>,
}

/// Whether another computer synced this note last, and this one only has its file.
fn is_from_elsewhere(note: &Note, link: &Link) -> bool {
    field(note, STAMP) != link.trail.stamp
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
                let uid = note_uid(note);
                (uid == link.uid || uid == link.trail.first_uid)
                    && (!exact || note.title == link.title)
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

/// A title for a note with `fields`. The same note can have it already, if an earlier rename
/// stopped after its first half.
fn free_title(notes: &dyn Notes, summary: &str, fields: &TwFields) -> String {
    let own: BTreeSet<String> = notes
        .events()
        .into_iter()
        .filter(|note| is_same_text(&note.fields, fields))
        .map(|note| note.title)
        .collect();
    let base = note_title(summary);
    let mut title = base.clone();
    let mut number = 2;
    while notes.exists(&title) && !own.contains(&title) {
        title = format!("{base} ({number})");
        number += 1;
    }
    title
}

/// Whether two notes differ in nothing that a user wrote.
pub(super) fn is_same_text(one: &TwFields, other: &TwFields) -> bool {
    let written = |fields: &TwFields| {
        let mut fields = fields.clone();
        for name in ["title", "bag", "revision", "modified", "modifier", STAMP] {
            fields.remove(name);
        }
        fields
    };
    written(one) == written(other)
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
    let mut trail = base.map(|link| link.trail.clone()).unwrap_or_default();
    let stamp = digest(&[&serde_json::to_string(&data).map_err(|error| error.to_string())?]);
    let (title, given, agreed) = match note {
        None => {
            let mut fields = data.new_note(uid, &calendar.name);
            fields.insert(MARK.into(), mark(calendar));
            fields.insert(STAMP.into(), stamp.clone());
            let title = free_title(notes, &data.title, &fields);
            notes.save(&title, fields)?;
            trail.stamp = stamp;
            (title, true, data.clone())
        }
        Some(note) => {
            // A note whose start cannot be read has no edit to keep.
            let mut local = local_event(note, base).unwrap_or_else(|| data.clone());
            let before = field(note, STAMP).to_string();
            // Another device can have synced this note, and named it, since this one did.
            let known = base.filter(|link| !is_from_elsewhere(note, link));
            let untouched = base.is_some_and(|link| link.title == note.title);
            if known.is_none() && !untouched && is_title_for(&note.title, &data.title) {
                local.title = data.title.clone();
            }
            // The last event that the note and the calendar both had, in the form of each.
            let (old, old_remote) = match base.filter(|_| known.is_some() || before != stamp) {
                Some(link) => (link.base.clone(), link.remote.clone()),
                // What this note says beyond `data` was typed later.
                None if before == stamp => (data.clone(), data.clone()),
                // Without an agreed copy the remote event stands.
                None => (local.clone(), local.clone()),
            };
            let merged = merge(&old_remote, &local, &data);
            let mut fields = note.fields.clone();
            merged.write_to(&mut fields);
            fields.insert(UID.into(), uid.clone());
            fields.insert(MARK.into(), mark(calendar));
            fields.insert(STAMP.into(), stamp.clone());
            let title = match merged.title == local.title || note_title(&merged.title) == note.title
            {
                true => note.title.clone(),
                false => free_title(notes, &merged.title, &fields),
            };
            if base.is_none() {
                trail.first_uid = note_uid(note);
            }
            if title != note.title || fields != note.fields {
                notes.save(&title, fields)?;
            }
            if before != stamp {
                trail
                    .earlier
                    .retain(|(name, _)| *name != before && *name != stamp);
                trail.earlier.push((before, old.clone()));
                let extra = trail.earlier.len().saturating_sub(TRAIL);
                trail.earlier.drain(..extra);
            }
            trail.stamp = stamp;
            if title != note.title {
                notes.delete(&note.title)?;
            }
            let given = merged.title == data.title;
            (title, given, merge(&old_remote, &old, &data))
        }
    };
    // The user's own new title is not the one that sync gave: it still has to be sent.
    let title = match base {
        Some(link) if !given => link.title.clone(),
        _ => title,
    };
    let link = Link {
        uid: uid.clone(),
        remote_id: remote.id,
        title,
        etag: remote.etag,
        base: agreed,
        remote: data,
        trail,
    };
    store::put_link(connection, calendar.id, &link)
}

/// Joins each saved draft that was opened before sync last wrote its note with what sync wrote.
/// Without this, the draft's old values would count as the user's edits.
pub(super) fn refresh_old_copies(
    calendar: &Calendar,
    notes: &mut dyn Notes,
    connection: &Connection,
) -> AppResult<()> {
    let links = store::links(connection, calendar.id)?;
    let shelf = shelve(calendar, notes, &links);
    for link in &links {
        let Some(note) = shelf.linked.get(&link.remote_id) else {
            continue;
        };
        let stamp = field(note, STAMP);
        let mut earlier = link.trail.earlier.iter().rev();
        let opened_on =
            earlier.find(|(earlier, _)| earlier == stamp && *earlier != link.trail.stamp);
        let (Some((_, opened_on)), Some(local)) = (opened_on, local_event(note, Some(link))) else {
            continue;
        };
        // The title is not a value of the note: it is where the note is.
        let opened_on = EventData {
            title: link.base.title.clone(),
            ..opened_on.clone()
        };
        let mut fields = note.fields.clone();
        merge(&opened_on, &local, &link.base).write_to(&mut fields);
        fields.insert(UID.into(), link.uid.clone());
        fields.insert(MARK.into(), mark(calendar));
        fields.insert(STAMP.into(), link.trail.stamp.clone());
        notes.save(&note.title, fields)?;
    }
    Ok(())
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
            let data = remote.data.clone().tidy();
            let same = link.is_some_and(|link| link.remote == data);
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
            // This can be a write of this computer whose reply got lost.
            let mut sent = store::take_sent(connection, calendar.id, &remote.id)?;
            if let (None, None, Some(key)) = (&sent, link, &remote.key) {
                sent = store::take_sent(connection, calendar.id, key)?;
            }
            let Some(sent) = sent else {
                absorb(calendar, notes, connection, note, link, *remote)?;
                return Ok(true);
            };
            let link = match link {
                Some(link) => Link {
                    base: arrived(&link.base, &sent, &data),
                    remote: arrived(&link.remote, &sent, &data),
                    ..link.clone()
                },
                None => Link {
                    remote_id: remote.id.clone(),
                    uid: remote.uid.clone(),
                    title: sent.title.clone(),
                    etag: remote.etag.clone(),
                    base: sent.clone(),
                    remote: sent,
                    trail: Trail {
                        first_uid: note.map(note_uid).unwrap_or_default(),
                        stamp: note.map(|n| field(n, STAMP).into()).unwrap_or_default(),
                        ..Trail::default()
                    },
                },
            };
            match note {
                Some(_) => absorb(calendar, notes, connection, note, Some(&link), *remote)?,
                // Deleted since: the push deletes the event too.
                None => store::put_link(connection, calendar.id, &link)?,
            }
            Ok(true)
        }
        Change::Gone(id) => {
            let Some(link) = find(&id) else {
                return Ok(false);
            };
            if let Some(note) = shelf.linked.get(&id) {
                // A note that was edited here is kept, and the push makes its event again.
                let as_agreed = local_event(note, Some(link)).as_ref() == Some(&link.base);
                if as_agreed || is_from_elsewhere(note, link) {
                    notes.delete(&note.title)?;
                } else {
                    unmark(notes, note)?;
                }
            }
            store::drop_link(connection, calendar.id, &id)?;
            Ok(true)
        }
    }
}

/// Asks before a round deletes many events of one side, unless the user agreed to that many there.
pub(super) fn ask_first(
    deletes: Question,
    linked: usize,
    agreed: Option<Question>,
) -> Result<(), RoundError> {
    let many = deletes.count >= MANY_DELETES && deletes.count * 2 > linked;
    match many && !deletes.is_in(agreed) {
        true => Err(RoundError::Question(deletes)),
        false => Ok(()),
    }
}

/// Moves the link of an event that is gone to an event with the same uid: a provider can give an
/// event a new id.
fn follow_moves(
    calendar: &Calendar,
    connection: &Connection,
    changes: &mut Vec<Change>,
) -> AppResult<()> {
    let links = store::links(connection, calendar.id)?;
    let mut gone: BTreeSet<String> = changes
        .iter()
        .filter_map(|change| match change {
            Change::Gone(id) => Some(id.clone()),
            Change::Saved(_) => None,
        })
        .collect();
    for change in changes.iter() {
        let Change::Saved(remote) = change else {
            continue;
        };
        if links.iter().any(|link| link.remote_id == remote.id) {
            continue;
        }
        let old = links
            .iter()
            .find(|link| link.uid == remote.uid && gone.contains(&link.remote_id));
        if let Some(old) = old {
            let link = Link {
                remote_id: remote.id.clone(),
                ..old.clone()
            };
            store::drop_link(connection, calendar.id, &old.remote_id)?;
            store::put_link(connection, calendar.id, &link)?;
            gone.remove(&old.remote_id);
        }
    }
    changes.retain(|change| !matches!(change, Change::Gone(id) if !gone.contains(id)));
    Ok(())
}

/// Runs one round. `agreed` is what the user allowed after a [`RoundError::Question`].
pub(crate) fn run_round(
    local: &dyn LocalSide,
    remote: &dyn Remote,
    calendar: &Calendar,
    agreed: Option<Question>,
) -> Result<Report, RoundError> {
    let (mut cursor, mut known) = (None, BTreeMap::new());
    local.step(&mut |_, connection| {
        cursor = store::cursor(connection, calendar.id)?;
        known = store::links(connection, calendar.id)?
            .into_iter()
            .map(|link| (link.remote_id, link.etag))
            .collect();
        Ok(())
    })?;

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
    for change in &mut changes {
        match change {
            Change::Saved(event) if event.uid.is_empty() => event.uid = event.id.clone(),
            _ => {}
        }
    }
    let mut gone = 0;
    local.step(&mut |notes, connection| {
        refresh_old_copies(calendar, notes, connection)?;
        follow_moves(calendar, connection, &mut changes)?;
        let shelf = shelve(calendar, notes, &store::links(connection, calendar.id)?);
        // An event whose note is gone too is already deleted on both sides.
        let deletes = |c: &&Change| matches!(c, Change::Gone(id) if shelf.linked.contains_key(id));
        gone = changes.iter().filter(deletes).count();
        Ok(())
    })?;
    let deletes = Question {
        count: gone,
        ask: Ask::DeleteNotes,
    };
    ask_first(deletes, known.len(), agreed)?;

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
        push::push(local, remote, calendar, known.len(), agreed, &mut report)?;
    } else {
        local.step(&mut |notes, connection| {
            let links = store::links(connection, calendar.id)?;
            let shelf = shelve(calendar, notes, &links);
            for link in &links {
                let note = shelf.linked.get(&link.remote_id);
                let event = note.and_then(|note| local_event(note, Some(link)));
                if event.is_some_and(|event| event != link.base) {
                    let problem = "this calendar is read only, so the change stays in the wiki.";
                    report.problems.push(format!("{}: {problem}", link.title));
                }
            }
            Ok(())
        })?;
    }
    Ok(report)
}
