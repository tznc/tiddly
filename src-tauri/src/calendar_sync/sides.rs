//! The two sides of a sync round: a calendar at a provider, and the wiki.

use std::collections::{BTreeMap, BTreeSet};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};

use super::event::EventData;
use crate::app_core::AppResult;
use crate::TwFields;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RemoteEvent {
    pub id: String,
    pub etag: String,
    pub uid: String,
    /// The key that `create` made this event with, where the provider can tell.
    pub key: Option<String>,
    pub data: EventData,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Change {
    Saved(Box<RemoteEvent>),
    Gone(String),
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct Changes {
    pub changes: Vec<Change>,
    /// Where the next round starts.
    pub cursor: Option<String>,
    /// Every event id, when the provider listed the whole calendar.
    pub all_ids: Option<BTreeSet<String>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum RemoteError {
    /// The event changed since its etag. The next round merges it.
    Conflict,
    /// The event does not exist any more.
    Gone,
    /// The provider refuses this event, but others may still work.
    Rejected(String),
    SignedOut,
    Failed(String),
}

/// A calendar that a signed-in account can use.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RemoteCalendar {
    pub id: String,
    pub name: String,
    pub writable: bool,
}

/// One calendar at a provider. Every call is a network request.
pub(crate) trait Remote {
    /// What changed since `cursor`; everything without one. `known` holds the etag of each linked
    /// event, for a provider that can only list a calendar.
    fn changes(
        &self,
        cursor: Option<&str>,
        known: &BTreeMap<String, String>,
    ) -> Result<Changes, RemoteError>;
    fn get(&self, id: &str) -> Result<Option<RemoteEvent>, RemoteError>;
    /// Creates an event, or returns the one an earlier call with the same `key` made.
    fn create(&self, key: &str, event: &EventData) -> Result<RemoteEvent, RemoteError>;
    /// Sends what differs between `before` and `after`, unless the event changed since `etag`.
    fn update(
        &self,
        id: &str,
        etag: &str,
        before: &EventData,
        after: &EventData,
    ) -> Result<RemoteEvent, RemoteError>;
    fn delete(&self, id: &str, etag: &str) -> Result<(), RemoteError>;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Note {
    pub title: String,
    pub fields: TwFields,
}

/// The wiki's event notes.
pub(crate) trait Notes {
    /// Notes with the `CalendarEvent` tag that are not drafts.
    fn events(&self) -> Vec<Note>;
    fn exists(&self, title: &str) -> bool;
    fn save(&mut self, title: &str, fields: TwFields) -> AppResult<()>;
    fn delete(&mut self, title: &str) -> AppResult<()>;
}

/// Holds the core lock for one step. No network request may run inside a step.
pub(crate) trait LocalSide {
    fn step(&self, work: &mut Step<'_>) -> AppResult<()>;
}

pub(crate) type Step<'a> = dyn FnMut(&mut dyn Notes, &Connection) -> AppResult<()> + 'a;

/// What a round does only once the user agrees.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Ask {
    DeleteNotes,
    DeleteEvents,
    /// Send notes that were in the wiki before the calendar was linked.
    SendNotes,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Question {
    pub ask: Ask,
    pub count: usize,
}

impl Question {
    /// Whether `agreed` covers this: the same action, on at least as many.
    pub(super) fn is_in(self, agreed: Option<Self>) -> bool {
        agreed.is_some_and(|agreed| agreed.ask == self.ask && agreed.count >= self.count)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum RoundError {
    SignedOut,
    Question(Question),
    Failed(String),
}

impl From<String> for RoundError {
    fn from(message: String) -> Self {
        Self::Failed(message)
    }
}

impl From<RemoteError> for String {
    fn from(error: RemoteError) -> Self {
        match RoundError::from(error) {
            RoundError::Failed(message) => message,
            _ => "Sign in to this account again.".into(),
        }
    }
}

impl From<String> for RemoteError {
    fn from(message: String) -> Self {
        Self::Failed(message)
    }
}

impl From<RemoteError> for RoundError {
    fn from(error: RemoteError) -> Self {
        match error {
            RemoteError::SignedOut => Self::SignedOut,
            RemoteError::Conflict => Self::Failed("The calendar changed during the sync.".into()),
            RemoteError::Gone => Self::Failed("The calendar does not exist any more.".into()),
            RemoteError::Rejected(message) | RemoteError::Failed(message) => Self::Failed(message),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct Report {
    pub pulled: usize,
    pub pushed: usize,
    /// Events the provider refused, as `title: reason`.
    pub problems: Vec<String>,
}
