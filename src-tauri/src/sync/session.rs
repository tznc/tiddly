//! Per-app sync state: who is signed in, their keypair, and unwrapped wiki
//! keys. The React shell owns sign-in (supabase-js) and hands the access
//! token over with [`SyncSession::set_auth`] whenever it changes.
//!
//! This device keeps the account's identity key and its own device keys in
//! a [`SecretStore`]. The server holds a backup of the identity key and the
//! recovery device's keys, sealed under the recovery key. A restored device
//! uses the recovery keys once, to wrap every wiki key for itself, and then
//! forgets them.

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;

use chrono::{DateTime, Utc};
use uuid::Uuid;

use super::crypto::{open_backup, seal_backup, RecoveryKey, WikiKey, KEY_LEN};
use super::engine::{OlderKey, SyncError, WikiCrypto};
use super::identity::{
    check_pin, safety_number, seal_to_device, wrap_for_device, DeviceCert, DeviceKeys, IdentityKey,
    LinkCode, Pin, SIGNATURE_LEN,
};
use super::keylog::{self, Head};
use super::members::{self, Member, SignedList};
use super::rounds::{Admit, RoundQueue};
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
/// Identity keys this device has seen, per account (not wiped on sign-out:
/// they are public keys, kept so a later change is noticed).
const PINS_PREFIX: &str = "identity-pins-";
/// The key log head this device last verified, per account.
const KEY_LOG_PREFIX: &str = "key-log-head-";
const LINK_REQUEST: &[u8] = b"tiddly/identity/link-request/v1";
const LINK_RESPONSE: &[u8] = b"tiddly/identity/link-response/v1";

fn secret_name(user_id: Uuid) -> String {
    format!("{SECRET_PREFIX}{user_id}")
}

/// The server's answer when an unsigned key would follow a signed one.
const NEEDS_SIGNATURE: &str = "update Tiddly to change this wiki";

/// A new wiki key, wrapped and ready to store.
struct Rotation {
    current: Arc<WikiCrypto>,
    key: WikiKey,
    version: i32,
    last_sync_id: i64,
    device_ids: Vec<Uuid>,
    /// The accounts the key is for.
    accounts: Vec<Uuid>,
    wraps: Vec<Vec<u8>>,
    sealed: Vec<u8>,
    signature: [u8; SIGNATURE_LEN],
}

/// One of this account's linked devices, as the Sync panel lists it.
#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    pub id: Uuid,
    pub kind: String,
    pub created_at: String,
    pub this_device: bool,
}

/// The account identity and this device's keys, as kept on this device.
pub struct LocalKeys {
    pub identity: IdentityKey,
    pub device_id: Uuid,
    pub device: DeviceKeys,
}

impl LocalKeys {
    fn to_bytes(&self) -> Vec<u8> {
        [
            self.identity.secret().as_slice(),
            self.device_id.as_bytes(),
            &self.device.secret(),
        ]
        .concat()
    }

    fn from_bytes(bytes: &[u8]) -> Result<Self, String> {
        if bytes.len() < KEY_LEN + 16 {
            return Err("stored sync keys are corrupt".into());
        }
        let (identity, rest) = bytes.split_at(KEY_LEN);
        let (device_id, device) = rest.split_at(16);
        Ok(Self {
            identity: IdentityKey::from_secret(identity.try_into().expect("checked length")),
            device_id: Uuid::from_slice(device_id).map_err(|e| e.to_string())?,
            device: DeviceKeys::from_secret(device)?,
        })
    }

    fn cert(&self, user_id: Uuid) -> DeviceCert {
        self.identity
            .certify(user_id, self.device_id, &self.device.public())
    }
}

pub fn store_local_keys(
    secrets: &dyn SecretStore,
    user_id: Uuid,
    keys: &LocalKeys,
) -> Result<(), String> {
    secrets.set(&secret_name(user_id), &keys.to_bytes())
}

/// The identity secret of every account whose keys this device holds, signed in
/// or not. Signing out removes them.
pub fn stored_identities(secrets: &dyn SecretStore) -> Result<Vec<[u8; KEY_LEN]>, String> {
    let names = secrets.names()?;
    let stored = names.iter().filter(|name| name.starts_with(SECRET_PREFIX));
    Ok(stored
        .filter_map(|name| secrets.get(name).ok().flatten())
        .filter_map(|bytes| LocalKeys::from_bytes(&bytes).ok())
        .map(|keys| keys.identity.secret())
        .collect())
}

/// The backup: the identity key and the recovery device.
fn backup_bytes(identity: &IdentityKey, recovery_id: Uuid, recovery: &DeviceKeys) -> Vec<u8> {
    [
        identity.secret().as_slice(),
        recovery_id.as_bytes(),
        &recovery.secret(),
    ]
    .concat()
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

/// How often presence may make the app fetch a wiki key again.
const PRESENCE_REFRESH_MS: i64 = 60_000;

#[derive(Default)]
pub struct SyncSession {
    auth: Option<Auth>,
    user: Option<Uuid>,
    local_keys: Option<(Uuid, Arc<LocalKeys>)>,
    /// This device's keys and code while it waits to be linked.
    pending_link: Option<(Uuid, DeviceKeys, LinkCode)>,
    wiki_keys: HashMap<Uuid, Arc<WikiCrypto>>,
    /// When presence last dropped each wiki's key.
    presence_refreshes: HashMap<Uuid, i64>,
    rounds: RoundQueue,
    /// Each wiki's member list as last checked: version and members.
    lists: HashMap<Uuid, (u32, Vec<Member>)>,
    /// The account the owner is acting on: the list may lack it. With an
    /// identity (one whose number the owner compared), its devices are checked
    /// against that and not against the listed one.
    subject: Option<(Uuid, Option<[u8; KEY_LEN]>)>,
}

impl SyncSession {
    /// Replaces the auth token (sign-in, refresh or sign-out). Keys cached
    /// for another user are dropped; a refresh for the same user keeps them.
    pub fn set_auth(&mut self, auth: Option<Auth>) {
        self.auth = auth;
        let user = self.remote().ok().and_then(|r| r.user_id().ok());
        if user != self.user {
            self.user = user;
            self.local_keys = None;
            self.wiki_keys.clear();
            self.rounds = RoundQueue::default();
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

    /// Asks the server for the free plan's hourly round on the wiki before a
    /// sync round, unless this device already knows the round is spent.
    /// Paid wikis always pass. Call it outside any stale-key retry.
    pub fn begin_round(&mut self, wiki_id: Uuid) -> Result<(), SyncError> {
        if let Admit::Wait { next_at, .. } = self.rounds.admit(wiki_id, Utc::now()) {
            return Err(SyncError::RateLimited(Some(next_at)));
        }
        match self.remote()?.begin_round(wiki_id) {
            Ok(open_until) => {
                self.rounds.started(wiki_id, open_until.is_some());
                Ok(())
            }
            Err(SyncError::RateLimited(next_at)) => Err(SyncError::RateLimited(
                next_at.map(|at| self.rounds.limited(at)),
            )),
            Err(e) => Err(e),
        }
    }

    /// Owner, once per round: takes accounts that left off the member list,
    /// after a rotation. A failure is left to the next round.
    pub fn drop_departed(&mut self, secrets: &dyn SecretStore, wiki_id: Uuid) {
        if matches!(self.has_departed(wiki_id), Ok(true)) {
            // The round reports what is wrong.
            let _ = self.resign(secrets, wiki_id, None);
        }
    }

    /// Whether the server's list of my wiki names an account it has no row for.
    fn has_departed(&mut self, wiki_id: Uuid) -> Result<bool, SyncError> {
        let (remote, me) = (self.remote()?, self.user_id()?);
        let list = remote.fetch_member_list(wiki_id)?;
        let Some(list) = list.filter(|list| list.signed_by == me) else {
            return Ok(false);
        };
        let listed = members::decode(&list.members, me).map_err(SyncError::Corrupt)?;
        let rows = remote.fetch_member_ids(wiki_id)?;
        Ok(listed.iter().any(|m| !rows.contains(&m.user_id)))
    }

    /// Owner: rotates to a key signed here, then signs a list of the accounts
    /// that got it, with the new identity of `changed`.
    fn resign(
        &mut self,
        secrets: &dyn SecretStore,
        wiki_id: Uuid,
        changed: Option<(Uuid, [u8; KEY_LEN])>,
    ) -> Result<(), SyncError> {
        self.subject = changed.map(|(user, identity)| (user, Some(identity)));
        let done = self.try_resign(secrets, wiki_id, changed);
        self.done_with_subject(wiki_id, done)
    }

    fn try_resign(
        &mut self,
        secrets: &dyn SecretStore,
        wiki_id: Uuid,
        changed: Option<(Uuid, [u8; KEY_LEN])>,
    ) -> Result<(), SyncError> {
        let accounts = self.rotate(secrets, wiki_id, true)?;
        let Some((version, mut kept)) = self.lists.get(&wiki_id).cloned() else {
            return Ok(());
        };
        kept.retain(|m| accounts.contains(&m.user_id));
        if let Some((user, identity)) = changed {
            let theirs = kept.iter_mut().filter(|m| m.user_id == user);
            theirs.for_each(|m| m.identity = identity);
        }
        let list = self.next_list(secrets, wiki_id, version, &kept)?;
        self.remote()?.sign_wiki_members(wiki_id, &list)?;
        members::remember(secrets, self.user_id()?, wiki_id, &list)?;
        Ok(())
    }

    /// A key opened for a subject that then failed is not kept.
    fn done_with_subject<T>(
        &mut self,
        wiki_id: Uuid,
        done: Result<T, SyncError>,
    ) -> Result<T, SyncError> {
        self.subject = None;
        if done.is_err() {
            self.forget_wiki_key(wiki_id);
        }
        done
    }

    /// Drops what this device knows about free rounds (after an upgrade).
    pub fn forget_round_limit(&mut self) {
        self.rounds = RoundQueue::default();
    }

    /// The next free round and the wiki's place in this device's queue.
    pub fn round_status(&self, wiki_id: Uuid) -> (Option<DateTime<Utc>>, Option<usize>) {
        self.rounds.status(wiki_id)
    }

    pub fn remote(&self) -> Result<SupabaseRemote, SyncError> {
        let auth = self.auth.as_ref().ok_or(SyncError::Unauthorized)?;
        // ureq does not build for wasm32; the web worker uses synchronous XHR.
        #[cfg(target_arch = "wasm32")]
        return Ok(SupabaseRemote::with_http(
            &auth.project_url,
            &auth.api_key,
            &auth.access_token,
            Arc::new(super::http::XhrHttp),
        ));
        #[cfg(not(target_arch = "wasm32"))]
        Ok(SupabaseRemote::new(
            &auth.project_url,
            &auth.api_key,
            &auth.access_token,
        ))
    }

    fn user_id(&self) -> Result<Uuid, SyncError> {
        self.remote()?.user_id()
    }

    /// The identity and device keys from this device's secret store.
    pub fn local_keys(&mut self, secrets: &dyn SecretStore) -> Result<Arc<LocalKeys>, SyncError> {
        let user_id = self.user_id()?;
        if let Some((id, keys)) = &self.local_keys {
            if *id == user_id {
                return Ok(keys.clone());
            }
        }
        let stored = secrets
            .get(&secret_name(user_id))?
            .ok_or(SyncError::KeysMissing)?;
        let keys = Arc::new(LocalKeys::from_bytes(&stored).map_err(SyncError::Local)?);
        self.local_keys = Some((user_id, keys.clone()));
        Ok(keys)
    }

    /// First device: creates the identity, a recovery device and this
    /// device, keeps this device's keys first (so a retry after a lost
    /// response reuses them), then publishes. Returns the recovery key to show
    /// the user once; a retry replaces the backup and the recovery device, so
    /// only the key from the last successful call restores.
    pub fn setup_keys(&mut self, secrets: &dyn SecretStore) -> Result<String, SyncError> {
        let remote = self.remote()?;
        let user_id = remote.user_id()?;
        let local = match self.local_keys(secrets) {
            Ok(keys) => Some(keys),
            Err(SyncError::KeysMissing) => None,
            Err(error) => return Err(error),
        };
        let keys = match (remote.fetch_identity(user_id)?, local) {
            (Some(published), Some(keys)) if published == keys.identity.public() => keys,
            // Set up on another device: never write a second identity here.
            (Some(_), _) => return Err(SyncError::KeysExist),
            (None, Some(keys)) => keys,
            (None, None) => {
                let keys = LocalKeys {
                    identity: IdentityKey::generate(),
                    device_id: Uuid::new_v4(),
                    device: DeviceKeys::generate(),
                };
                self.keep_keys(secrets, user_id, keys)?
            }
        };
        let recovery_key = RecoveryKey::generate();
        let (recovery_id, recovery) = (Uuid::new_v4(), DeviceKeys::generate());
        let backup = seal_backup(
            &recovery_key,
            &backup_bytes(&keys.identity, recovery_id, &recovery),
        );
        let recovery_cert = keys
            .identity
            .certify(user_id, recovery_id, &recovery.public());
        remote.publish_identity(&keys.identity.public(), &recovery_cert, &backup)?;
        remote.register_device(&keys.cert(user_id))?;
        // Wikis made before a retried setup need the new recovery device too.
        for wiki_id in remote.fetch_my_wiki_ids()? {
            let crypto = self.wiki_crypto(secrets, wiki_id)?;
            self.wrap_for_missing_devices(&crypto)?;
        }
        Ok(recovery_key.to_string())
    }

    /// Another device: recovers the identity with the recovery key,
    /// registers this device, and wraps every wiki key for it with the
    /// recovery device's keys, which it then forgets.
    pub fn restore_keys(
        &mut self,
        secrets: &dyn SecretStore,
        recovery_key: &str,
    ) -> Result<(), SyncError> {
        let remote = self.remote()?;
        let user_id = remote.user_id()?;
        let backup = remote.fetch_key_backup()?.ok_or(SyncError::KeysMissing)?;
        let bytes = open_backup(recovery_key, &backup)?;
        let (identity, rest) = bytes.split_at(KEY_LEN.min(bytes.len()));
        if identity.len() != KEY_LEN || rest.len() < 16 {
            return Err(SyncError::Corrupt("key backup is malformed".into()));
        }
        let identity = IdentityKey::from_secret(identity.try_into().expect("checked length"));
        if remote.fetch_identity(user_id)? != Some(identity.public()) {
            return Err(SyncError::Corrupt(
                "the backup does not match this account's identity".into(),
            ));
        }
        let recovery_id =
            Uuid::from_slice(&rest[..16]).map_err(|e| SyncError::Corrupt(e.to_string()))?;
        let recovery = DeviceKeys::from_secret(&rest[16..]).map_err(SyncError::Corrupt)?;

        let keys = LocalKeys {
            identity,
            device_id: Uuid::new_v4(),
            device: DeviceKeys::generate(),
        };
        let keys = self.keep_keys(secrets, user_id, keys)?;
        remote.register_device(&keys.cert(user_id))?;
        for wiki_id in remote.fetch_my_wiki_ids()? {
            let Some((wrapped, version)) = remote.fetch_device_wrap(wiki_id, recovery_id)? else {
                continue;
            };
            let key = recovery
                .unwrap(&wrapped, wiki_id.as_bytes(), version)
                .map_err(SyncError::Corrupt)?;
            let wrap = wrap_for_device(&keys.device.public(), wiki_id.as_bytes(), version, &key)
                .map_err(SyncError::Corrupt)?;
            remote.add_device_wraps(wiki_id, version, &[keys.device_id], &[wrap])?;
        }
        Ok(())
    }

    fn keep_keys(
        &mut self,
        secrets: &dyn SecretStore,
        user_id: Uuid,
        keys: LocalKeys,
    ) -> Result<Arc<LocalKeys>, SyncError> {
        store_local_keys(secrets, user_id, &keys)?;
        let keys = Arc::new(keys);
        self.local_keys = Some((user_id, keys.clone()));
        Ok(keys)
    }

    /// The signed-in user's live devices, each certified by this device's
    /// identity key. A device the identity did not certify (one the server
    /// made up) is refused.
    fn my_devices(&mut self, secrets: &dyn SecretStore) -> Result<Vec<DeviceCert>, SyncError> {
        let keys = self.local_keys(secrets)?;
        let devices = self.remote()?.fetch_devices(self.user_id()?)?;
        for cert in &devices {
            cert.verify(&keys.identity.public()).map_err(|e| {
                SyncError::Corrupt(format!(
                    "device {} is not certified by your identity: {e}",
                    cert.device_id
                ))
            })?;
        }
        Ok(devices)
    }

    /// Wraps the wiki key for the signed-in user's devices that lack it.
    fn wrap_for_missing_devices(&mut self, crypto: &WikiCrypto) -> Result<(), SyncError> {
        let remote = self.remote()?;
        let mut ids = Vec::new();
        let mut wraps = Vec::new();
        for cert in remote.fetch_devices(self.user_id()?)? {
            if remote
                .fetch_device_wrap(crypto.wiki_id, cert.device_id)?
                .is_none()
            {
                wraps.push(
                    wrap_for_device(
                        &cert.public,
                        crypto.wiki_id.as_bytes(),
                        crypto.key_version,
                        &crypto.key,
                    )
                    .map_err(SyncError::Corrupt)?,
                );
                ids.push(cert.device_id);
            }
        }
        if !ids.is_empty() {
            remote.add_device_wraps(crypto.wiki_id, crypto.key_version, &ids, &wraps)?;
        }
        Ok(())
    }

    /// Creates a remote wiki owned by the signed-in user, its key wrapped to
    /// each of their certified devices.
    pub fn create_remote_wiki(&mut self, secrets: &dyn SecretStore) -> Result<Uuid, SyncError> {
        let devices = self.my_devices(secrets)?;
        let (wiki_id, key) = (Uuid::new_v4(), WikiKey::generate());
        let wraps = devices
            .iter()
            .map(|cert| wrap_for_device(&cert.public, wiki_id.as_bytes(), 1, &key))
            .collect::<Result<Vec<_>, _>>()
            .map_err(SyncError::Corrupt)?;
        let ids: Vec<Uuid> = devices.iter().map(|c| c.device_id).collect();
        let (me, keys) = (self.user_id()?, self.local_keys(secrets)?);
        let signature = members::sign_key(&keys.identity, wiki_id, 1, me, &key);
        let owner = Member {
            user_id: me,
            role: members::OWNER,
            identity: keys.identity.public(),
        };
        let list = self.next_list(secrets, wiki_id, 0, &[owner])?;
        self.remote()?
            .create_signed_wiki(wiki_id, &ids, &wraps, &signature, &list)?;
        members::remember(secrets, me, wiki_id, &list)?;
        let mut crypto = WikiCrypto::new(wiki_id, key, 1);
        self.add_signers(secrets, &mut crypto)?;
        self.wiki_keys.insert(wiki_id, Arc::new(crypto));
        Ok(wiki_id)
    }

    /// Gives a remote wiki a slug from `name` (the first free one of
    /// [`wiki_slug_candidates`]) and stores `name`, in plaintext for the
    /// tiddly.app dashboard and sealed with the wiki key. Returns the slug.
    pub fn set_wiki_name(
        &mut self,
        secrets: &dyn SecretStore,
        wiki_id: Uuid,
        name: &str,
    ) -> Result<String, SyncError> {
        let crypto = self.wiki_crypto(secrets, wiki_id)?;
        let remote = self.remote()?;
        let sealed = crypto
            .key
            .seal_metadata(wiki_id.as_bytes(), &wiki_metadata_json(name));
        remote.set_wiki_metadata(wiki_id, crypto.key_version, &sealed)?;
        remote.set_wiki_name(wiki_id, name)?;
        for slug in wiki_slug_candidates(name).take(20) {
            match remote.rename_wiki(wiki_id, &slug) {
                Err(SyncError::Conflict) => continue,
                result => return result,
            }
        }
        Err(SyncError::Conflict)
    }

    /// The wiki key wrapped to this device, fetched and unwrapped once per
    /// session.
    pub fn wiki_crypto(
        &mut self,
        secrets: &dyn SecretStore,
        wiki_id: Uuid,
    ) -> Result<Arc<WikiCrypto>, SyncError> {
        if let Some(crypto) = self.wiki_keys.get_mut(&wiki_id) {
            // Signers fetched in an earlier round may miss a newly linked device.
            if crypto.signers_fresh {
                let mut stale = (**crypto).clone();
                stale.signers_fresh = false;
                *crypto = Arc::new(stale);
            }
            return Ok(crypto.clone());
        }
        let keys = self.local_keys(secrets)?;
        let (wrapped, version) = self
            .remote()?
            .fetch_device_wrap(wiki_id, keys.device_id)?
            .ok_or(SyncError::Unauthorized)?;
        let key = keys
            .device
            .unwrap(&wrapped, wiki_id.as_bytes(), version)
            .map_err(SyncError::Corrupt)?;
        let mut crypto = WikiCrypto::new(wiki_id, key, version);
        // Walk back through the key history to read changes from before
        // each rotation.
        if version > 1 {
            let history = self.remote()?.fetch_key_history(wiki_id)?;
            let mut newer = crypto.key.clone();
            for v in (2..=version).rev() {
                let (rotated_at, sealed) = history
                    .get(&v)
                    .ok_or_else(|| SyncError::Corrupt(format!("key history lacks version {v}")))?;
                let previous = newer
                    .open_previous(wiki_id.as_bytes(), v, *rotated_at, sealed)
                    .map_err(SyncError::Corrupt)?;
                crypto.older.insert(
                    v - 1,
                    OlderKey {
                        key: previous.clone(),
                        last_sync_id: *rotated_at,
                    },
                );
                newer = previous;
            }
        }
        self.add_signers(secrets, &mut crypto)?;
        let crypto = Arc::new(crypto);
        self.wiki_keys.insert(wiki_id, crypto.clone());
        Ok(crypto)
    }

    /// New device, linking by approval: creates this device's keys and asks
    /// to be linked. Returns the code to show; the user types it into a
    /// device that is already linked.
    pub fn request_link(&mut self) -> Result<String, SyncError> {
        let remote = self.remote()?;
        let (id, device, code) = (Uuid::new_v4(), DeviceKeys::generate(), LinkCode::generate());
        let public = device.public();
        let mac = code.mac(
            LINK_REQUEST,
            &[id.as_bytes(), &public.x25519, &public.kem, &public.signing],
        );
        remote.request_device_link(id, &public, &mac)?;
        let shown = code.to_string();
        self.pending_link = Some((id, device, code));
        Ok(shown)
    }

    /// Linked device: approves the device showing `code`. Certifies it,
    /// wraps every wiki key for it, and sends it the identity key sealed to
    /// it. The code's MAC proves the keys are the ones that device made.
    pub fn approve_link(&mut self, secrets: &dyn SecretStore, code: &str) -> Result<(), SyncError> {
        let code = LinkCode::parse(code).map_err(SyncError::Local)?;
        let keys = self.local_keys(secrets)?;
        let remote = self.remote()?;
        let user_id = remote.user_id()?;
        let (id, public, _) = remote
            .fetch_open_link_requests()?
            .into_iter()
            .find(|(id, p, mac)| {
                code.verify(
                    LINK_REQUEST,
                    &[id.as_bytes(), &p.x25519, &p.kem, &p.signing],
                    mac,
                )
            })
            .ok_or_else(|| {
                SyncError::Local(
                    "No device is waiting for this code. Check it and try again.".into(),
                )
            })?;
        remote.register_device(&keys.identity.certify(user_id, id, &public))?;
        for wiki_id in remote.fetch_my_wiki_ids()? {
            let crypto = self.wiki_crypto(secrets, wiki_id)?;
            if remote.fetch_device_wrap(wiki_id, id)?.is_none() {
                let wrap =
                    wrap_for_device(&public, wiki_id.as_bytes(), crypto.key_version, &crypto.key)
                        .map_err(SyncError::Corrupt)?;
                remote.add_device_wraps(wiki_id, crypto.key_version, &[id], &[wrap])?;
            }
        }
        let response = seal_to_device(
            &public,
            LINK_RESPONSE,
            id.as_bytes(),
            &keys.identity.secret(),
        )
        .map_err(SyncError::Corrupt)?;
        let identity = keys.identity.public();
        let mac = code.mac(LINK_RESPONSE, &[id.as_bytes(), &identity, &response]);
        remote.answer_device_link(id, &response, &mac)
    }

    /// New device: checks whether the link was approved. On approval it
    /// checks the answer's MAC and the identity, keeps its keys and returns
    /// true; until then it returns false.
    pub fn finish_link(&mut self, secrets: &dyn SecretStore) -> Result<bool, SyncError> {
        let Some((id, _, _)) = &self.pending_link else {
            return Err(SyncError::KeysMissing);
        };
        let id = *id;
        let remote = self.remote()?;
        let user_id = remote.user_id()?;
        let Some((response, mac)) = remote.fetch_link_answer(id)? else {
            return Ok(false);
        };
        let (_, device, code) = self.pending_link.take().expect("checked above");
        let identity = remote
            .fetch_identity(user_id)?
            .ok_or(SyncError::KeysMissing)?;
        if !code.verify(LINK_RESPONSE, &[id.as_bytes(), &identity, &response], &mac) {
            return Err(SyncError::Corrupt(
                "the link answer did not come from your device".into(),
            ));
        }
        let secret = device
            .open_sealed(LINK_RESPONSE, id.as_bytes(), &response)
            .map_err(SyncError::Corrupt)?;
        let identity_key = IdentityKey::from_secret(
            secret
                .try_into()
                .map_err(|_| SyncError::Corrupt("identity key has the wrong length".into()))?,
        );
        if identity_key.public() != identity {
            return Err(SyncError::Corrupt(
                "the linked identity does not match this account".into(),
            ));
        }
        self.keep_keys(
            secrets,
            user_id,
            LocalKeys {
                identity: identity_key,
                device_id: id,
                device,
            },
        )?;
        remote.delete_device_link(id)?;
        Ok(true)
    }

    /// Drops the cached wiki key, so the next sync fetches the current one
    /// (after [`SyncError::StaleKey`]).
    pub fn forget_wiki_key(&mut self, wiki_id: Uuid) {
        self.wiki_keys.remove(&wiki_id);
    }

    /// [`Self::forget_wiki_key`] for presence, at most once a minute per wiki.
    /// The key version in front of a sealed presence is not authenticated, so
    /// any member could otherwise make this app fetch keys without end.
    pub fn forget_wiki_key_for_presence(&mut self, wiki_id: Uuid, now_ms: i64) {
        let recent = self
            .presence_refreshes
            .get(&wiki_id)
            .is_some_and(|at| (now_ms - at).abs() < PRESENCE_REFRESH_MS);
        if !recent {
            self.presence_refreshes.insert(wiki_id, now_ms);
            self.forget_wiki_key(wiki_id);
        }
    }

    /// This device as signer, and the signing key of every certified device
    /// of every member, unlinked ones included.
    fn add_signers(
        &mut self,
        secrets: &dyn SecretStore,
        crypto: &mut WikiCrypto,
    ) -> Result<(), SyncError> {
        let keys = self.local_keys(secrets)?;
        crypto.signer = Some((keys.device_id, Arc::new(keys.device.clone())));
        let members = self.member_identities(secrets, crypto.wiki_id)?;
        crypto.key_log_head = self.verify_key_log_for(secrets, &members)?;
        crypto.signers = self
            .certified_member_devices(&members, true)?
            .into_iter()
            .map(|cert| (cert.device_id, (cert.user_id, cert.public.signing)))
            .collect();
        crypto.signers_fresh = true;
        Ok(())
    }

    /// The accounts to share the wiki with, and their identities. With a
    /// signed list: the accounts in both the list and the server's rows.
    /// Without one: the server's rows, identities as remembered. A wiki of
    /// only this account gets its first list here.
    fn member_identities(
        &mut self,
        secrets: &dyn SecretStore,
        wiki_id: Uuid,
    ) -> Result<Vec<(Uuid, [u8; KEY_LEN])>, SyncError> {
        let remote = self.remote()?;
        let me = remote.user_id()?;
        let own = self.local_keys(secrets)?.identity.public();
        let trust = members::trust(secrets, me, wiki_id)?;
        let mut second_try = false;
        let (subject, identity) = self.subject.unzip();
        let identity = identity.flatten();
        self.lists.remove(&wiki_id);
        loop {
            // The list first: an add in between shows as a row it lacks.
            let list = remote.fetch_member_list(wiki_id)?;
            let rows = remote.fetch_member_ids(wiki_id)?;
            let listed = members::open_list(wiki_id, list.as_ref(), trust);
            let listed = listed.map_err(SyncError::Corrupt)?;
            let Some((list, listed)) = list.zip(listed) else {
                if rows == [me] {
                    let alone = [Member {
                        user_id: me,
                        role: members::OWNER,
                        identity: own,
                    }];
                    let first = self.next_list(secrets, wiki_id, 0, &alone)?;
                    remote.sign_wiki_members(wiki_id, &first)?;
                    members::remember(secrets, me, wiki_id, &first)?;
                    self.lists.insert(wiki_id, (first.version, alone.to_vec()));
                }
                let mut out = Vec::new();
                for member in rows {
                    out.push((
                        member,
                        if member == me {
                            own
                        } else {
                            self.trusted_identity(secrets, member)?
                        },
                    ));
                }
                return Ok(out);
            };
            let unlisted = |id: &&Uuid| {
                **id != me && Some(**id) != subject && listed.iter().all(|m| m.user_id != **id)
            };
            // Adding one of them: the others wait their turn.
            let adding = identity.is_some()
                && rows
                    .iter()
                    .any(|id| Some(*id) == subject && listed.iter().all(|m| m.user_id != *id));
            if let Some(stray) = rows.iter().find(unlisted).filter(|_| !adding) {
                if !second_try {
                    second_try = true;
                    continue;
                }
                let email = remote
                    .fetch_member_directory(wiki_id)
                    .ok()
                    .and_then(|all| all.into_iter().find(|m| m.user_id == *stray))
                    .map_or_else(String::new, |m| format!("{} ", m.email));
                return Err(SyncError::Corrupt(format!(
                    "account {email}({stray}) is not on the owner's member list, so nothing is shared with it"
                )));
            }
            let compared = |m: &Member| identity.filter(|_| Some(m.user_id) == subject);
            let mut pinned = listed.clone();
            pinned.retain(|m| compared(m).is_none());
            self.check_listed(secrets, (me, own), &pinned)?;
            if !rows.contains(&me) {
                let message = "the server does not list you as a member";
                return Err(SyncError::Corrupt(message.into()));
            }
            members::remember(secrets, me, wiki_id, &list)?;
            let accounts = listed
                .iter()
                .filter(|m| rows.contains(&m.user_id))
                .map(|m| (m.user_id, compared(m).unwrap_or(m.identity)))
                .collect();
            self.lists.insert(wiki_id, (list.version, listed));
            return Ok(accounts);
        }
    }

    /// The members of a shared wiki that has no list yet, but for `without`.
    fn first_list(
        &mut self,
        secrets: &dyn SecretStore,
        wiki_id: Uuid,
        without: Uuid,
    ) -> Result<Vec<Member>, SyncError> {
        let me = self.user_id()?;
        let own = self.local_keys(secrets)?.identity.public();
        let mut listed = Vec::new();
        for member in self.remote()?.fetch_member_directory(wiki_id)? {
            if member.user_id == without {
                continue;
            }
            listed.push(Member {
                user_id: member.user_id,
                role: role_byte(&member.role),
                identity: match member.user_id == me {
                    true => own,
                    false => self.trusted_identity(secrets, member.user_id)?,
                },
            });
        }
        Ok(listed)
    }

    /// The list after `version`, signed by this account as the owner.
    fn next_list(
        &mut self,
        secrets: &dyn SecretStore,
        wiki_id: Uuid,
        version: u32,
        listed: &[Member],
    ) -> Result<SignedList, SyncError> {
        let (me, keys) = (self.user_id()?, self.local_keys(secrets)?);
        let list = members::sign_list(&keys.identity, wiki_id, version + 1, me, listed);
        Ok(list)
    }

    /// This account must be on the list with its own identity, and everyone
    /// else with the remembered one. Identities seen first here are pinned.
    fn check_listed(
        &self,
        secrets: &dyn SecretStore,
        (me, own): (Uuid, [u8; KEY_LEN]),
        listed: &[Member],
    ) -> Result<(), SyncError> {
        if !listed.iter().any(|m| m.user_id == me && m.identity == own) {
            let message = "you are not on this wiki's member list";
            return Err(SyncError::Corrupt(message.into()));
        }
        let pins = self.pins(secrets)?;
        let others = || listed.iter().filter(|m| m.user_id != me);
        let changed = |m: &&Member| check_pin(pins.get(&m.user_id), &m.identity) == Pin::Changed;
        if let Some(member) = others().find(changed) {
            return Err(SyncError::IdentityChanged(member.user_id));
        }
        for member in others().filter(|m| !pins.contains_key(&m.user_id)) {
            self.pin(secrets, member.user_id, member.identity)?;
        }
        Ok(())
    }

    fn certified_member_devices(
        &mut self,
        members: &[(Uuid, [u8; KEY_LEN])],
        include_unlinked: bool,
    ) -> Result<Vec<DeviceCert>, SyncError> {
        let remote = self.remote()?;
        let mut devices = Vec::new();
        for &(member, identity) in members {
            let certs = if include_unlinked {
                remote.fetch_all_devices(member)?
            } else {
                remote.fetch_devices(member)?
            };
            for cert in certs {
                cert.verify(&identity).map_err(|e| {
                    SyncError::Corrupt(format!(
                        "device {} is not certified by its owner: {e}",
                        cert.device_id
                    ))
                })?;
                devices.push(cert);
            }
        }
        Ok(devices)
    }

    /// Replaces the wiki key with a new one wrapped to every live device of
    /// every member, and seals the previous key under it with the point the
    /// new key takes over. The new key is signed, except for a shared wiki
    /// without a member list.
    pub fn rotate_wiki_key(
        &mut self,
        secrets: &dyn SecretStore,
        wiki_id: Uuid,
    ) -> Result<(), SyncError> {
        self.rotate(secrets, wiki_id, false).map(drop)
    }

    /// [`Self::rotate_wiki_key`], `sign`ed also without a list. Returns the
    /// accounts the new key is for.
    fn rotate(
        &mut self,
        secrets: &dyn SecretStore,
        wiki_id: Uuid,
        sign: bool,
    ) -> Result<Vec<Uuid>, SyncError> {
        let mut rotation = self.prepare_rotation(secrets, wiki_id, None)?;
        let accounts = std::mem::take(&mut rotation.accounts);
        let (r, remote) = (&rotation, self.remote()?);
        let send = |signature| {
            remote.rotate_wiki_key(
                wiki_id,
                r.version,
                r.last_sync_id,
                &r.device_ids,
                &r.wraps,
                &r.sealed,
                signature,
            )
        };
        let signature = Some(r.signature.as_slice());
        match send(signature.filter(|_| sign || self.lists.contains_key(&wiki_id))) {
            Err(SyncError::Network(m)) if m.contains(NEEDS_SIGNATURE) => send(signature)?,
            done => done?,
        }
        self.finish_rotation(rotation);
        Ok(accounts)
    }

    /// Owner: removes a member and, in the same transaction, rotates the key
    /// to the remaining members' devices and publishes the list without them.
    pub fn remove_member(
        &mut self,
        secrets: &dyn SecretStore,
        wiki_id: Uuid,
        user_id: Uuid,
    ) -> Result<(), SyncError> {
        self.subject = Some((user_id, None));
        let done = match self.try_remove_member(secrets, wiki_id, user_id) {
            Err(SyncError::StaleKey) => self.try_remove_member(secrets, wiki_id, user_id),
            done => done,
        };
        self.done_with_subject(wiki_id, done)
    }

    fn try_remove_member(
        &mut self,
        secrets: &dyn SecretStore,
        wiki_id: Uuid,
        user_id: Uuid,
    ) -> Result<(), SyncError> {
        let rotation = self.prepare_rotation(secrets, wiki_id, Some(user_id))?;
        let r = &rotation;
        let (version, mut kept) = match self.lists.get(&wiki_id).cloned() {
            Some(list) => list,
            None => (0, self.first_list(secrets, wiki_id, user_id)?),
        };
        kept.retain(|m| m.user_id != user_id);
        let list = self.next_list(secrets, wiki_id, version, &kept)?;
        self.remote()?.remove_member(
            wiki_id,
            user_id,
            r.version,
            r.last_sync_id,
            &r.device_ids,
            &r.wraps,
            &r.sealed,
            Some((r.signature.as_slice(), &list)),
        )?;
        members::remember(secrets, self.user_id()?, wiki_id, &list)?;
        self.finish_rotation(rotation);
        Ok(())
    }

    fn prepare_rotation(
        &mut self,
        secrets: &dyn SecretStore,
        wiki_id: Uuid,
        without: Option<Uuid>,
    ) -> Result<Rotation, SyncError> {
        self.forget_wiki_key(wiki_id);
        let current = self.wiki_crypto(secrets, wiki_id)?;
        let members = self.member_identities(secrets, wiki_id)?;
        let devices: Vec<DeviceCert> = self
            .certified_member_devices(&members, false)?
            .into_iter()
            .filter(|cert| Some(cert.user_id) != without)
            .collect();
        let (key, version) = (WikiKey::generate(), current.key_version + 1);
        let wraps = devices
            .iter()
            .map(|cert| wrap_for_device(&cert.public, wiki_id.as_bytes(), version, &key))
            .collect::<Result<Vec<_>, _>>()
            .map_err(SyncError::Corrupt)?;
        let last_sync_id = self.remote()?.fetch_last_sync_id(wiki_id)?;
        let sealed = key.seal_previous(wiki_id.as_bytes(), version, last_sync_id, &current.key);
        let (me, keys) = (self.user_id()?, self.local_keys(secrets)?);
        let signature = members::sign_key(&keys.identity, wiki_id, version, me, &key);
        Ok(Rotation {
            current,
            key,
            version,
            last_sync_id,
            device_ids: devices.iter().map(|c| c.device_id).collect(),
            accounts: members.into_iter().map(|(user, _)| user).collect(),
            wraps,
            sealed,
            signature,
        })
    }

    fn finish_rotation(&mut self, r: Rotation) {
        let wiki_id = r.current.wiki_id;
        let mut next = WikiCrypto::new(wiki_id, r.key, r.version);
        next.older = r.current.older.clone();
        next.older.insert(
            r.current.key_version,
            OlderKey {
                key: r.current.key.clone(),
                last_sync_id: r.last_sync_id,
            },
        );
        next.signer = r.current.signer.clone();
        next.signers = r.current.signers.clone();
        next.key_log_head = r.current.key_log_head;
        self.wiki_keys.insert(wiki_id, Arc::new(next));
    }

    /// Unlinks one of this account's devices and rotates the key of every
    /// wiki it could read, so it reads nothing written afterwards.
    pub fn unlink_device(
        &mut self,
        secrets: &dyn SecretStore,
        device_id: Uuid,
    ) -> Result<(), SyncError> {
        let remote = self.remote()?;
        remote.revoke_device(device_id)?;
        for wiki_id in remote.fetch_my_wiki_ids()? {
            self.rotate_wiki_key(secrets, wiki_id)?;
        }
        Ok(())
    }

    /// This account's linked devices, for the Sync panel.
    pub fn list_devices(
        &mut self,
        secrets: &dyn SecretStore,
    ) -> Result<Vec<DeviceInfo>, SyncError> {
        let keys = self.local_keys(secrets)?;
        let remote = self.remote()?;
        Ok(remote
            .fetch_device_list(remote.user_id()?)?
            .into_iter()
            .map(|(id, kind, created_at)| DeviceInfo {
                this_device: id == keys.device_id,
                id,
                kind,
                created_at,
            })
            .collect())
    }

    fn pins(&self, secrets: &dyn SecretStore) -> Result<HashMap<Uuid, [u8; KEY_LEN]>, SyncError> {
        let name = format!("{PINS_PREFIX}{}", self.user_id()?);
        Ok(match secrets.get(&name)? {
            Some(bytes) => serde_json::from_slice::<HashMap<Uuid, Vec<u8>>>(&bytes)
                .map_err(|e| SyncError::Local(format!("remembered identities are corrupt: {e}")))?
                .into_iter()
                .filter_map(|(user, key)| Some((user, key.try_into().ok()?)))
                .collect(),
            None => HashMap::new(),
        })
    }

    fn pin(
        &self,
        secrets: &dyn SecretStore,
        user_id: Uuid,
        identity: [u8; KEY_LEN],
    ) -> Result<(), SyncError> {
        let mut pins: HashMap<Uuid, Vec<u8>> = self
            .pins(secrets)?
            .into_iter()
            .map(|(u, k)| (u, k.to_vec()))
            .collect();
        pins.insert(user_id, identity.to_vec());
        let bytes = serde_json::to_vec(&pins).expect("a map of ids to bytes serializes");
        Ok(secrets.set(&format!("{PINS_PREFIX}{}", self.user_id()?), &bytes)?)
    }

    /// Another account's identity key, as long as it matches the one this
    /// device remembers (or is seen for the first time, and then remembered).
    pub fn trusted_identity(
        &mut self,
        secrets: &dyn SecretStore,
        user_id: Uuid,
    ) -> Result<[u8; KEY_LEN], SyncError> {
        let current = self
            .remote()?
            .fetch_identity(user_id)?
            .ok_or_else(|| SyncError::Corrupt(format!("account {user_id} has no identity")))?;
        match check_pin(self.pins(secrets)?.get(&user_id), &current) {
            Pin::Same => Ok(current),
            Pin::FirstUse => {
                self.pin(secrets, user_id, current)?;
                Ok(current)
            }
            Pin::Changed => Err(SyncError::IdentityChanged(user_id)),
        }
    }

    /// Trusts the identity the server now shows for `user_id`, but only if it
    /// gives `shown`, the safety number the user compared. Otherwise nothing
    /// is remembered and the number it gives now is returned. Every wiki of
    /// mine that lists another identity for them is then signed again.
    pub fn confirm_identity(
        &mut self,
        secrets: &dyn SecretStore,
        user_id: Uuid,
        shown: &str,
    ) -> Result<Option<(String, bool)>, SyncError> {
        let (theirs, number) = self.identity_with_number(secrets, user_id)?;
        if number.0 != shown {
            return Ok(Some(number));
        }
        self.pin(secrets, user_id, theirs)?;
        let (remote, me) = (self.remote()?, self.user_id()?);
        let mut done = Ok(None);
        for wiki_id in remote.fetch_my_wiki_ids()? {
            let list = remote.fetch_member_list(wiki_id)?;
            let Some(list) = list.filter(|list| list.signed_by == me) else {
                continue;
            };
            let listed = members::decode(&list.members, me).map_err(SyncError::Corrupt)?;
            let other = |m: &Member| m.user_id == user_id && m.identity != theirs;
            if listed.iter().any(other) {
                let signed = self.resign(secrets, wiki_id, Some((user_id, theirs)));
                done = done.and(signed.map(|()| None));
            }
        }
        done
    }

    /// The safety number between this account and `user_id`, from the
    /// identity the server shows now.
    pub fn safety_number(
        &mut self,
        secrets: &dyn SecretStore,
        user_id: Uuid,
    ) -> Result<String, SyncError> {
        Ok(self.safety_check(secrets, user_id)?.0)
    }

    /// The safety number, and whether another identity was trusted before.
    pub fn safety_check(
        &mut self,
        secrets: &dyn SecretStore,
        user_id: Uuid,
    ) -> Result<(String, bool), SyncError> {
        Ok(self.identity_with_number(secrets, user_id)?.1)
    }

    /// The identity the server shows for `user_id` now, its safety number, and
    /// whether another identity was trusted before: all from one fetch.
    fn identity_with_number(
        &mut self,
        secrets: &dyn SecretStore,
        user_id: Uuid,
    ) -> Result<([u8; KEY_LEN], (String, bool)), SyncError> {
        let keys = self.local_keys(secrets)?;
        let me = self.user_id()?;
        let theirs = self
            .remote()?
            .fetch_identity(user_id)?
            .ok_or_else(|| SyncError::Corrupt(format!("account {user_id} has no identity")))?;
        let number = safety_number((me, &keys.identity.public()), (user_id, &theirs));
        let pin = self.pins(secrets)?.remove(&user_id);
        Ok((theirs, (number, pin.is_some_and(|pin| pin != theirs))))
    }

    /// Checks the key log: it only grew since the head this device last
    /// verified, and the newest leaf of this account and of every member in
    /// `members` matches their identity and live devices as shown here.
    pub fn verify_key_log(&mut self, secrets: &dyn SecretStore) -> Result<Head, SyncError> {
        let me = self.user_id()?;
        let identity = self.local_keys(secrets)?.identity.public();
        self.verify_key_log_for(secrets, &[(me, identity)])
    }

    fn verify_key_log_for(
        &mut self,
        secrets: &dyn SecretStore,
        accounts: &[(Uuid, [u8; KEY_LEN])],
    ) -> Result<Head, SyncError> {
        let remote = self.remote()?;
        let log = remote.fetch_key_log(0)?;
        let leaves: Vec<keylog::Hash> = log.iter().map(|(_, _, leaf)| *leaf).collect();
        let name = format!("{KEY_LOG_PREFIX}{}", self.user_id()?);
        if let Some(head) = secrets.get(&name)?.as_deref().and_then(Head::from_bytes) {
            if !head.consistent_with(&leaves) {
                return Err(SyncError::KeyLogMismatch(
                    "the log was rewritten since this device last checked it".into(),
                ));
            }
        }
        for (user_id, identity) in accounts {
            let kinds = remote.fetch_device_kinds(*user_id)?;
            let devices: Vec<_> = remote
                .fetch_devices(*user_id)?
                .into_iter()
                .map(|cert| {
                    let recovery = kinds.get(&cert.device_id).copied().unwrap_or(false);
                    (cert, recovery)
                })
                .collect();
            let expected = keylog::leaf(*user_id, identity, &devices);
            let logged = log
                .iter()
                .rev()
                .find(|(_, user, _)| user == user_id)
                .map(|(_, _, leaf)| *leaf);
            if logged != Some(expected) {
                return Err(SyncError::KeyLogMismatch(format!(
                    "the newest entry for {user_id} does not match its keys"
                )));
            }
        }
        let head = Head::of(&leaves);
        secrets.set(&name, &head.to_bytes())?;
        Ok(head)
    }

    /// Compares the key log heads other members signed into their changes
    /// with the log this device sees. A head it cannot match means the
    /// server showed that member a different log.
    pub fn check_peer_heads(&mut self, heads: &[Head]) -> Result<(), SyncError> {
        if heads.is_empty() {
            return Ok(());
        }
        let leaves: Vec<keylog::Hash> = self
            .remote()?
            .fetch_key_log(0)?
            .into_iter()
            .map(|(_, _, leaf)| leaf)
            .collect();
        if heads.iter().all(|head| head.consistent_with(&leaves)) {
            Ok(())
        } else {
            Err(SyncError::KeyLogMismatch(
                "another member was shown a different key log".into(),
            ))
        }
    }

    /// Owner: adds the one account that accepted an invite to `wiki_id` as `role`,
    /// pins its identity and wraps the wiki key to its devices. If the identity
    /// no longer gives `shown`, nothing changes and the new number is returned.
    pub fn add_accepted_member(
        &mut self,
        secrets: &dyn SecretStore,
        wiki_id: Uuid,
        user_id: Uuid,
        role: &str,
        shown: &str,
    ) -> Result<Option<(String, bool)>, SyncError> {
        let done = match self.try_add_accepted(secrets, wiki_id, user_id, role, shown) {
            Err(SyncError::StaleKey) => {
                self.forget_wiki_key(wiki_id);
                self.try_add_accepted(secrets, wiki_id, user_id, role, shown)
            }
            done => done,
        };
        self.done_with_subject(wiki_id, done)
    }

    fn try_add_accepted(
        &mut self,
        secrets: &dyn SecretStore,
        wiki_id: Uuid,
        user_id: Uuid,
        role: &str,
        shown: &str,
    ) -> Result<Option<(String, bool)>, SyncError> {
        let remote = self.remote()?;
        let accepted = remote.fetch_accepted_invites(wiki_id)?;
        if let Some((_, now)) = accepted.iter().find(|(by, _)| *by == user_id) {
            if now != role || !matches!(role, "editor" | "viewer") {
                return Err(SyncError::Local(
                    "The role on this invite changed. Check it and try again.".into(),
                ));
            }
            let (identity, number) = self.identity_with_number(secrets, user_id)?;
            if number.0 != shown {
                return Ok(Some(number));
            }
            // A cached key would skip the member check.
            self.forget_wiki_key(wiki_id);
            self.subject = Some((user_id, Some(identity)));
            let mut crypto = self.wiki_crypto(secrets, wiki_id)?;
            let listed = self.lists.get(&wiki_id);
            let before = listed.map(|(_, l)| l.iter().find(|m| m.user_id == user_id).cloned());
            // A first list, or another identity for a listed account, could
            // leave out who signed the key: rotate to one signed here first.
            let other = |m: &Member| m.identity != identity;
            if before
                .as_ref()
                .is_none_or(|m| m.as_ref().is_some_and(other))
            {
                self.rotate(secrets, wiki_id, true)?;
                crypto = self.wiki_crypto(secrets, wiki_id)?;
            }
            let devices = remote.fetch_devices(user_id)?;
            let mut wraps = Vec::with_capacity(devices.len());
            for cert in &devices {
                cert.verify(&identity).map_err(|e| {
                    SyncError::Corrupt(format!(
                        "device {} is not certified by its owner: {e}",
                        cert.device_id
                    ))
                })?;
                wraps.push(
                    wrap_for_device(
                        &cert.public,
                        wiki_id.as_bytes(),
                        crypto.key_version,
                        &crypto.key,
                    )
                    .map_err(SyncError::Corrupt)?,
                );
            }
            let ids: Vec<Uuid> = devices.iter().map(|c| c.device_id).collect();
            let (version, mut listed) = match self.lists.get(&wiki_id).cloned() {
                Some(list) => list,
                None => (0, self.first_list(secrets, wiki_id, user_id)?),
            };
            // Everyone stays listed, also accounts that have left.
            listed.retain(|m| m.user_id != user_id);
            listed.push(Member {
                user_id,
                role: role_byte(role),
                identity,
            });
            let list = self.next_list(secrets, wiki_id, version, &listed)?;
            let row = remote.fetch_member_directory(wiki_id)?;
            let row = row.into_iter().find(|row| row.user_id == user_id);
            match &row {
                Some(row) if row.role != role => {
                    return Err(SyncError::Local("Remove this member first.".into()));
                }
                // A member already, so the list alone changes.
                Some(_) => remote.sign_wiki_members(wiki_id, &list)?,
                None => {
                    let version = crypto.key_version;
                    remote.add_member(
                        wiki_id,
                        user_id,
                        role,
                        version,
                        &ids,
                        &wraps,
                        Some(&list),
                    )?;
                }
            }
            members::remember(secrets, self.user_id()?, wiki_id, &list)?;
            // Only now: a pin that differs from the signed list stops the wiki.
            self.pin(secrets, user_id, identity)?;
            if row.is_some() {
                // A hidden rotation may have left them without this key.
                match remote.add_device_wraps(wiki_id, crypto.key_version, &ids, &wraps) {
                    Ok(()) | Err(SyncError::Conflict) => {}
                    Err(error) => return Err(error),
                }
                for invite in remote.fetch_wiki_invites(wiki_id)? {
                    if invite.accepted_by == Some(user_id) {
                        remote.cancel_invite(invite.id)?;
                    }
                }
            }
            // The new member's devices sign changes too.
            self.forget_wiki_key(wiki_id);
            return Ok(None);
        }
        Err(SyncError::Local(
            "This person has no accepted invite to this wiki.".into(),
        ))
    }
}

fn role_byte(role: &str) -> u8 {
    match role {
        "owner" => members::OWNER,
        "viewer" => members::VIEWER,
        _ => members::EDITOR,
    }
}

/// Slugs for a wiki named `name`: its slug form, then `-2`, `-3`, … Each is
/// at most 64 characters, as the server requires.
pub fn wiki_slug_candidates(name: &str) -> impl Iterator<Item = String> {
    let mut base = String::new();
    for character in name.chars() {
        if character.is_ascii_alphanumeric() {
            base.push(character.to_ascii_lowercase());
        } else if !base.ends_with('-') {
            base.push('-');
        }
    }
    let base = match base.trim_matches('-') {
        "" => "wiki".to_string(),
        trimmed => trimmed.to_string(),
    };
    (1..).map(move |n| {
        let suffix = if n == 1 {
            String::new()
        } else {
            format!("-{n}")
        };
        let head = base[..base.len().min(64 - suffix.len())].trim_end_matches('-');
        format!("{head}{suffix}")
    })
}

/// The plaintext of a wiki's sealed metadata.
pub fn wiki_metadata_json(name: &str) -> Vec<u8> {
    serde_json::to_vec(&serde_json::json!({ "name": name })).expect("JSON of a string")
}
