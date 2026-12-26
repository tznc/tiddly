//! Tauri commands for calendar sync. Shell commands, so no `tw_` prefix. The core lock is never
//! held during a network request.

use std::collections::BTreeSet;
use std::sync::atomic::Ordering;
use std::sync::Arc;

use rusqlite::Connection;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_opener::OpenerExt;

use crate::ai_keys::Keychain;
use crate::app_core::{AppCore, AppResult};
use crate::calendar_sync::{
    self as calendars, Account, CalendarState, CalendarSync, Provider, Question,
};
use crate::sync::http::UreqHttp;
use crate::{window_label_from_invoke, AppHost};

/// Sent to a window after a sync round of its wiki.
const CHANGED_EVENT: &str = "calendar-sync-changed";
#[cfg(desktop)]
const TICK: std::time::Duration = std::time::Duration::from_secs(120);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkedCalendar {
    id: i64,
    account_id: String,
    remote_id: String,
    name: String,
    writable: bool,
    #[serde(flatten)]
    state: CalendarState,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarSyncStatus {
    providers: Vec<Provider>,
    accounts: Vec<Account>,
    calendars: Vec<LinkedCalendar>,
    wiki_is_synced: bool,
}

#[derive(Serialize)]
pub struct AccountCalendar {
    id: String,
    name: String,
    writable: bool,
}

/// Creates the tables and the state that the commands use.
pub(crate) fn setup(core: &AppCore) -> AppResult<CalendarSync> {
    calendars::init_schema(&core.connection()?)?;
    Ok(CalendarSync::new(
        Arc::new(UreqHttp::new()),
        Arc::new(Keychain),
    ))
}

fn connection(app: &AppHandle) -> AppResult<Connection> {
    let host = app.state::<AppHost>();
    let core = host.core.lock().map_err(|error| error.to_string())?;
    core.connection()
}

fn wiki_root(app: &AppHandle, window_label: Option<String>) -> AppResult<String> {
    let host = app.state::<AppHost>();
    let core = host.core.lock().map_err(|error| error.to_string())?;
    let store = core.wiki_store_for_invocation(&window_label_from_invoke(window_label))?;
    Ok(store.wiki_root().display().to_string())
}

/// Runs work that waits for the network away from the main thread.
async fn background<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&AppHandle, &CalendarSync) -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(move || work(&app, &app.state::<CalendarSync>()))
        .await
        .map_err(|error| error.to_string())?
}

/// One round of the wiki's calendars. Its windows reload the notes that changed.
fn sync_wiki(app: &AppHandle, root: &str, only: Option<i64>, agreed: Option<Question>) {
    let host = app.state::<AppHost>();
    let sync = app.state::<CalendarSync>();
    let changed = sync.sync_with(&host.core, root, only, agreed, &|calendar, round| {
        let remote = sync.open(&connection(app)?, calendar)?;
        round(remote.as_ref());
        Ok(())
    });
    let windows = match host.core.lock() {
        Ok(core) => core.windows_showing(root),
        Err(_) => return,
    };
    for window in windows {
        if changed {
            let _ = app.emit_to(window.as_str(), crate::WIKI_FILES_CHANGED_EVENT, ());
        }
        let _ = app.emit_to(window.as_str(), CHANGED_EVENT, ());
    }
}

/// The open wikis that have linked calendars.
fn linked_wikis(app: &AppHandle) -> AppResult<Vec<String>> {
    let host = app.state::<AppHost>();
    let core = host.core.lock().map_err(|error| error.to_string())?;
    let connection = core.connection()?;
    let mut roots = Vec::new();
    for id in core.active_wiki_ids() {
        let store = core.wiki_store_by_id(&id)?;
        let root = store.wiki_root().display().to_string();
        if !calendars::linked(&connection, &root)?.is_empty() {
            roots.push(root);
        }
    }
    Ok(roots)
}

fn sync_open_wikis(app: &AppHandle) {
    for root in linked_wikis(app).unwrap_or_default() {
        sync_wiki(app, &root, None, None);
    }
}

/// Syncs the calendars of each open wiki every [`TICK`].
#[cfg(desktop)]
pub(crate) fn spawn_calendar_sync(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(TICK);
        sync_open_wikis(&app);
    });
}

#[tauri::command]
pub fn calendar_sync_status(
    app: AppHandle,
    window_label: Option<String>,
) -> AppResult<CalendarSyncStatus> {
    let root = wiki_root(&app, window_label)?;
    let connection = connection(&app)?;
    let sync = app.state::<CalendarSync>();
    let linked = calendars::linked(&connection, &root)?.into_iter();
    Ok(CalendarSyncStatus {
        providers: calendars::providers(),
        accounts: calendars::accounts(&connection)?,
        calendars: linked
            .map(|calendar| LinkedCalendar {
                state: sync.state(calendar.id),
                id: calendar.id,
                account_id: calendar.account_id,
                remote_id: calendar.remote_id,
                name: calendar.name,
                writable: calendar.writable,
            })
            .collect(),
        wiki_is_synced: crate::sync::local::linked_wiki(&connection, &root)?.is_some(),
    })
}

/// Google and Microsoft sign in in the browser; iCloud takes an app-specific password.
#[tauri::command]
pub async fn calendar_sync_sign_in(
    provider: Provider,
    email: Option<String>,
    password: Option<String>,
    app: AppHandle,
) -> AppResult<()> {
    background(app, move |app, sync| {
        let (account, secret) = match (provider, email, password) {
            (Provider::Icloud, Some(email), Some(password)) => {
                (sync.sign_in_icloud(&email, &password)?, password)
            }
            (Provider::Icloud, ..) => return Err("Enter an email address and a password.".into()),
            _ => sync.sign_in_browser(provider, &|url| {
                let opened = app.opener().open_url(url, None::<&str>);
                opened.map_err(|error| error.to_string())
            })?,
        };
        sync.keep(&connection(app)?, &account, &secret)?;
        let app = app.clone();
        std::thread::spawn(move || sync_open_wikis(&app));
        Ok(())
    })
    .await
}

#[tauri::command]
pub fn calendar_sync_cancel_sign_in(app: AppHandle) -> AppResult<()> {
    let sync = app.state::<CalendarSync>();
    sync.sign_in_cancelled.store(true, Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
pub async fn calendar_sync_sign_out(account_id: String, app: AppHandle) -> AppResult<()> {
    background(app, move |app, sync| {
        sync.sign_out(&connection(app)?, &account_id)
    })
    .await
}

#[tauri::command]
pub async fn calendar_sync_calendars(
    account_id: String,
    app: AppHandle,
) -> AppResult<Vec<AccountCalendar>> {
    background(app, move |app, sync| {
        let found = sync.calendars_now(&connection(app)?, &account_id)?;
        let calendar = |calendar: calendars::RemoteCalendar| AccountCalendar {
            id: calendar.id,
            name: calendar.name,
            writable: calendar.writable,
        };
        Ok(found.into_iter().map(calendar).collect())
    })
    .await
}

/// Links a calendar to the window's wiki and syncs it for the first time.
#[tauri::command]
pub async fn calendar_sync_link(
    account_id: String,
    remote_id: String,
    name: String,
    writable: bool,
    app: AppHandle,
    window_label: Option<String>,
) -> AppResult<()> {
    background(app, move |app, _| {
        let root = wiki_root(app, window_label)?;
        let connection = connection(app)?;
        let id = calendars::link(&connection, &root, &account_id, &remote_id, &name, writable)?;
        sync_wiki(app, &root, Some(id), None);
        Ok(())
    })
    .await
}

/// The calendar's notes stay in the wiki.
#[tauri::command]
pub fn calendar_sync_unlink(id: i64, app: AppHandle) -> AppResult<()> {
    calendars::unlink(&connection(&app)?, id)
}

/// Syncs one calendar of the window's wiki, or all of them. `agreed` holds the deletions that the
/// user allowed.
#[tauri::command]
pub async fn calendar_sync_now(
    id: Option<i64>,
    agreed: Option<Question>,
    app: AppHandle,
    window_label: Option<String>,
) -> AppResult<()> {
    background(app, move |app, sync| {
        let (root, connection) = (wiki_root(app, window_label)?, connection(app)?);
        let linked = calendars::linked(&connection, &root)?.into_iter();
        let accounts: BTreeSet<String> = linked.map(|link| link.account_id).collect();
        for account in accounts {
            // The round reports a service that does not answer.
            let _ = sync.calendars_now(&connection, &account);
        }
        sync_wiki(app, &root, id, agreed);
        Ok(())
    })
    .await
}
