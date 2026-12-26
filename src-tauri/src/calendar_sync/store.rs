//! What this computer remembers of each linked calendar, in `tiddly.db`.

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{de::DeserializeOwned, Deserialize, Serialize};

use super::event::EventData;
use crate::app_core::AppResult;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Google,
    Microsoft,
    Icloud,
}

impl Provider {
    pub(crate) const ALL: [Self; 3] = [Self::Google, Self::Microsoft, Self::Icloud];

    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Google => "google",
            Self::Microsoft => "microsoft",
            Self::Icloud => "icloud",
        }
    }
}

/// An account that this computer is signed in to. Its secret is in the keychain.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Account {
    pub id: String,
    pub provider: Provider,
    /// Its email address.
    pub label: String,
}

/// An outside calendar linked to a wiki.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct Calendar {
    pub id: i64,
    pub wiki_root: String,
    pub account_id: String,
    /// The provider's own id or address of the calendar.
    pub remote_id: String,
    /// The value of the Calendar field (`calendar-source`) on its events.
    pub name: String,
    pub writable: bool,
}

/// A note and the remote event it mirrors.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct Link {
    pub remote_id: String,
    pub uid: String,
    pub title: String,
    pub etag: String,
    /// The event as the note had it when both sides last agreed.
    pub base: EventData,
    /// The same event as the calendar gave it, which can put the same text in another form.
    pub remote: EventData,
    pub trail: Trail,
}

/// What earlier copies of a linked note look like.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub(crate) struct Trail {
    /// The note's uid before it had an event.
    pub first_uid: String,
    /// The stamp that sync last gave the note.
    pub stamp: String,
    /// The event under each earlier stamp, oldest first.
    pub earlier: Vec<(String, EventData)>,
}

fn error(error: rusqlite::Error) -> String {
    error.to_string()
}

fn to_json(value: &impl Serialize) -> AppResult<String> {
    serde_json::to_string(value).map_err(|error| error.to_string())
}

fn from_json<T: DeserializeOwned>(value: &str) -> AppResult<T> {
    serde_json::from_str(value).map_err(|error| error.to_string())
}

pub(crate) fn init_schema(connection: &Connection) -> AppResult<()> {
    connection
        .execute_batch(
            "CREATE TABLE IF NOT EXISTS calendar_links (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                wiki_root TEXT NOT NULL,
                account_id TEXT NOT NULL,
                remote_id TEXT NOT NULL,
                name TEXT NOT NULL,
                writable INTEGER NOT NULL,
                cursor TEXT,
                sends INTEGER NOT NULL DEFAULT 0,
                UNIQUE (wiki_root, account_id, remote_id),
                UNIQUE (wiki_root, name)
            );
            CREATE TABLE IF NOT EXISTS calendar_accounts (
                id TEXT PRIMARY KEY,
                provider TEXT NOT NULL,
                label TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS calendar_events (
                calendar_id INTEGER NOT NULL,
                remote_id TEXT NOT NULL,
                uid TEXT NOT NULL,
                title TEXT NOT NULL,
                etag TEXT NOT NULL,
                base TEXT NOT NULL,
                remote TEXT NOT NULL,
                trail TEXT NOT NULL,
                PRIMARY KEY (calendar_id, remote_id)
            );
            CREATE TABLE IF NOT EXISTS calendar_sends (
                calendar_id INTEGER NOT NULL,
                key TEXT NOT NULL,
                event TEXT NOT NULL,
                PRIMARY KEY (calendar_id, key)
            );",
        )
        .map_err(error)
}

fn calendar(row: &Row<'_>) -> rusqlite::Result<Calendar> {
    Ok(Calendar {
        id: row.get(0)?,
        wiki_root: row.get(1)?,
        account_id: row.get(2)?,
        remote_id: row.get(3)?,
        name: row.get(4)?,
        writable: row.get(5)?,
    })
}

pub(crate) fn calendars(connection: &Connection, wiki_root: &str) -> AppResult<Vec<Calendar>> {
    connection
        .prepare(
            "SELECT id, wiki_root, account_id, remote_id, name, writable
             FROM calendar_links WHERE wiki_root = ?1 ORDER BY name",
        )
        .and_then(|mut query| query.query_map([wiki_root], calendar)?.collect())
        .map_err(error)
}

/// Links a calendar and returns its id. `calendar.id` is ignored.
pub(crate) fn add_calendar(connection: &Connection, calendar: &Calendar) -> AppResult<i64> {
    connection
        .execute(
            "INSERT INTO calendar_links (wiki_root, account_id, remote_id, name, writable)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                calendar.wiki_root,
                calendar.account_id,
                calendar.remote_id,
                calendar.name,
                calendar.writable
            ],
        )
        .map_err(error)?;
    Ok(connection.last_insert_rowid())
}

/// Forgets a calendar. Its notes stay in the wiki and its events stay in the calendar.
pub(crate) fn remove_calendar(connection: &Connection, id: i64) -> AppResult<()> {
    for sql in [
        "DELETE FROM calendar_events WHERE calendar_id = ?1",
        "DELETE FROM calendar_links WHERE id = ?1",
    ] {
        connection.execute(sql, [id]).map_err(error)?;
    }
    Ok(())
}

pub(crate) fn put_account(connection: &Connection, account: &Account) -> AppResult<()> {
    connection
        .execute(
            "INSERT OR REPLACE INTO calendar_accounts (id, provider, label) VALUES (?1, ?2, ?3)",
            params![account.id, account.provider.name(), account.label],
        )
        .map(|_| ())
        .map_err(error)
}

pub(crate) fn accounts(connection: &Connection) -> AppResult<Vec<Account>> {
    let rows: Vec<(String, String, String)> = connection
        .prepare("SELECT id, provider, label FROM calendar_accounts ORDER BY label")
        .and_then(|mut query| {
            query
                .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
                .collect()
        })
        .map_err(error)?;
    let account = |(id, name, label): (String, String, String)| {
        let provider = Provider::ALL.into_iter().find(|p| p.name() == name)?;
        Some(Account {
            id,
            provider,
            label,
        })
    };
    Ok(rows.into_iter().filter_map(account).collect())
}

/// Forgets an account and its links in every wiki.
pub(crate) fn remove_account(connection: &Connection, id: &str) -> AppResult<()> {
    for sql in [
        "DELETE FROM calendar_events WHERE calendar_id IN
         (SELECT id FROM calendar_links WHERE account_id = ?1)",
        "DELETE FROM calendar_sends WHERE calendar_id IN
         (SELECT id FROM calendar_links WHERE account_id = ?1)",
        "DELETE FROM calendar_links WHERE account_id = ?1",
        "DELETE FROM calendar_accounts WHERE id = ?1",
    ] {
        connection.execute(sql, [id]).map_err(error)?;
    }
    Ok(())
}

/// The ids of the account's links, in every wiki.
pub(crate) fn calendars_of(connection: &Connection, account_id: &str) -> AppResult<Vec<i64>> {
    connection
        .prepare("SELECT id FROM calendar_links WHERE account_id = ?1")
        .and_then(|mut query| query.query_map([account_id], |row| row.get(0))?.collect())
        .map_err(error)
}

/// Whether the account may write to one of its calendars, in every wiki that links it.
pub(crate) fn set_writable(
    connection: &Connection,
    account_id: &str,
    remote_id: &str,
    writable: bool,
) -> AppResult<()> {
    let sql = "UPDATE calendar_links SET writable = ?3 WHERE account_id = ?1 AND remote_id = ?2";
    let done = connection.execute(sql, params![account_id, remote_id, writable]);
    done.map(|_| ()).map_err(error)
}

pub(crate) fn cursor(connection: &Connection, id: i64) -> AppResult<Option<String>> {
    connection
        .query_row(
            "SELECT cursor FROM calendar_links WHERE id = ?1",
            [id],
            |row| row.get(0),
        )
        .optional()
        .map(Option::flatten)
        .map_err(error)
}

pub(crate) fn set_cursor(connection: &Connection, id: i64, cursor: Option<&str>) -> AppResult<()> {
    connection
        .execute(
            "UPDATE calendar_links SET cursor = ?2 WHERE id = ?1",
            params![id, cursor],
        )
        .map(|_| ())
        .map_err(error)
}

/// Whether new notes go to the calendar without a question.
pub(crate) fn sends(connection: &Connection, id: i64) -> AppResult<bool> {
    let sql = "SELECT sends FROM calendar_links WHERE id = ?1";
    let row = connection.query_row(sql, [id], |row| row.get(0));
    row.map_err(error)
}

pub(crate) fn allow_sends(connection: &Connection, id: i64) -> AppResult<()> {
    let sql = "UPDATE calendar_links SET sends = 1 WHERE id = ?1";
    connection.execute(sql, [id]).map(|_| ()).map_err(error)
}

pub(crate) fn links(connection: &Connection, calendar_id: i64) -> AppResult<Vec<Link>> {
    let rows: Vec<(Link, [String; 3])> = connection
        .prepare(
            "SELECT remote_id, uid, title, etag, base, remote, trail FROM calendar_events
             WHERE calendar_id = ?1 ORDER BY remote_id",
        )
        .and_then(|mut query| {
            query
                .query_map([calendar_id], |row| {
                    let link = Link {
                        remote_id: row.get(0)?,
                        uid: row.get(1)?,
                        title: row.get(2)?,
                        etag: row.get(3)?,
                        ..Link::default()
                    };
                    Ok((link, [row.get(4)?, row.get(5)?, row.get(6)?]))
                })?
                .collect()
        })
        .map_err(error)?;
    rows.into_iter()
        .map(|(link, [base, remote, trail])| {
            Ok(Link {
                base: from_json(&base)?,
                remote: from_json(&remote)?,
                trail: from_json(&trail)?,
                ..link
            })
        })
        .collect()
}

pub(crate) fn put_link(connection: &Connection, calendar_id: i64, link: &Link) -> AppResult<()> {
    let (base, remote) = (to_json(&link.base)?, to_json(&link.remote)?);
    let trail = to_json(&link.trail)?;
    connection
        .execute(
            "INSERT OR REPLACE INTO calendar_events (calendar_id, remote_id, uid, title, etag, base, remote, trail)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![calendar_id, link.remote_id, link.uid, link.title, link.etag, base, remote, trail],
        )
        .map(|_| ())
        .map_err(error)
}

/// Remembers what a request is about to write, in case its reply gets lost. `key` is the id of the
/// event, or the key of a new one.
pub(crate) fn put_sent(
    connection: &Connection,
    calendar_id: i64,
    key: &str,
    event: &EventData,
) -> AppResult<()> {
    let sql = "INSERT OR REPLACE INTO calendar_sends (calendar_id, key, event) VALUES (?1, ?2, ?3)";
    let done = connection.execute(sql, params![calendar_id, key, to_json(event)?]);
    done.map(|_| ()).map_err(error)
}

/// What was sent under `key` without a known answer. This forgets it.
pub(crate) fn take_sent(
    connection: &Connection,
    calendar_id: i64,
    key: &str,
) -> AppResult<Option<EventData>> {
    let sql = "DELETE FROM calendar_sends WHERE calendar_id = ?1 AND key = ?2 RETURNING event";
    let sent: Option<String> = connection
        .query_row(sql, params![calendar_id, key], |row| row.get(0))
        .optional()
        .map_err(error)?;
    sent.map(|sent| from_json(&sent)).transpose()
}

pub(crate) fn drop_link(
    connection: &Connection,
    calendar_id: i64,
    remote_id: &str,
) -> AppResult<()> {
    connection
        .execute(
            "DELETE FROM calendar_events WHERE calendar_id = ?1 AND remote_id = ?2",
            params![calendar_id, remote_id],
        )
        .map(|_| ())
        .map_err(error)
}
