//! Tauri commands for cross-device sync. Shell commands, not syncadaptor
//! commands, so no `tw_` prefix. The core lock is taken per local step and
//! never held across a network request (see `sync::engine::LocalSide`).

use serde::{Deserialize, Serialize};
use tauri::State;
use uuid::Uuid;

use crate::app_core::{CoreLocal, SYNC_BATCH_SIZE};
use crate::sync::change::Change;
use crate::sync::engine::{run_round, LocalSide, PushBatch, SyncError, SyncReport, WikiCrypto};
use crate::sync::session::Auth;
use crate::sync::{local, store};
use crate::{window_label_from_invoke, AppHost};

/// Reaches the frontend as `"<code>: <message>"`; see `syncErrorCode` in
/// `src/lib/api.ts`.
#[derive(Debug)]
pub struct SyncCommandError {
    code: &'static str,
    message: String,
}

impl std::fmt::Display for SyncCommandError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl From<SyncCommandError> for String {
    fn from(error: SyncCommandError) -> Self {
        error.to_string()
    }
}

impl From<SyncError> for SyncCommandError {
    fn from(error: SyncError) -> Self {
        let (code, message) = match error {
            SyncError::PaymentRequired => (
                "payment_required",
                "Sync requires a paid subscription.".into(),
            ),
            SyncError::StaleKey => ("stale_key", "The wiki key changed; sync again.".into()),
            SyncError::Unauthorized => ("unauthorized", "Sign in to sync.".into()),
            SyncError::KeysMissing => (
                "keys_missing",
                "Set up or restore your sync keys on this device.".into(),
            ),
            SyncError::KeysExist => (
                "keys_exist",
                "Sync keys are already set up for this account. Choose Restore and enter your recovery passphrase.".into(),
            ),
            SyncError::Network(m) => ("network", m),
            SyncError::Corrupt(m) => ("corrupt", m),
            SyncError::UpdateRequired(_) => (
                "update_required",
                "This wiki has changes from a newer version of Tiddly. Update the app to keep syncing.".into(),
            ),
            SyncError::Local(m) => ("local", m),
        };
        Self { code, message }
    }
}

impl From<String> for SyncCommandError {
    fn from(message: String) -> Self {
        SyncError::Local(message).into()
    }
}

fn not_linked() -> SyncCommandError {
    SyncCommandError {
        code: "not_linked",
        message: "Sync is not enabled for this wiki.".into(),
    }
}

type SyncResult<T> = Result<T, SyncCommandError>;
/// What commands return: errors as `"<code>: <message>"` strings.
type CommandResult<T> = Result<T, String>;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncAuthArgs {
    project_url: String,
    api_key: String,
    access_token: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    signed_in: bool,
    keys_ready: bool,
    linked_wiki_id: Option<String>,
    pending: usize,
}

#[tauri::command]
pub fn sync_set_auth(auth: Option<SyncAuthArgs>, state: State<'_, AppHost>) -> CommandResult<()> {
    let auth = auth.map(|a| Auth::new(&a.project_url, &a.api_key, &a.access_token));
    lock(&state.sync)?.set_auth(auth);
    Ok(())
}

/// Explicit sign-out: also removes the user's secret key from this device.
#[tauri::command]
pub fn sync_sign_out(state: State<'_, AppHost>) -> CommandResult<()> {
    Ok(lock(&state.sync)?
        .sign_out(&state.secrets)
        .map_err(SyncCommandError::from)?)
}

#[tauri::command]
pub fn sync_status(
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> CommandResult<SyncStatus> {
    status(&state, &window_label_from_invoke(window_label)).map_err(String::from)
}

fn status(state: &AppHost, label: &str) -> SyncResult<SyncStatus> {
    let (linked_wiki_id, pending) = {
        let mut core = lock(&state.core)?;
        let conn = core.connection()?;
        let root = core
            .wiki_store_for_invocation_mut(label)?
            .wiki_root()
            .display()
            .to_string();
        (
            local::linked_wiki(&conn, &root)?,
            store::outbox_len(&conn, &root)?,
        )
    };
    let mut session = lock(&state.sync)?;
    let signed_in = session.remote().is_ok();
    let keys_ready = signed_in && session.user_keys(&state.secrets).is_ok();
    Ok(SyncStatus {
        signed_in,
        keys_ready,
        linked_wiki_id: linked_wiki_id.map(|id| id.to_string()),
        pending,
    })
}

#[tauri::command]
pub fn sync_setup_keys(passphrase: String, state: State<'_, AppHost>) -> CommandResult<()> {
    let mut session = lock(&state.sync)?;
    Ok(session
        .setup_keys(&state.secrets, &passphrase)
        .map_err(SyncCommandError::from)?)
}

#[tauri::command]
pub fn sync_restore_keys(passphrase: String, state: State<'_, AppHost>) -> CommandResult<()> {
    let mut session = lock(&state.sync)?;
    Ok(session
        .restore_keys(&state.secrets, &passphrase)
        .map_err(SyncCommandError::from)?)
}

#[tauri::command]
pub fn sync_enable(
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> CommandResult<String> {
    let label = window_label_from_invoke(window_label);
    let wiki_id = lock(&state.sync)?
        .create_remote_wiki(&state.secrets)
        .map_err(SyncCommandError::from)?;
    lock(&state.core)?.link_wiki_for_window(&label, wiki_id)?;
    Ok(wiki_id.to_string())
}

#[tauri::command]
pub fn sync_join(
    remote_wiki_id: String,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> CommandResult<()> {
    let label = window_label_from_invoke(window_label);
    let wiki_id: Uuid = remote_wiki_id
        .parse()
        .map_err(|e| format!("local: invalid wiki id: {e}"))?;
    // Fails before linking if the user cannot decrypt the wiki.
    lock(&state.sync)?
        .wiki_crypto(&state.secrets, wiki_id)
        .map_err(SyncCommandError::from)?;
    lock(&state.core)?.join_wiki_for_window(&label, wiki_id)?;
    Ok(())
}

#[tauri::command]
pub fn sync_now(
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> CommandResult<SyncReport> {
    sync_round(&state, &window_label_from_invoke(window_label)).map_err(String::from)
}

fn sync_round(state: &AppHost, label: &str) -> SyncResult<SyncReport> {
    let wiki_id = {
        let mut core = lock(&state.core)?;
        let conn = core.connection()?;
        let root = core
            .wiki_store_for_invocation_mut(label)?
            .wiki_root()
            .display()
            .to_string();
        local::linked_wiki(&conn, &root)?.ok_or_else(not_linked)?
    };
    match round_with_cached_key(state, label, wiki_id) {
        // A member was removed and the key rotated: fetch it again, once.
        Err(SyncError::StaleKey) => {
            lock(&state.sync)?.forget_wiki_key(wiki_id);
            Ok(round_with_cached_key(state, label, wiki_id)?)
        }
        result => Ok(result?),
    }
}

fn round_with_cached_key(state: &AppHost, label: &str, wiki_id: Uuid) -> Result<SyncReport, SyncError> {
    let (remote, crypto) = {
        let mut session = lock(&state.sync).map_err(|e| SyncError::Local(e.message))?;
        (session.remote()?, session.wiki_crypto(&state.secrets, wiki_id)?)
    };
    let mut local_side = HostLocal { host: state, label, wiki_id };
    run_round(&mut local_side, &remote, &crypto, SYNC_BATCH_SIZE)
}

fn lock<T>(mutex: &std::sync::Mutex<T>) -> SyncResult<std::sync::MutexGuard<'_, T>> {
    mutex
        .lock()
        .map_err(|e| SyncError::Local(e.to_string()).into())
}

/// Takes the core lock for each local step only.
struct HostLocal<'a> {
    host: &'a AppHost,
    label: &'a str,
    wiki_id: Uuid,
}

impl HostLocal<'_> {
    fn with<T>(
        &self,
        step: impl FnOnce(&mut CoreLocal<'_>) -> Result<T, SyncError>,
    ) -> Result<T, SyncError> {
        let mut core = self
            .host
            .core
            .lock()
            .map_err(|e| SyncError::Local(e.to_string()))?;
        step(&mut CoreLocal {
            core: &mut core,
            webview_label: self.label,
            wiki_id: self.wiki_id,
        })
    }
}

impl LocalSide for HostLocal<'_> {
    fn device_id(&mut self) -> Result<Uuid, SyncError> {
        self.with(|c| c.device_id())
    }
    fn next_push_batch(
        &mut self,
        crypto: &WikiCrypto,
        limit: usize,
    ) -> Result<Option<PushBatch>, SyncError> {
        self.with(|c| c.next_push_batch(crypto, limit))
    }
    fn ack(&mut self, last_outbox_id: i64) -> Result<(), SyncError> {
        self.with(|c| c.ack(last_outbox_id))
    }
    fn cursor(&mut self) -> Result<i64, SyncError> {
        self.with(|c| c.cursor())
    }
    fn apply(&mut self, changes: &[(i64, Change)]) -> Result<(), SyncError> {
        self.with(|c| c.apply(changes))
    }
    fn skip(&mut self, sync_id: i64, reason: &str) -> Result<(), SyncError> {
        self.with(|c| c.skip(sync_id, reason))
    }
}
