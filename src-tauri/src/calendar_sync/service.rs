//! The app's calendar accounts, and the rounds of the calendars linked to a wiki.

use std::collections::HashMap;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use chrono::{SecondsFormat, Utc};
use rusqlite::Connection;
use serde::Serialize;
use sha2::{Digest, Sha256};

use super::api::{delete_secret, save_secret, Access};
use super::local::WikiSide;
use super::round::run_round;
use super::sides::{Question, Remote, RemoteError, RoundError};
use super::store::{self, Account, Calendar, Provider};
use crate::ai_keys::SecretStore;
use crate::app_core::AppResult;
use crate::sync::http::Http;
use crate::CoreLock;

/// How the last round of a calendar went. Kept until the app closes.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarState {
    pub last_synced: Option<String>,
    pub error: Option<String>,
    pub signed_out: bool,
    pub question: Option<Question>,
    pub problems: Vec<String>,
}

/// Opens a calendar and hands it to a round.
pub(crate) type Open<'a> =
    dyn Fn(&Calendar, &mut dyn FnMut(&dyn Remote)) -> Result<(), RemoteError> + 'a;

pub struct CalendarSync {
    pub(super) http: Arc<dyn Http>,
    pub(super) secrets: Arc<dyn SecretStore>,
    /// The sessions of the accounts used since the app started.
    pub(super) sessions: Mutex<HashMap<String, Arc<dyn Access>>>,
    states: Mutex<HashMap<i64, CalendarState>>,
    /// Held during a round, so that two never send the same change.
    round: Mutex<()>,
    pub(crate) sign_in_cancelled: AtomicBool,
}

pub(super) fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The same for each sign-in to an account, so that its links stay.
pub(crate) fn account_id(provider: Provider, label: &str) -> String {
    let name = format!("{}\n{}", provider.name(), label.to_lowercase());
    let digest = Sha256::digest(name);
    digest[..8].iter().map(|b| format!("{b:02x}")).collect()
}

/// Links a calendar to a wiki under a name that no other calendar of the wiki has.
pub(crate) fn link(
    connection: &Connection,
    wiki_root: &str,
    account_id: &str,
    remote_id: &str,
    name: &str,
    writable: bool,
) -> AppResult<i64> {
    let accounts = store::accounts(connection)?;
    let account = accounts.iter().find(|account| account.id == account_id);
    let account = account.ok_or("This account is not signed in.")?;
    let linked = store::calendars(connection, wiki_root)?;
    let same = |other: &Calendar| other.account_id == account_id && other.remote_id == remote_id;
    if linked.iter().any(same) {
        return Err("This calendar is already linked.".into());
    }
    let mut name = match name.trim() {
        "" => "Calendar".to_string(),
        name => name.to_string(),
    };
    let base = format!("{name} ({})", account.label);
    let mut number = 1;
    while linked.iter().any(|other| other.name == name) {
        name = match number {
            1 => base.clone(),
            _ => format!("{base} {number}"),
        };
        number += 1;
    }
    let calendar = Calendar {
        id: 0,
        wiki_root: wiki_root.into(),
        account_id: account_id.into(),
        remote_id: remote_id.into(),
        name,
        writable,
    };
    store::add_calendar(connection, &calendar)
}

impl CalendarSync {
    pub(crate) fn new(http: Arc<dyn Http>, secrets: Arc<dyn SecretStore>) -> Self {
        Self {
            http,
            secrets,
            sessions: Mutex::default(),
            states: Mutex::default(),
            round: Mutex::default(),
            sign_in_cancelled: AtomicBool::default(),
        }
    }

    pub(crate) fn state(&self, calendar: i64) -> CalendarState {
        lock(&self.states)
            .get(&calendar)
            .cloned()
            .unwrap_or_default()
    }

    /// Keeps an account that has just signed in.
    pub(crate) fn keep(
        &self,
        connection: &Connection,
        account: &Account,
        secret: &str,
    ) -> AppResult<()> {
        let mut sessions = lock(&self.sessions);
        if let Some(session) = sessions.remove(&account.id) {
            session.end();
        }
        save_secret(self.secrets.as_ref(), &account.id, secret)?;
        drop(sessions);
        store::put_account(connection, account)?;
        for id in store::calendars_of(connection, &account.id)? {
            if let Some(state) = lock(&self.states).get_mut(&id) {
                state.signed_out = false;
            }
        }
        Ok(())
    }

    /// Notes of the account's calendars stay in their wikis.
    pub(crate) fn sign_out(&self, connection: &Connection, account: &str) -> AppResult<()> {
        store::remove_account(connection, account)?;
        let mut sessions = lock(&self.sessions);
        if let Some(session) = sessions.remove(account) {
            session.end();
        }
        delete_secret(self.secrets.as_ref(), account)
    }

    /// Runs a round of each calendar linked to the wiki, or of `only` that one. Returns whether a
    /// note changed.
    pub(crate) fn sync_with(
        &self,
        core: &CoreLock,
        wiki_root: &str,
        only: Option<i64>,
        agreed: Option<Question>,
        open: &Open<'_>,
    ) -> bool {
        let _round = lock(&self.round);
        let linked = core
            .lock()
            .map_err(|error| error.to_string())
            .and_then(|core| core.connection())
            .and_then(|connection| store::calendars(&connection, wiki_root))
            .unwrap_or_default();
        let mut changed = false;
        for calendar in linked {
            if only.is_some_and(|id| id != calendar.id) {
                continue;
            }
            let side = WikiSide {
                core,
                wiki_root,
                calendar_id: calendar.id,
                changed: AtomicBool::default(),
            };
            let mut result = Err(RoundError::Failed("The calendar did not open.".into()));
            let opened = open(&calendar, &mut |remote| {
                result = run_round(&side, remote, &calendar, agreed);
            });
            if let Err(error) = opened {
                result = Err(error.into());
            }
            changed |= side.changed.into_inner();
            let mut state = CalendarState {
                last_synced: self.state(calendar.id).last_synced,
                ..Default::default()
            };
            match result {
                Ok(report) => {
                    let now = Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true);
                    state.last_synced = Some(now);
                    state.problems = report.problems;
                }
                Err(RoundError::SignedOut) => state.signed_out = true,
                Err(RoundError::Question(question)) => state.question = Some(question),
                Err(RoundError::Failed(message)) => state.error = Some(message),
            }
            lock(&self.states).insert(calendar.id, state);
        }
        changed
    }
}
