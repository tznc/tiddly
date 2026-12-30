//! Sync errors as the shell sees them: `"<code>: <message>"` strings, for the
//! desktop's Tauri commands (sync_commands.rs) and the web core (web.rs).

use super::engine::SyncError;

/// Reaches the frontend as `"<code>: <message>"`; see `syncErrorCode` in
/// `src/lib/api.ts`.
#[derive(Debug)]
pub struct SyncCommandError {
    pub(crate) code: &'static str,
    pub(crate) message: String,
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
            SyncError::ResponseTooLarge => (
                "network",
                "The server's answer is too large.".into(),
            ),
            SyncError::AssetMissing(object) => {
                ("network", format!("The server has no asset {object}."))
            }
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
