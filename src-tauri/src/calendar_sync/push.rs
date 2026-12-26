//! The second half of a round: sends what notes changed since both sides last agreed.

use rusqlite::Connection;

use super::event::{EventData, UID};
use super::round::{absorb, ask_first, create_key, field, is_past, local_event, shelve};
use super::sides::*;
use super::store::{self, Calendar, Link};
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
        link: Link,
        event: EventData,
    },
    Delete(Link),
}

fn plan_pushes(
    calendar: &Calendar,
    notes: &dyn Notes,
    connection: &Connection,
) -> AppResult<Vec<Push>> {
    let links = store::links(connection, calendar.id)?;
    let mut shelf = shelve(calendar, notes, &links);
    let mut pushes = Vec::new();
    for link in links {
        match shelf.linked.remove(&link.remote_id) {
            None => pushes.push(Push::Delete(link)),
            Some(note) => {
                if let Some(event) = local_event(&note, Some(&link)).filter(|e| *e != link.base) {
                    pushes.push(Push::Update { link, event });
                }
            }
        }
    }
    for note in shelf.others {
        // An old note can be of an event that the calendar has, but that no import returns.
        if let Some(event) = local_event(&note, None).filter(|event| !is_past(event)) {
            let key = create_key(calendar, &note);
            pushes.push(Push::Create { note, key, event });
        }
    }
    Ok(pushes)
}

/// Sends one change and records the answer. A provider may store less than it was sent, so its
/// answer is merged back into the note.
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
            local.step(&mut |_, connection| {
                store::drop_link(connection, calendar.id, &link.remote_id)
            })?;
            return Ok(());
        }
        Push::Update { link, event } => {
            let saved = remote.update(&link.remote_id, &link.etag, &link.base, &event)?;
            (
                saved,
                Link {
                    base: event,
                    ..link
                },
            )
        }
        Push::Create { note, key, event } => {
            let saved = remote.create(&key, &event)?;
            let link = Link {
                remote_id: saved.id.clone(),
                uid: field(&note, UID).to_string(),
                title: note.title,
                etag: saved.etag.clone(),
                base: event,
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
    agreed: Option<ManyDeletes>,
    report: &mut Report,
) -> Result<(), RoundError> {
    let (mut pushes, mut linked) = (Vec::new(), 0);
    local.step(&mut |notes, connection| {
        linked = store::links(connection, calendar.id)?.len();
        pushes = plan_pushes(calendar, notes, connection)?;
        Ok(())
    })?;
    let deletes = pushes.iter().filter(|p| matches!(p, Push::Delete(_)));
    let deletes = ManyDeletes {
        count: deletes.count(),
        in_wiki: false,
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
    Ok(())
}
