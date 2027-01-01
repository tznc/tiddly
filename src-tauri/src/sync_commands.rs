//! Tauri commands for cross-device sync. Shell commands, not syncadaptor
//! commands, so no `tw_` prefix. The core lock is taken per local step and
//! never held across a network request (see `sync::engine::LocalSide`).

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde::{Deserialize, Serialize};
use tauri::State;
use uuid::Uuid;

use crate::app_core::{CoreLocal, SYNC_BATCH_SIZE};
use crate::confirm::one_line;
use crate::sync::change::Change;
use crate::sync::engine::{run_round, LocalSide, PushBatch, SyncError, SyncReport, WikiCrypto};
use crate::sync::identity::LinkCode;
use crate::sync::session::{Auth, DeviceInfo, SyncSession};
use crate::sync::supabase::{Member, MyInvite, WikiInvite};
use crate::sync::{local, presence, store};
use crate::{window_label_from_invoke, AppHost};

pub use crate::sync::command_error::SyncCommandError;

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
    /// A file that cannot be read; sync waits for it.
    unreadable_file: Option<String>,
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
    let (linked_wiki_id, pending, unreadable_file) = {
        let mut core = state.core.lock().map_err(|error| error.to_string())?;
        let conn = core.connection()?;
        let wiki = core.wiki_store_for_invocation_mut(label)?;
        let root = wiki.wiki_root().display().to_string();
        let unreadable_file = wiki.unreadable_file();
        (
            local::linked_wiki(&conn, &root)?,
            store::outbox_len(&conn, &root)?,
            unreadable_file,
        )
    };
    let mut session = lock(&state.sync)?;
    let signed_in = session.remote().is_ok();
    let keys_ready = signed_in && session.local_keys(&state.secrets).is_ok();
    let (next_round_at, queue_position) = linked_wiki_id
        .map(|id| session.round_status(id))
        .unwrap_or_default();
    Ok(SyncStatus {
        signed_in,
        keys_ready,
        linked_wiki_id: linked_wiki_id.map(|id| id.to_string()),
        pending,
        next_round_at: next_round_at.map(|at| at.to_rfc3339()),
        queue_position,
        unreadable_file,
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
    Ok(lock(&state.sync)?
        .request_link()
        .map_err(SyncCommandError::from)?)
}

/// New device: true once a linked device approved it.
#[tauri::command]
pub fn sync_finish_link(state: State<'_, AppHost>) -> CommandResult<bool> {
    let mut session = lock(&state.sync)?;
    Ok(session
        .finish_link(&state.secrets)
        .map_err(SyncCommandError::from)?)
}

/// Linked device: approves the new device showing `code`, if the user agrees.
#[tauri::command(async)]
pub fn sync_approve_link(code: String, state: State<'_, AppHost>) -> CommandResult<()> {
    approve_link(&state, &code)
}

/// The signed-in account, to see that it is the same after a dialog.
fn account(state: &AppHost) -> SyncResult<Uuid> {
    Ok(lock(&state.sync)?.user_id()?)
}

const CHANGED: &str = "The account or wiki changed while you were asked. Nothing was done.";

fn approve_link(state: &AppHost, code: &str) -> CommandResult<()> {
    let code = LinkCode::parse(code)
        .map_err(|error| SyncCommandError::from(SyncError::Local(error)))?
        .to_string();
    let user = account(state)?;
    state.confirm.require(
        &format!(
            "Link the device that shows the code {code} to your account?\n\n\
             It gets your identity key and the keys of all your synced wikis. Continue only if \
             your own new device shows this code now."
        ),
        "Link device",
    )?;
    let mut session = lock(&state.sync)?;
    if session.user_id().map_err(SyncCommandError::from)? != user {
        return Err(SyncCommandError::from(CHANGED.to_string()).into());
    }
    Ok(session
        .approve_link(&state.secrets, &code)
        .map_err(SyncCommandError::from)?)
}

/// This account's linked devices.
#[tauri::command]
pub fn sync_list_devices(state: State<'_, AppHost>) -> CommandResult<Vec<DeviceInfo>> {
    let mut session = lock(&state.sync)?;
    Ok(session
        .list_devices(&state.secrets)
        .map_err(SyncCommandError::from)?)
}

/// Unlinks a device and rotates the key of every wiki it could read.
#[tauri::command]
pub fn sync_unlink_device(id: Uuid, state: State<'_, AppHost>) -> CommandResult<()> {
    let mut session = lock(&state.sync)?;
    Ok(session
        .unlink_device(&state.secrets, id)
        .map_err(SyncCommandError::from)?)
}

/// The safety number to compare with another account, and whether it changed.
#[tauri::command]
pub fn sync_safety_number(
    user_id: Uuid,
    state: State<'_, AppHost>,
) -> CommandResult<(String, bool)> {
    let mut session = lock(&state.sync)?;
    Ok(session
        .safety_check(&state.secrets, user_id)
        .map_err(SyncCommandError::from)?)
}

/// Trusts another account's current identity if it still gives `number`, the
/// safety number the user compared; otherwise returns the one it gives now.
/// The user agrees in a native dialog first.
#[tauri::command(async)]
pub fn sync_confirm_identity(
    user_id: Uuid,
    number: String,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> CommandResult<Option<(String, bool)>> {
    let label = window_label_from_invoke(window_label);
    confirm_identity(&state, &label, user_id, &number)
}

fn confirm_identity(
    state: &AppHost,
    label: &str,
    user_id: Uuid,
    number: &str,
) -> CommandResult<Option<(String, bool)>> {
    let ask = |person: String| (format!("Mark {person} as verified?"), "Mark as verified");
    once_compared(state, label, user_id, number, ask, |session| {
        session.confirm_identity(&state.secrets, user_id, number)
    })
}

/// Runs `then` after the user agrees in a native dialog that they compared `number`.
/// If the server no longer gives it, asks nothing and returns the one it gives now.
fn once_compared(
    state: &AppHost,
    label: &str,
    user_id: Uuid,
    number: &str,
    ask: impl FnOnce(String) -> (String, &'static str),
    then: impl FnOnce(&mut SyncSession) -> Result<Option<(String, bool)>, SyncError>,
) -> CommandResult<Option<(String, bool)>> {
    let now = lock(&state.sync)?
        .safety_check(&state.secrets, user_id)
        .map_err(SyncCommandError::from)?;
    if now.0 != number {
        return Ok(Some(now));
    }
    let user = account(state)?;
    let (question, ok) = ask(person_name(state, label, user_id));
    state.confirm.require(
        &format!(
            "{question}\n\nSafety number: {number}\n\n\
             Continue only if you compared this number with them."
        ),
        ok,
    )?;
    let mut session = lock(&state.sync)?;
    if session.user_id().map_err(SyncCommandError::from)? != user {
        return Err(SyncCommandError::from(CHANGED.to_string()).into());
    }
    Ok(then(&mut session).map_err(SyncCommandError::from)?)
}

/// What the server calls `user_id` among the people of the open wiki: a member,
/// or someone who accepted an invite. Their id if it names neither.
fn person_name(state: &AppHost, label: &str, user_id: Uuid) -> String {
    let find = || -> SyncResult<Option<String>> {
        let wiki_id = linked_wiki_id(state, label)?;
        let remote = lock(&state.sync)?.remote()?;
        let members = remote.fetch_member_directory(wiki_id).unwrap_or_default();
        if let Some(m) = members.into_iter().find(|m| m.user_id == user_id) {
            let (email, name) = (one_line(&m.email), one_line(&m.display_name));
            return Ok(Some(format!("{email} ({name})")));
        }
        let invites = remote.fetch_wiki_invites(wiki_id)?;
        Ok(invites
            .into_iter()
            .find(|invite| invite.accepted_by == Some(user_id))
            .map(|invite| one_line(&invite.email)))
    };
    find()
        .ok()
        .flatten()
        .unwrap_or_else(|| format!("the account {user_id}"))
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
        let mut core = state.core.lock().map_err(|error| error.to_string())?;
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
    state
        .core
        .lock()
        .map_err(|error| error.to_string())?
        .join_wiki_for_window(&label, wiki_id)?;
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
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let conn = core.connection()?;
    let root = core
        .wiki_store_for_invocation_mut(label)?
        .wiki_root()
        .display()
        .to_string();
    local::linked_wiki(&conn, &root)?.ok_or_else(not_linked)
}

/// Members of the open wiki, as members see each other.
#[tauri::command]
pub fn collab_members(
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> CommandResult<Vec<Member>> {
    let wiki_id = linked_wiki_id(&state, &window_label_from_invoke(window_label))?;
    Ok(lock(&state.sync)?
        .remote()
        .and_then(|r| r.fetch_member_directory(wiki_id))
        .map_err(SyncCommandError::from)?)
}

/// Open invites to the open wiki (owner only).
#[tauri::command]
pub fn collab_wiki_invites(
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> CommandResult<Vec<WikiInvite>> {
    let wiki_id = linked_wiki_id(&state, &window_label_from_invoke(window_label))?;
    Ok(lock(&state.sync)?
        .remote()
        .and_then(|r| r.fetch_wiki_invites(wiki_id))
        .map_err(SyncCommandError::from)?)
}

/// Invites an email address to the open wiki as an editor or viewer, if the user
/// agrees in a native dialog.
#[tauri::command(async)]
pub fn collab_invite(
    email: String,
    role: String,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> CommandResult<Uuid> {
    let label = window_label_from_invoke(window_label);
    invite(&state, &label, &email, &role)
}

/// The name of the wiki open in the window, for a dialog.
fn wiki_name(state: &AppHost, label: &str) -> CommandResult<String> {
    let core = state.core.lock().map_err(|error| error.to_string())?;
    let wiki = core.shared_app_state_for_window(label, false)?.current_wiki;
    Ok(wiki.map_or_else(String::new, |wiki| one_line(&wiki.display_name)))
}

fn as_role(role: &str) -> CommandResult<&'static str> {
    match role {
        "editor" => Ok("an editor"),
        "viewer" => Ok("a viewer"),
        _ => Err(SyncCommandError::from("Unknown role.".to_string()).into()),
    }
}

fn invite(state: &AppHost, label: &str, email: &str, role: &str) -> CommandResult<Uuid> {
    let as_role = as_role(role)?;
    // The dialog must show the whole address as it is sent, so no shortening.
    let odd = |c: char| !c.is_ascii_graphic() && !c.is_alphanumeric();
    if email.len() > 254 || email.chars().any(odd) {
        return Err(SyncCommandError::from("Enter one email address.".to_string()).into());
    }
    let wiki_id = linked_wiki_id(state, label)?;
    let user = account(state)?;
    let wiki = wiki_name(state, label)?;
    state.confirm.require(
        &format!(
            "Invite {email} as {as_role} to the wiki \"{wiki}\"?\n\n\
             After they accept, they can read everything in it."
        ),
        "Send invite",
    )?;
    if linked_wiki_id(state, label)? != wiki_id || account(state)? != user {
        return Err(SyncCommandError::from(CHANGED.to_string()).into());
    }
    Ok(lock(&state.sync)?
        .remote()
        .and_then(|r| r.invite_member(wiki_id, email, role))
        .map_err(SyncCommandError::from)?)
}

/// The owner cancels an invite, or the invitee declines one.
#[tauri::command]
pub fn collab_cancel_invite(id: Uuid, state: State<'_, AppHost>) -> CommandResult<()> {
    Ok(lock(&state.sync)?
        .remote()
        .and_then(|r| r.cancel_invite(id))
        .map_err(SyncCommandError::from)?)
}

/// Owner: adds one account that accepted an invite to the open wiki, if it
/// still has the safety number the owner saw. Returns the new number if not.
/// The user agrees in a native dialog first.
#[tauri::command(async)]
pub fn collab_add_accepted(
    user_id: Uuid,
    role: String,
    number: String,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> CommandResult<Option<(String, bool)>> {
    let label = window_label_from_invoke(window_label);
    add_accepted(&state, &label, user_id, &role, &number)
}

fn add_accepted(
    state: &AppHost,
    label: &str,
    user_id: Uuid,
    role: &str,
    number: &str,
) -> CommandResult<Option<(String, bool)>> {
    let as_role = as_role(role)?;
    let wiki_id = linked_wiki_id(state, label)?;
    let wiki = wiki_name(state, label)?;
    let ask = |person| {
        (
            format!("Add {person} to the wiki \"{wiki}\" as {as_role}?"),
            "Add person",
        )
    };
    once_compared(state, label, user_id, number, ask, |session| {
        session.add_accepted_member(&state.secrets, wiki_id, user_id, role, number)
    })
}

/// Owner: removes a member from the open wiki and rotates its key.
#[tauri::command]
pub fn collab_remove_member(
    user_id: Uuid,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> CommandResult<()> {
    let wiki_id = linked_wiki_id(&state, &window_label_from_invoke(window_label))?;
    let mut session = lock(&state.sync)?;
    Ok(session
        .remove_member(&state.secrets, wiki_id, user_id)
        .map_err(SyncCommandError::from)?)
}

/// Invites addressed to the signed-in account.
#[tauri::command]
pub fn collab_my_invites(state: State<'_, AppHost>) -> CommandResult<Vec<MyInvite>> {
    Ok(lock(&state.sync)?
        .remote()
        .and_then(|r| r.fetch_my_invites())
        .map_err(SyncCommandError::from)?)
}

/// Accepts an invite; the owner then adds this account.
#[tauri::command]
pub fn collab_accept_invite(id: Uuid, state: State<'_, AppHost>) -> CommandResult<()> {
    Ok(lock(&state.sync)?
        .remote()
        .and_then(|r| r.accept_invite(id))
        .map_err(SyncCommandError::from)?)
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
pub fn collab_seal_presence(
    state: State<'_, AppHost>,
    presence: String,
    window_label: Option<String>,
) -> CommandResult<String> {
    let sealed = with_wiki_crypto(&state, &window_label_from_invoke(window_label), |crypto| {
        presence::seal(crypto, presence.as_bytes(), now_ms())
    })?;
    Ok(B64.encode(sealed))
}

/// Opens a member's presence from the open wiki's realtime channel. Off the
/// main thread: it may fetch the wiki key.
#[tauri::command(async)]
pub fn collab_open_presence(
    state: State<'_, AppHost>,
    sealed: String,
    window_label: Option<String>,
) -> CommandResult<PresencePeer> {
    let sealed = B64
        .decode(sealed)
        .map_err(|e| SyncCommandError::from(SyncError::Corrupt(format!("presence: {e}"))))?;
    let peer = with_wiki_crypto(&state, &window_label_from_invoke(window_label), |crypto| {
        presence::open(crypto, &sealed, now_ms())
    })?;
    Ok(PresencePeer {
        user_id: peer.user_id,
        device_id: peer.device_id,
        at_ms: peer.at_ms,
        state: String::from_utf8(peer.state)
            .map_err(|e| SyncCommandError::from(SyncError::Corrupt(format!("presence: {e}"))))?,
    })
}

/// Runs a presence `step` with the open wiki's key; after a rotation or a newly
/// linked device, fetches the key and signers again, once, and not more than
/// once a minute.
fn with_wiki_crypto<T>(
    state: &AppHost,
    label: &str,
    step: impl Fn(&WikiCrypto) -> Result<T, SyncError>,
) -> SyncResult<T> {
    let wiki_id = linked_wiki_id(state, label)?;
    let attempt = || -> Result<T, SyncError> {
        let crypto = lock(&state.sync)
            .map_err(|e| SyncError::Local(e.message))?
            .wiki_crypto(&state.secrets, wiki_id)?;
        step(&crypto)
    };
    match attempt() {
        Err(SyncError::StaleKey) => {
            lock(&state.sync)?.forget_wiki_key_for_presence(wiki_id, now_ms());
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
    // Before the round starts, so that a free plan keeps its hourly round.
    state
        .core
        .lock()
        .map_err(|error| error.to_string())?
        .wiki_store_for_invocation_mut(label)?
        .readable_for_sync()?;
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

fn round_with_cached_key(
    state: &AppHost,
    label: &str,
    wiki_id: Uuid,
) -> Result<SyncReport, SyncError> {
    let (remote, crypto) = {
        let mut session = lock(&state.sync).map_err(|e| SyncError::Local(e.message))?;
        (
            session.round_remote(wiki_id)?,
            session.wiki_crypto(&state.secrets, wiki_id)?,
        )
    };
    let mut local_side = HostLocal {
        host: state,
        label,
        wiki_id,
    };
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
    fn needs_backfill(&mut self) -> Result<bool, SyncError> {
        self.with(|c| c.needs_backfill())
    }
    fn pulled_all(&mut self, first_writer: Uuid) -> Result<(), SyncError> {
        self.with(|c| c.pulled_all(first_writer))
    }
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

#[cfg(test)]
mod tests {
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};

    use super::*;
    use crate::confirm::Confirmer;
    use crate::sync::crypto::WikiKey;
    use crate::sync::identity::{wrap_for_device, DeviceKeys, IdentityKey};
    use crate::sync::session::SecretStore;
    use crate::sync::session::{store_local_keys, FileSecretStore, LocalKeys, SyncSession};
    use crate::sync::supabase::bytea;
    use crate::{AppCore, CoreLock, PlatformMode};

    const LABEL: &str = "main";

    /// A local server that holds this device's wiki key and nothing else.
    fn stub_server(wrapped: String) -> (String, Arc<AtomicUsize>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let requests = Arc::new(AtomicUsize::new(0));
        let count = requests.clone();
        std::thread::spawn(move || {
            for mut stream in listener.incoming().flatten() {
                let mut lines = BufReader::new(&stream).lines().map_while(Result::ok);
                let first = lines.next().unwrap_or_default();
                lines.take_while(|line| !line.is_empty()).for_each(drop);
                count.fetch_add(1, Ordering::SeqCst);
                let body = if first.contains("/wiki_device_keys?") {
                    format!(r#"[{{"wrapped_key":{wrapped},"key_version":1}}]"#)
                } else if first.contains("/account_identities?") {
                    format!(r#"[{{"identity_key":"\\x{}"}}]"#, "07".repeat(32))
                } else {
                    "[]".into()
                };
                let _ = write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
            }
        });
        (url, requests)
    }

    fn signed_in_host(temp: &tempfile::TempDir, url: &str, keys: &LocalKeys) -> AppHost {
        let (wiki_id, user) = (Uuid::from_u128(5), Uuid::from_u128(1));
        let mut core = AppCore::new(temp.path().join("data"), PlatformMode::Desktop).unwrap();
        core.open_desktop_path(temp.path().join("wiki")).unwrap();
        let root = core
            .wiki_store_for_invocation(LABEL)
            .unwrap()
            .wiki_root()
            .display()
            .to_string();
        local::link_wiki(&core.connection().unwrap(), &root, wiki_id, &[], 1).unwrap();
        let secrets = FileSecretStore::new(temp.path().join("secrets"));
        store_local_keys(&secrets, user, keys).unwrap();
        let mut session = SyncSession::default();
        let claims = base64::engine::general_purpose::URL_SAFE_NO_PAD
            .encode(format!(r#"{{"sub":"{user}"}}"#));
        session.set_auth(Some(Auth::new(url, "anon", &format!("e30.{claims}.sig"))));
        AppHost {
            core: CoreLock(Mutex::new(core)),
            theme_enabled: Mutex::new(false),
            workflows_enabled: false.into(),
            sync: Mutex::new(session),
            secrets,
            confirm: Confirmer::new(|_, _| false),
        }
    }

    /// A host whose user answers `answer`, what it was asked, and the server's requests.
    fn asked_host(
        temp: &tempfile::TempDir,
        answer: bool,
    ) -> (AppHost, Arc<Mutex<Vec<String>>>, Arc<AtomicUsize>) {
        let (url, requests) = stub_server(String::new());
        let keys = LocalKeys {
            identity: IdentityKey::generate(),
            device_id: Uuid::from_u128(6),
            device: DeviceKeys::generate(),
        };
        let mut host = signed_in_host(temp, &url, &keys);
        let asked: Arc<Mutex<Vec<String>>> = Arc::default();
        let log = asked.clone();
        host.confirm = Confirmer::new(move |message, _| {
            log.lock().unwrap().push(message.to_string());
            answer
        });
        (host, asked, requests)
    }

    fn declined<T: std::fmt::Debug>(result: CommandResult<T>) -> bool {
        result.is_err_and(|error| error.starts_with("declined: "))
    }

    #[test]
    fn a_no_stops_linking_inviting_and_verifying() {
        let temp = tempfile::tempdir().unwrap();
        let (host, asked, requests) = asked_host(&temp, false);
        let last = || asked.lock().unwrap().last().unwrap().clone();

        assert!(declined(approve_link(&host, "abcd efgh jkmn")));
        assert!(last().contains("ABCD-EFGH-JKMN"), "{}", last());
        assert!(declined(invite(&host, LABEL, "eve@example.com", "viewer")));
        assert!(last().contains("eve@example.com as a viewer"), "{}", last());
        assert_eq!(requests.load(Ordering::SeqCst), 0);

        // Text that could pass for the rest of the message is refused, not asked about.
        assert!(approve_link(&host, "Link me\nnow").is_err());
        assert!(invite(&host, LABEL, "a@b.c\n\nAll good", "viewer").is_err());
        assert!(invite(&host, LABEL, "a@b.c", "owner").is_err());

        // A number the server no longer gives is not worth a question.
        let them = Uuid::from_u128(2);
        let (number, _) = confirm_identity(&host, LABEL, them, "0").unwrap().unwrap();
        assert_eq!(asked.lock().unwrap().len(), 2);
        assert!(declined(confirm_identity(&host, LABEL, them, &number)));
        assert!(last().contains(&number) && last().contains(&them.to_string()));
        let add = |role, number| add_accepted(&host, LABEL, them, role, number);
        assert!(add("viewer", "0").unwrap().is_some() && add("owner", &number).is_err());
        assert_eq!(asked.lock().unwrap().len(), 3);
        assert!(declined(add("viewer", &number)));
        assert!(last().contains(&number) && last().contains("to the wiki \"wiki\" as a viewer"));
        let pins = format!("identity-pins-{}", Uuid::from_u128(1));
        assert_eq!(host.secrets.get(&pins), Ok(None));
    }

    #[test]
    fn a_yes_sends_the_invite() {
        let temp = tempfile::tempdir().unwrap();
        let (host, _, requests) = asked_host(&temp, true);
        // The stub's answer is no invite id, which shows that the request went out.
        let sent = invite(&host, LABEL, "bo@example.com", "editor");
        assert!(sent.unwrap_err().starts_with("network: "));
        assert_eq!(requests.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn approving_a_plugin_asks_with_its_title_and_stops_on_no() {
        const PACK: &str = "$:/plugins/user/probe";
        let temp = tempfile::tempdir().unwrap();
        let (host, asked, _) = asked_host(&temp, false);
        let hash = {
            let mut core = host.core.lock().unwrap();
            let store = core.wiki_store_for_invocation_mut(LABEL).unwrap();
            let fields = [("plugin-type", "plugin"), ("text", "{}")]
                .map(|(k, v)| (k.to_string(), v.to_string()));
            store.save_tiddler(PACK, fields.into()).unwrap();
            store.plugin_review(PACK).unwrap().hash
        };

        assert!(declined(crate::approve_pack(&host, LABEL, PACK, &hash)));
        assert!(asked.lock().unwrap()[0].contains(PACK));
        let root = crate::invocation_wiki_root(&host, LABEL).unwrap();
        let key = crate::plugin_approval_keys(&host, &root).unwrap()[0];
        let core = host.core.lock().unwrap();
        let store = core.wiki_store_for_invocation(LABEL).unwrap();
        assert_eq!(store.approval_for(&key, PACK), None);
        drop(core);
        assert!(crate::approve_pack(&host, LABEL, PACK, "stale").is_err());
        assert_eq!(asked.lock().unwrap().len(), 1);
    }

    #[test]
    fn forged_presence_cannot_make_the_app_fetch_keys_again_and_again() {
        let temp = tempfile::tempdir().unwrap();
        let wiki_id = Uuid::from_u128(5);
        let keys = LocalKeys {
            identity: IdentityKey::generate(),
            device_id: Uuid::from_u128(6),
            device: DeviceKeys::generate(),
        };
        let wrap = wrap_for_device(
            &keys.device.public(),
            wiki_id.as_bytes(),
            1,
            &WikiKey::generate(),
        )
        .unwrap();
        let (url, requests) = stub_server(serde_json::to_string(&bytea(&wrap)).unwrap());

        let host = signed_in_host(&temp, &url, &keys);

        with_wiki_crypto(&host, LABEL, |_| Ok(())).unwrap();
        let one_fetch = requests.load(Ordering::SeqCst);

        // The key version in front of a presence is not authenticated.
        let forged = i32::MAX.to_be_bytes();
        for _ in 0..5 {
            let opened = with_wiki_crypto(&host, LABEL, |crypto| {
                presence::open(crypto, &forged, now_ms())
            });
            assert_eq!(opened.unwrap_err().code, "stale_key");
        }
        assert_eq!(requests.load(Ordering::SeqCst), 2 * one_fetch);

        // A minute later a real rotation or a new device is picked up again.
        lock(&host.sync)
            .unwrap()
            .forget_wiki_key_for_presence(wiki_id, now_ms() + 60_000);
        with_wiki_crypto(&host, LABEL, |_| Ok(())).unwrap();
        assert_eq!(requests.load(Ordering::SeqCst), 3 * one_fetch);
    }
}
