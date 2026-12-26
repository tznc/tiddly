//! The second half of a round: sends what notes changed since both sides last agreed.

use std::collections::BTreeSet;

use rusqlite::Connection;

use super::event::{EventData, MARK, SOURCE, STAMP, UID};
use super::round::*;
use super::sides::*;
use super::store::{self, Calendar, Link, Trail};
use crate::app_core::AppResult;

enum PushError {
    /// The event changed or went away since the pull. The next round handles it.
    Later,
    Refused(String),
    Stop(RoundError),
}

impl From<RemoteError> for PushError {
    fn from(error: RemoteError) -> Self {
        match error {
            RemoteError::Conflict | RemoteError::Gone => Self::Later,
            RemoteError::Rejected(reason) => Self::Refused(reason),
            RemoteError::SignedOut => Self::Stop(RoundError::SignedOut),
            RemoteError::Failed(message) => Self::Stop(RoundError::Failed(message)),
        }
    }
}

impl From<String> for PushError {
    fn from(message: String) -> Self {
        Self::Stop(RoundError::Failed(message))
    }
}

enum Push {
    Create {
        note: Note,
        key: String,
        event: EventData,
    },
    Update {
        /// With the title that the note had when it was read.
        link: Link,
        event: EventData,
    },
    Delete(Link),
}

/// What to send, and the question that holds back new events, if there is one.
fn plan_pushes(
    calendar: &Calendar,
    notes: &mut dyn Notes,
    connection: &Connection,
    agreed: Option<Question>,
    report: &mut Report,
) -> AppResult<(Vec<Push>, Option<Question>)> {
    refresh_old_copies(calendar, notes, connection)?;
    let links = store::links(connection, calendar.id)?;
    let uids: BTreeSet<String> = links
        .iter()
        .flat_map(|link| [link.uid.clone(), link.trail.first_uid.clone()])
        .filter(|uid| !uid.is_empty())
        .collect();
    let mut shelf = shelve(calendar, notes, &links);
    let mut pushes = Vec::new();
    for link in links {
        match shelf.linked.remove(&link.remote_id) {
            None => pushes.push(Push::Delete(link)),
            Some(note) => {
                if let Some(event) = local_event(&note, Some(&link)).filter(|e| *e != link.base) {
                    let title = note.title;
                    let link = Link { title, ..link };
                    pushes.push(Push::Update { link, event });
                }
            }
        }
    }
    // A note can move here only from a calendar that this wiki also links. Any other mark is of a
    // calendar with the same name.
    let marks: BTreeSet<String> = store::calendars(connection, &calendar.wiki_root)?
        .iter()
        .map(mark)
        .collect();
    let (mut creates, mut foreign) = (Vec::new(), 0);
    for note in shelf.others {
        // An old note can be of an event that the calendar has, but that no import returns.
        let Some(event) = local_event(&note, None).filter(|event| !is_past(event)) else {
            continue;
        };
        let (uid, its_mark) = (field(&note, UID), field(&note, MARK));
        if uids.contains(uid) {
            let problem = "this note is a copy. To send it, remove its calendar-uid field.";
            report.problems.push(format!("{}: {problem}", note.title));
        } else if uid.is_empty() || its_mark.is_empty() {
            creates.push((note, event));
        } else if !marks.contains(its_mark) {
            foreign += 1;
        } else if its_mark != mark(calendar) {
            creates.push((note, event));
        }
        // The calendar deleted the event of any other note.
    }
    if foreign > 0 {
        report.problems.push(format!(
            "{foreign} event notes are from another calendar that is also called {}, so they are \
             not sent. To send one, remove its calendar-link field.",
            calendar.name
        ));
    }
    let question = Question {
        ask: Ask::SendNotes,
        count: creates.len(),
    };
    if !store::sends(connection, calendar.id)? {
        if question.count > 0 && !question.is_in(agreed) {
            return Ok((pushes, Some(question)));
        }
        store::allow_sends(connection, calendar.id)?;
    }
    for (mut note, event) in creates {
        let key = create_key(calendar, &note);
        if field(&note, UID).is_empty() {
            // Finds the note again if it is renamed while the event is sent.
            note.fields.insert(UID.into(), note_uid(&note));
            notes.save(&note.title, note.fields.clone())?;
        }
        pushes.push(Push::Create { note, key, event });
    }
    Ok((pushes, None))
}

/// Remembers `event` before `request` sends it. A clear refusal means that it did not arrive.
fn remembered(
    local: &dyn LocalSide,
    calendar: &Calendar,
    key: &str,
    event: &EventData,
    request: impl FnOnce() -> Result<RemoteEvent, RemoteError>,
) -> Result<RemoteEvent, PushError> {
    local.step(&mut |_, connection| store::put_sent(connection, calendar.id, key, event))?;
    let reply = request();
    if !matches!(reply, Err(RemoteError::Failed(_) | RemoteError::SignedOut)) {
        local.step(&mut |_, connection| {
            store::take_sent(connection, calendar.id, key).map(|_| ())
        })?;
    }
    Ok(reply?)
}

/// Sends one change and records the answer. The answer is not an edit: it can have the user's text
/// in another form, so the note keeps its own.
fn push_one(
    local: &dyn LocalSide,
    remote: &dyn Remote,
    calendar: &Calendar,
    push: Push,
) -> Result<(), PushError> {
    let (saved, sent) = match push {
        Push::Delete(link) => {
            match remote.delete(&link.remote_id, &link.etag) {
                Ok(()) | Err(RemoteError::Gone) => {}
                Err(error) => return Err(error.into()),
            }
            local.step(&mut |notes, connection| {
                // The note can still exist, under another calendar.
                for note in notes.events() {
                    if field(&note, UID) == link.uid && field(&note, SOURCE) != calendar.name {
                        unmark(notes, &note)?;
                    }
                }
                store::drop_link(connection, calendar.id, &link.remote_id)
            })?;
            return Ok(());
        }
        Push::Update { link, event } => {
            let id = &link.remote_id;
            let saved = remembered(local, calendar, id, &event, || {
                remote.update(id, &link.etag, &link.base, &event)
            })?;
            let link = Link {
                base: event,
                remote: saved.data.clone().tidy(),
                ..link
            };
            (saved, link)
        }
        Push::Create { note, key, event } => {
            let saved = remembered(local, calendar, &key, &event, || {
                remote.create(&key, &event)
            })?;
            let link = Link {
                remote_id: saved.id.clone(),
                uid: field(&note, UID).to_string(),
                title: note.title.clone(),
                etag: saved.etag.clone(),
                base: event,
                remote: saved.data.clone().tidy(),
                trail: Trail {
                    first_uid: field(&note, UID).to_string(),
                    stamp: field(&note, STAMP).to_string(),
                    ..Trail::default()
                },
            };
            (saved, link)
        }
    };
    local.step(&mut |notes, connection| {
        let links = [sent.clone()];
        match shelve(calendar, notes, &links)
            .linked
            .remove(&sent.remote_id)
        {
            Some(note) => absorb(
                calendar,
                notes,
                connection,
                Some(&note),
                Some(&sent),
                saved.clone(),
            ),
            // Deleted meanwhile: the next round deletes the event too.
            None => store::put_link(connection, calendar.id, &sent),
        }
    })?;
    Ok(())
}

pub(super) fn push(
    local: &dyn LocalSide,
    remote: &dyn Remote,
    calendar: &Calendar,
    // How many events were linked before the pull, which can have added more.
    linked: usize,
    agreed: Option<Question>,
    report: &mut Report,
) -> Result<(), RoundError> {
    let (mut pushes, mut held) = (Vec::new(), None);
    local.step(&mut |notes, connection| {
        (pushes, held) = plan_pushes(calendar, notes, connection, agreed, report)?;
        Ok(())
    })?;
    let deletes = pushes.iter().filter(|p| matches!(p, Push::Delete(_)));
    let deletes = Question {
        count: deletes.count(),
        ask: Ask::DeleteEvents,
    };
    ask_first(deletes, linked, agreed)?;
    for push in pushes {
        let title = match &push {
            Push::Create { event, .. } | Push::Update { event, .. } => event.title.clone(),
            Push::Delete(link) => link.base.title.clone(),
        };
        match push_one(local, remote, calendar, push) {
            Ok(()) => report.pushed += 1,
            Err(PushError::Later) => {}
            Err(PushError::Refused(reason)) => report.problems.push(format!("{title}: {reason}")),
            Err(PushError::Stop(error)) => return Err(error),
        }
    }
    held.map_or(Ok(()), |question| Err(RoundError::Question(question)))
}
