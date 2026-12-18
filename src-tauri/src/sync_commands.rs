//! Tauri commands for cross-device sync. Shell commands, not syncadaptor
//! commands, so no `tw_` prefix. The core lock is taken per local step and
//! never held across a network request (see `sync::engine::LocalSide`).

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde::{Deserialize, Serialize};
use tauri::State;
use uuid::Uuid;

use crate::app_core::{CoreLocal, SYNC_BATCH_SIZE};
use crate::sync::change::Change;
use crate::sync::engine::{run_round, LocalSide, PushBatch, SyncError, SyncReport, WikiCrypto};
use crate::sync::session::{Auth, DeviceInfo};
use crate::sync::supabase::{Member, MyInvite, WikiInvite};
use crate::sync::{local, presence, store};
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
            SyncError::WikiLimit => (
                "wiki_limit",
                "The free plan syncs up to 2 wikis. Upgrade to sync more.".into(),
            ),
            SyncError::RateLimited(next_at) => (
                "rate_limited",
                match next_at {
                    Some(at) => format!("Free sync runs once an hour. Next sync after {}.", at.to_rfc3339()),
                    None => "Free sync runs once an hour. Sync again later.".into(),
                },
            ),
            SyncError::QuotaExceeded => (
                "quota_exceeded",
                "Free sync storage (10 MB) is full. Upgrade or delete data to keep syncing.".into(),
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
            SyncError::Conflict => ("conflict", "That name is already taken.".into()),
            SyncError::Corrupt(m) => ("corrupt", m),
            SyncError::UpdateRequired(_) => (
                "update_required",
                "This wiki has changes from a newer version of Tiddly. Update the app to keep syncing.".into(),
            ),
            SyncError::IdentityChanged(user) => (
                "identity_changed",
                format!("The safety number with {user} changed. Compare it before sharing or removing devices."),
            ),
            SyncError::KeyLogMismatch(m) => (
                "key_log_mismatch",
                format!("Sync stopped: the server's key log does not match your keys ({m}). Contact support."),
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
    /// Free plan: when the next hourly round may start (RFC 3339).
    next_round_at: Option<String>,
    /// Free plan: this wiki's place among the wikis waiting for a round.
    queue_position: Option<usize>,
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
    let keys_ready = signed_in && session.local_keys(&state.secrets).is_ok();
    let (next_round_at, queue_position) = linked_wiki_id.map(|id| session.round_status(id)).unwrap_or_default();
    Ok(SyncStatus {
        signed_in,
        keys_ready,
        linked_wiki_id: linked_wiki_id.map(|id| id.to_string()),
        pending,
        next_round_at: next_round_at.map(|at| at.to_rfc3339()),
        queue_position,
    })
}

#[tauri::command]
/// Returns the recovery key, to show the user once.
pub fn sync_setup_keys(state: State<'_, AppHost>) -> CommandResult<String> {
    let mut session = lock(&state.sync)?;
    Ok(session
        .setup_keys(&state.secrets)
        .map_err(SyncCommandError::from)?)
}

#[tauri::command]
pub fn sync_restore_keys(recovery_key: String, state: State<'_, AppHost>) -> CommandResult<()> {
    let mut session = lock(&state.sync)?;
    Ok(session
        .restore_keys(&state.secrets, &recovery_key)
        .map_err(SyncCommandError::from)?)
}

/// New device: asks to be linked; returns the code to show.
#[tauri::command]
pub fn sync_request_link(state: State<'_, AppHost>) -> CommandResult<String> {
    Ok(lock(&state.sync)?.request_link().map_err(SyncCommandError::from)?)
}

/// New device: true once a linked device approved it.
#[tauri::command]
pub fn sync_finish_link(state: State<'_, AppHost>) -> CommandResult<bool> {
    let mut session = lock(&state.sync)?;
    Ok(session.finish_link(&state.secrets).map_err(SyncCommandError::from)?)
}

/// Linked device: approves the new device showing `code`.
#[tauri::command]
pub fn sync_approve_link(code: String, state: State<'_, AppHost>) -> CommandResult<()> {
    let mut session = lock(&state.sync)?;
    Ok(session.approve_link(&state.secrets, &code).map_err(SyncCommandError::from)?)
}

/// This account's linked devices.
#[tauri::command]
pub fn sync_list_devices(state: State<'_, AppHost>) -> CommandResult<Vec<DeviceInfo>> {
    let mut session = lock(&state.sync)?;
    Ok(session.list_devices(&state.secrets).map_err(SyncCommandError::from)?)
}

/// Unlinks a device and rotates the key of every wiki it could read.
#[tauri::command]
pub fn sync_unlink_device(id: Uuid, state: State<'_, AppHost>) -> CommandResult<()> {
    let mut session = lock(&state.sync)?;
    Ok(session.unlink_device(&state.secrets, id).map_err(SyncCommandError::from)?)
}

/// The safety number to compare with another account.
#[tauri::command]
pub fn sync_safety_number(user_id: Uuid, state: State<'_, AppHost>) -> CommandResult<String> {
    let mut session = lock(&state.sync)?;
    Ok(session.safety_number(&state.secrets, user_id).map_err(SyncCommandError::from)?)
}

/// Trusts another account's current identity after comparing safety numbers.
#[tauri::command]
pub fn sync_confirm_identity(user_id: Uuid, state: State<'_, AppHost>) -> CommandResult<()> {
    let mut session = lock(&state.sync)?;
    Ok(session.confirm_identity(&state.secrets, user_id).map_err(SyncCommandError::from)?)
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
    let name = {
        let mut core = lock(&state.core)?;
        core.link_wiki_for_window(&label, wiki_id)?;
        core.shared_app_state_for_window(&label, false)?
            .current_wiki
            .map(|wiki| wiki.display_name)
    };
    // The dashboard falls back to the default slug when this fails, so a
    // failure does not undo enabling sync.
    if let Some(name) = name {
        if let Err(error) = lock(&state.sync)?.set_wiki_name(&state.secrets, wiki_id, &name) {
            log::warn!("sync_enable: could not set the wiki name: {error:?}");
        }
    }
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

/// The remote wiki the window's open wiki syncs with.
fn linked_wiki_id(state: &AppHost, label: &str) -> SyncResult<Uuid> {
    let mut core = lock(&state.core)?;
    let conn = core.connection()?;
    let root = core.wiki_store_for_invocation_mut(label)?.wiki_root().display().to_string();
    Ok(local::linked_wiki(&conn, &root)?.ok_or_else(not_linked)?)
}

/// Members of the open wiki, as members see each other.
#[tauri::command]
pub fn collab_members(state: State<'_, AppHost>, window_label: Option<String>) -> CommandResult<Vec<Member>> {
    let wiki_id = linked_wiki_id(&state, &window_label_from_invoke(window_label))?;
    Ok(lock(&state.sync)?.remote().and_then(|r| r.fetch_member_directory(wiki_id)).map_err(SyncCommandError::from)?)
}

/// Open invites to the open wiki (owner only).
#[tauri::command]
pub fn collab_wiki_invites(state: State<'_, AppHost>, window_label: Option<String>) -> CommandResult<Vec<WikiInvite>> {
    let wiki_id = linked_wiki_id(&state, &window_label_from_invoke(window_label))?;
    Ok(lock(&state.sync)?.remote().and_then(|r| r.fetch_wiki_invites(wiki_id)).map_err(SyncCommandError::from)?)
}

/// Invites an email address to the open wiki as an editor or viewer.
#[tauri::command]
pub fn collab_invite(email: String, role: String, state: State<'_, AppHost>, window_label: Option<String>) -> CommandResult<Uuid> {
    let wiki_id = linked_wiki_id(&state, &window_label_from_invoke(window_label))?;
    Ok(lock(&state.sync)?.remote().and_then(|r| r.invite_member(wiki_id, &email, &role)).map_err(SyncCommandError::from)?)
}

/// The owner cancels an invite, or the invitee declines one.
#[tauri::command]
pub fn collab_cancel_invite(id: Uuid, state: State<'_, AppHost>) -> CommandResult<()> {
    Ok(lock(&state.sync)?.remote().and_then(|r| r.cancel_invite(id)).map_err(SyncCommandError::from)?)
}

/// Owner: adds everyone who accepted an invite to the open wiki, wrapping
/// the key to their devices. Returns how many were added.
#[tauri::command]
pub fn collab_add_accepted(state: State<'_, AppHost>, window_label: Option<String>) -> CommandResult<usize> {
    let wiki_id = linked_wiki_id(&state, &window_label_from_invoke(window_label))?;
    let mut session = lock(&state.sync)?;
    Ok(session.add_accepted_members(&state.secrets, wiki_id).map_err(SyncCommandError::from)?)
}

/// Owner: removes a member from the open wiki and rotates its key.
#[tauri::command]
pub fn collab_remove_member(user_id: Uuid, state: State<'_, AppHost>, window_label: Option<String>) -> CommandResult<()> {
    let wiki_id = linked_wiki_id(&state, &window_label_from_invoke(window_label))?;
    let mut session = lock(&state.sync)?;
    Ok(session.remove_member(&state.secrets, wiki_id, user_id).map_err(SyncCommandError::from)?)
}

/// Invites addressed to the signed-in account.
#[tauri::command]
pub fn collab_my_invites(state: State<'_, AppHost>) -> CommandResult<Vec<MyInvite>> {
    Ok(lock(&state.sync)?.remote().and_then(|r| r.fetch_my_invites()).map_err(SyncCommandError::from)?)
}

/// Accepts an invite; the owner's app then shares the wiki key.
#[tauri::command]
pub fn collab_accept_invite(id: Uuid, state: State<'_, AppHost>) -> CommandResult<()> {
    Ok(lock(&state.sync)?.remote().and_then(|r| r.accept_invite(id)).map_err(SyncCommandError::from)?)
}

/// Another member's presence, opened and checked.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PresencePeer {
    user_id: Uuid,
    device_id: Uuid,
    at_ms: i64,
    /// The JSON the sender sealed.
    state: String,
}

/// Seals this device's presence (JSON) for the open wiki's realtime channel.
#[tauri::command]
pub fn collab_seal_presence(state: State<'_, AppHost>, presence: String, window_label: Option<String>) -> CommandResult<String> {
    let sealed = with_wiki_crypto(&state, &window_label_from_invoke(window_label), |crypto| {
        presence::seal(crypto, presence.as_bytes(), now_ms())
    })?;
    Ok(B64.encode(sealed))
}

/// Opens a member's presence from the open wiki's realtime channel.
#[tauri::command]
pub fn collab_open_presence(state: State<'_, AppHost>, sealed: String, window_label: Option<String>) -> CommandResult<PresencePeer> {
    let sealed = B64.decode(sealed).map_err(|e| SyncCommandError::from(SyncError::Corrupt(format!("presence: {e}"))))?;
    let peer = with_wiki_crypto(&state, &window_label_from_invoke(window_label), |crypto| {
        presence::open(crypto, &sealed, now_ms())
    })?;
    Ok(PresencePeer {
        user_id: peer.user_id,
        device_id: peer.device_id,
        at_ms: peer.at_ms,
        state: String::from_utf8(peer.state).map_err(|e| SyncCommandError::from(SyncError::Corrupt(format!("presence: {e}"))))?,
    })
}

/// Runs `step` with the open wiki's key; after a rotation or a newly linked
/// device, fetches the key and signers again, once.
fn with_wiki_crypto<T>(state: &AppHost, label: &str, step: impl Fn(&WikiCrypto) -> Result<T, SyncError>) -> SyncResult<T> {
    let wiki_id = linked_wiki_id(state, label)?;
    let attempt = || -> Result<T, SyncError> {
        let crypto = lock(&state.sync).map_err(|e| SyncError::Local(e.message))?.wiki_crypto(&state.secrets, wiki_id)?;
        step(&crypto)
    };
    match attempt() {
        Err(SyncError::StaleKey) => {
            lock(&state.sync)?.forget_wiki_key(wiki_id);
            Ok(attempt()?)
        }
        result => Ok(result?),
    }
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

fn sync_round(state: &AppHost, label: &str) -> SyncResult<SyncReport> {
    let wiki_id = linked_wiki_id(state, label)?;
    lock(&state.sync)?.begin_round(wiki_id)?;
    match round_with_cached_key(state, label, wiki_id) {
        // The key was rotated (a device or member removed): fetch it again, once.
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
    let report = run_round(&mut local_side, &remote, &crypto, SYNC_BATCH_SIZE)?;
    lock(&state.sync)
        .map_err(|e| SyncError::Local(e.message))?
        .check_peer_heads(&report.peer_heads)?;
    Ok(report)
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
    fn apply(&mut self, changes: &[(i64, Uuid, Change)]) -> Result<(), SyncError> {
        self.with(|c| c.apply(changes))
    }
    fn skip(&mut self, sync_id: i64, reason: &str) -> Result<(), SyncError> {
        self.with(|c| c.skip(sync_id, reason))
    }
}
