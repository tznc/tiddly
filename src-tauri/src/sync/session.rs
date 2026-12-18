//! Per-app sync state: who is signed in, their keypair, and unwrapped wiki
//! keys. The React shell owns sign-in (supabase-js) and hands the access
//! token over with [`SyncSession::set_auth`] whenever it changes.
//!
//! The user's secret key lives in a [`SecretStore`] on this device; the
//! server only holds a passphrase-encrypted backup of it.

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;

use uuid::Uuid;

use super::crypto::{wrap_wiki_key, RecoveryKey, UserKeypair, WikiKey, KEY_LEN};
use super::engine::{SyncError, WikiCrypto};
use super::supabase::SupabaseRemote;

pub trait SecretStore: Send + Sync {
    fn get(&self, name: &str) -> Result<Option<Vec<u8>>, String>;
    fn set(&self, name: &str, value: &[u8]) -> Result<(), String>;
    /// Removes a secret; removing a missing one is not an error.
    fn delete(&self, name: &str) -> Result<(), String>;
    /// Names of every stored secret.
    fn names(&self) -> Result<Vec<String>, String>;
}

/// One owner-only (0600) file per secret under `dir`.
pub struct FileSecretStore {
    dir: PathBuf,
}

impl FileSecretStore {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir }
    }

    fn path(&self, name: &str) -> Result<PathBuf, String> {
        if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return Err(format!("invalid secret name: {name:?}"));
        }
        Ok(self.dir.join(name))
    }
}

impl SecretStore for FileSecretStore {
    fn get(&self, name: &str) -> Result<Option<Vec<u8>>, String> {
        match fs::read(self.path(name)?) {
            Ok(bytes) => Ok(Some(bytes)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    fn set(&self, name: &str, value: &[u8]) -> Result<(), String> {
        let path = self.path(name)?;
        fs::create_dir_all(&self.dir).map_err(|e| e.to_string())?;
        let mut options = fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let mut file = options.open(&path).map_err(|e| e.to_string())?;
        std::io::Write::write_all(&mut file, value).map_err(|e| e.to_string())
    }

    fn delete(&self, name: &str) -> Result<(), String> {
        match fs::remove_file(self.path(name)?) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }

    fn names(&self) -> Result<Vec<String>, String> {
        let entries = match fs::read_dir(&self.dir) {
            Ok(entries) => entries,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(e.to_string()),
        };
        entries
            .map(|entry| {
                entry
                    .map(|e| e.file_name().to_string_lossy().into_owned())
                    .map_err(|e| e.to_string())
            })
            .collect()
    }
}

const SECRET_PREFIX: &str = "sync-user-";

fn secret_name(user_id: Uuid) -> String {
    format!("{SECRET_PREFIX}{user_id}")
}

pub fn store_user_keys(
    secrets: &dyn SecretStore,
    user_id: Uuid,
    keys: &UserKeypair,
) -> Result<(), String> {
    secrets.set(&secret_name(user_id), &keys.secret_bytes())
}

pub struct Auth {
    project_url: String,
    api_key: String,
    access_token: String,
}

impl Auth {
    pub fn new(project_url: &str, api_key: &str, access_token: &str) -> Self {
        Self {
            project_url: project_url.into(),
            api_key: api_key.into(),
            access_token: access_token.into(),
        }
    }
}

#[derive(Default)]
pub struct SyncSession {
    auth: Option<Auth>,
    user: Option<Uuid>,
    user_keys: Option<(Uuid, Arc<UserKeypair>)>,
    wiki_keys: HashMap<Uuid, Arc<WikiCrypto>>,
}

impl SyncSession {
    /// Replaces the auth token (sign-in, refresh or sign-out). Keys cached
    /// for another user are dropped; a refresh for the same user keeps them.
    pub fn set_auth(&mut self, auth: Option<Auth>) {
        self.auth = auth;
        let user = self.remote().ok().and_then(|r| r.user_id().ok());
        if user != self.user {
            self.user = user;
            self.user_keys = None;
            self.wiki_keys.clear();
        }
    }

    /// Signs out on purpose: forgets the token and every cached key, and
    /// removes every sync secret key from this device, including keys of a
    /// session that had already lapsed. Signing in again needs the recovery
    /// passphrase. A session that only expired goes through
    /// [`Self::set_auth`] instead and keeps the key.
    pub fn sign_out(&mut self, secrets: &dyn SecretStore) -> Result<(), SyncError> {
        self.set_auth(None);
        for name in secrets.names()? {
            if name.starts_with(SECRET_PREFIX) {
                secrets.delete(&name)?;
            }
        }
        Ok(())
    }

    /// Project URL, API key and access token of the signed-in user.
    pub fn auth(&self) -> Option<(&str, &str, &str)> {
        let auth = self.auth.as_ref()?;
        Some((&auth.project_url, &auth.api_key, &auth.access_token))
    }

    pub fn remote(&self) -> Result<SupabaseRemote, SyncError> {
        let auth = self.auth.as_ref().ok_or(SyncError::Unauthorized)?;
        Ok(SupabaseRemote::new(
            &auth.project_url,
            &auth.api_key,
            &auth.access_token,
        ))
    }

    fn user_id(&self) -> Result<Uuid, SyncError> {
        self.remote()?.user_id()
    }

    /// The signed-in user's keypair from this device's secret store.
    pub fn user_keys(&mut self, secrets: &dyn SecretStore) -> Result<Arc<UserKeypair>, SyncError> {
        let user_id = self.user_id()?;
        if let Some((id, keys)) = &self.user_keys {
            if *id == user_id {
                return Ok(keys.clone());
            }
        }
        let secret = secrets
            .get(&secret_name(user_id))?
            .ok_or(SyncError::KeysMissing)?;
        let secret: [u8; KEY_LEN] = secret
            .try_into()
            .map_err(|_| SyncError::Local("stored secret key is corrupt".into()))?;
        let keys = Arc::new(UserKeypair::from_secret_bytes(secret));
        self.user_keys = Some((user_id, keys.clone()));
        Ok(keys)
    }

    /// First device: creates the user's keypair, keeps the secret key on
    /// this device, then publishes the public key and a passphrase backup.
    /// The secret key is kept first, so a retry after a lost response
    /// publishes the same key again instead of a new one.
    /// Returns the recovery key to show the user once. A retry replaces the
    /// backup, so only the key from the last successful call restores.
    pub fn setup_keys(&mut self, secrets: &dyn SecretStore) -> Result<String, SyncError> {
        let remote = self.remote()?;
        let user_id = remote.user_id()?;
        let local = match self.user_keys(secrets) {
            Ok(keys) => Some(keys),
            Err(SyncError::KeysMissing) => None,
            Err(error) => return Err(error),
        };
        let published = remote.fetch_public_key(user_id)?;
        let keys = match (published, local) {
            (Some(published), Some(keys)) if published == keys.public_key() => keys,
            // Set up on another device: never write a second key here.
            (Some(_), _) => return Err(SyncError::KeysExist),
            (None, Some(keys)) => keys,
            (None, None) => {
                self.keep_keys(secrets, user_id, UserKeypair::generate())?;
                self.user_keys(secrets)?
            }
        };
        let recovery = RecoveryKey::generate();
        remote.upload_keys(&keys.public_key(), &keys.backup_with_recovery_key(&recovery))?;
        Ok(recovery.to_string())
    }

    /// Another device: recovers the secret key with the recovery key (or the
    /// passphrase of an older backup).
    pub fn restore_keys(
        &mut self,
        secrets: &dyn SecretStore,
        passphrase: &str,
    ) -> Result<(), SyncError> {
        let remote = self.remote()?;
        let backup = remote.fetch_key_backup()?.ok_or(SyncError::KeysMissing)?;
        let keys = UserKeypair::restore(passphrase, &backup)?;
        self.keep_keys(secrets, remote.user_id()?, keys)
    }

    fn keep_keys(
        &mut self,
        secrets: &dyn SecretStore,
        user_id: Uuid,
        keys: UserKeypair,
    ) -> Result<(), SyncError> {
        store_user_keys(secrets, user_id, &keys)?;
        self.user_keys = Some((user_id, Arc::new(keys)));
        Ok(())
    }

    /// Creates a remote wiki owned by the signed-in user.
    pub fn create_remote_wiki(&mut self, secrets: &dyn SecretStore) -> Result<Uuid, SyncError> {
        let keys = self.user_keys(secrets)?;
        let key = WikiKey::generate();
        let wiki_id = self
            .remote()?
            .create_wiki(&wrap_wiki_key(&keys.public_key(), &key))?;
        self.wiki_keys.insert(
            wiki_id,
            Arc::new(WikiCrypto {
                wiki_id,
                key,
                key_version: 1,
            }),
        );
        Ok(wiki_id)
    }

    /// The wiki key, fetched and unwrapped once per session.
    pub fn wiki_crypto(
        &mut self,
        secrets: &dyn SecretStore,
        wiki_id: Uuid,
    ) -> Result<Arc<WikiCrypto>, SyncError> {
        if let Some(crypto) = self.wiki_keys.get(&wiki_id) {
            return Ok(crypto.clone());
        }
        let keys = self.user_keys(secrets)?;
        let (wrapped, key_version) = self.remote()?.fetch_wrapped_key(wiki_id)?;
        let key = keys.unwrap_wiki_key(&wrapped)?;
        let crypto = Arc::new(WikiCrypto {
            wiki_id,
            key,
            key_version,
        });
        self.wiki_keys.insert(wiki_id, crypto.clone());
        Ok(crypto)
    }
}
