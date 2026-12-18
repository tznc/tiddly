//! Client side of free sync: the server allows one round per hour per user
//! (`sync_round_begin`). Wikis that want a round wait here in arrival order,
//! so the interval timers of open wikis do not race each other or ask the
//! server while the hour is spent.

use chrono::{DateTime, Duration, Utc};
use std::collections::HashSet;
use uuid::Uuid;

/// A wiki that stopped asking (its window closed) leaves the queue.
const STALE_AFTER_MINUTES: i64 = 5;

#[derive(Debug, PartialEq, Eq)]
pub enum Admit {
    Go,
    /// `position` is 1 for the next wiki to sync.
    Wait {
        next_at: DateTime<Utc>,
        position: usize,
    },
}

#[derive(Default)]
pub struct RoundQueue {
    next_at: Option<DateTime<Utc>>,
    open: Option<(Uuid, DateTime<Utc>)>,
    paid: HashSet<Uuid>,
    /// Wiki and when it last asked, oldest first.
    waiting: Vec<(Uuid, DateTime<Utc>)>,
}

impl RoundQueue {
    /// Whether the wiki may ask the server for a round now.
    pub fn admit(&mut self, wiki: Uuid, now: DateTime<Utc>) -> Admit {
        if self.paid.contains(&wiki)
            || matches!(self.open, Some((w, until)) if w == wiki && until > now)
        {
            return Admit::Go;
        }
        self.waiting
            .retain(|(w, seen)| *w == wiki || now - *seen < Duration::minutes(STALE_AFTER_MINUTES));
        let position = match self.waiting.iter().position(|(w, _)| *w == wiki) {
            Some(i) => {
                self.waiting[i].1 = now;
                i + 1
            }
            None => {
                self.waiting.push((wiki, now));
                self.waiting.len()
            }
        };
        match self.next_at {
            Some(next_at) if next_at > now => Admit::Wait { next_at, position },
            _ if position == 1 => Admit::Go,
            _ => Admit::Wait {
                next_at: now,
                position,
            },
        }
    }

    /// The server opened a round until `open_until`, or needs none (`None`:
    /// the owner pays).
    pub fn started(&mut self, wiki: Uuid, open_until: Option<DateTime<Utc>>) {
        self.waiting.retain(|(w, _)| *w != wiki);
        match open_until {
            Some(until) => {
                self.paid.remove(&wiki);
                self.open = Some((wiki, until));
                self.next_at = None;
            }
            None => {
                self.paid.insert(wiki);
            }
        }
    }

    /// The server refused a round until `next_at`.
    pub fn limited(&mut self, next_at: DateTime<Utc>) {
        self.next_at = Some(next_at);
    }

    /// Next allowed round and the wiki's queue position, for the Sync panel.
    pub fn status(&self, wiki: Uuid) -> (Option<DateTime<Utc>>, Option<usize>) {
        if self.paid.contains(&wiki) {
            return (None, None);
        }
        let position = self
            .waiting
            .iter()
            .position(|(w, _)| *w == wiki)
            .map(|i| i + 1);
        (self.next_at, position)
    }
}
