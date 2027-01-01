//! The web app's stand-in for Tauri's IPC. `WebCore::invoke` takes a Tauri
//! command name and its JSON arguments, as the shell's `invoke` sends them,
//! and answers with the same JSON the desktop command returns. The wiki lives
//! in memory (`MemFs`). Commands that need the desktop (folders,
//! keychain) fail with "not available on the web".
//!
//! Only the web core (core.rs) declares this module.

use std::{
    collections::BTreeMap,
    path::{Component, Path, PathBuf},
    sync::Arc,
    sync::Mutex,
};

use serde::{de::DeserializeOwned, Deserialize};
use serde_json::{json, Value};

use base64::{engine::general_purpose::STANDARD as B64, Engine};

use rusqlite::Connection;
use uuid::Uuid;

use crate::app_core::{
    approval_key, user_approval_key, ApprovalKey, MemFs, VfsFs, WikiLocal, WikiStore,
    SYNC_BATCH_SIZE,
};
use crate::sync::command_error::SyncCommandError;
use crate::sync::engine::SyncError;
use crate::sync::engine::{run_round, SyncReport};
use crate::sync::local;
use crate::sync::session::{stored_identities, Auth, SecretStore, SyncSession};
use crate::sync::store as sync_store;
use crate::{
    disabled_config_titles, graph, tw_timestamp_now, SharedAppState, TwFields, WikiSummary,
    DEFAULT_RECIPE,
};

const WIKI_ID: &str = "web";
/// The browser-only wiki at /web/: kept in IndexedDB, never in an account or
/// folder. Its folder name is also its `$:/SiteTitle`.
const WIKI_NAME: &str = "Unsaved wiki";
const WIKI_ROOT: &str = "/Unsaved wiki";
const WELCOME: &str = "GettingStarted";
const WELCOME_TEXT: &str = "Welcome to Tiddly.\n\nThis wiki is kept in this browser. \
Use Save to account to keep it safe and open it on your other devices.";
const SITE_TITLE: &str = "$:/SiteTitle";
const PLATFORM: &str = "web";
/// Commands that change no note, so the graph index stays good. Any other command drops it.
const KEEPS_NOTES: [&str; 5] = [
    "graph_network",
    "graph_node_detail",
    "sync_status",
    "tw_get_skinny_tiddlers",
    "tw_get_tiddler",
];

pub struct WebCore {
    store: WikiStore,
    fs: Arc<MemFs>,
    sync: SyncSession,
    secrets: MemSecrets,
    /// The key that approves plugins in this wiki before the user has an account.
    /// Saved apart from `secrets`, which every wiki in the browser shares.
    approvals: MemSecrets,
    /// The sync bookkeeping (device id, outbox, cursor), as desktop keeps in
    /// its SQLite file. In memory for now.
    db: Connection,
    /// The index that the Graph view reads, until a command can change a note.
    graph: Option<Connection>,
}

/// A file as `export_files` writes it: text, or base64 when it is not UTF-8
/// (a PDF). Text stays a plain string, as wikis saved before have it.
#[derive(serde::Serialize, Deserialize)]
#[serde(untagged)]
enum SavedFile {
    Text(String),
    Binary { base64: String },
}

impl From<Vec<u8>> for SavedFile {
    fn from(bytes: Vec<u8>) -> Self {
        String::from_utf8(bytes).map_or_else(
            |error| Self::Binary {
                base64: B64.encode(error.as_bytes()),
            },
            Self::Text,
        )
    }
}

/// This browser's device keys. They live in memory; the worker saves
/// `export_secrets` to IndexedDB, unencrypted, like the desktop's file store.
#[derive(Default)]
struct MemSecrets(Mutex<BTreeMap<String, Vec<u8>>>);

impl MemSecrets {
    /// JSON (`{ name: base64 }`), for IndexedDB.
    fn export(&self) -> Result<String, String> {
        let secrets = self.0.lock().map_err(|e| e.to_string())?;
        let encoded: BTreeMap<&String, String> = secrets
            .iter()
            .map(|(name, value)| (name, B64.encode(value)))
            .collect();
        serde_json::to_string(&encoded).map_err(|e| e.to_string())
    }

    /// Loads keys that `export` saved.
    fn import(&self, secrets_json: &str) -> Result<(), String> {
        let encoded: BTreeMap<String, String> = serde_json::from_str(secrets_json)
            .map_err(|e| format!("saved keys are not JSON: {e}"))?;
        let mut secrets = BTreeMap::new();
        for (name, value) in encoded {
            secrets.insert(
                name,
                B64.decode(value)
                    .map_err(|e| format!("saved key is not base64: {e}"))?,
            );
        }
        *self.0.lock().map_err(|e| e.to_string())? = secrets;
        Ok(())
    }
}

impl SecretStore for MemSecrets {
    fn get(&self, name: &str) -> Result<Option<Vec<u8>>, String> {
        Ok(self.0.lock().map_err(|e| e.to_string())?.get(name).cloned())
    }
    fn set(&self, name: &str, value: &[u8]) -> Result<(), String> {
        self.0
            .lock()
            .map_err(|e| e.to_string())?
            .insert(name.into(), value.to_vec());
        Ok(())
    }
    fn delete(&self, name: &str) -> Result<(), String> {
        self.0.lock().map_err(|e| e.to_string())?.remove(name);
        Ok(())
    }
    fn names(&self) -> Result<Vec<String>, String> {
        Ok(self
            .0
            .lock()
            .map_err(|e| e.to_string())?
            .keys()
            .cloned()
            .collect())
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AuthArgs {
    project_url: String,
    api_key: String,
    access_token: String,
}

#[derive(Deserialize)]
struct SetAuthArgs {
    auth: Option<AuthArgs>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct JoinArgs {
    remote_wiki_id: String,
}

/// The name a wiki is saved to the account under: the one asked for, else its
/// title, unless that is still the placeholder for a wiki never saved.
pub fn account_name(title: &str, requested: Option<&str>) -> String {
    match requested.map(str::trim).filter(|name| !name.is_empty()) {
        Some(name) => name.to_string(),
        None if title == WIKI_NAME => "My wiki".to_string(),
        None => title.to_string(),
    }
}

#[derive(Deserialize, Default)]
struct EnableArgs {
    /// The hosted wiki's name; the dashboard and its URL slug use it.
    name: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RestoreArgs {
    recovery_key: String,
}

#[derive(Deserialize)]
struct CodeArgs {
    code: String,
}

#[derive(Deserialize)]
struct DeviceArgs {
    id: Uuid,
}

const NOT_LINKED: &str = "not_linked: Sync is not enabled for this wiki.";

/// A sync failure as the shell expects it: `"<code>: <message>"`.
fn sync_error(error: SyncError) -> String {
    SyncCommandError::from(error).to_string()
}

#[derive(Deserialize)]
struct TitleArgs {
    title: String,
}

#[derive(Deserialize)]
struct PutArgs {
    title: String,
    fields: TwFields,
}

#[derive(Deserialize)]
struct ApproveArgs {
    title: String,
    hash: String,
}

#[derive(Deserialize)]
struct DisableArgs {
    title: String,
    disabled: bool,
}

fn args<T: DeserializeOwned>(cmd: &str, raw: &Value) -> Result<T, String> {
    serde_json::from_value(raw.clone()).map_err(|error| format!("{cmd}: bad arguments: {error}"))
}

fn to_json<T: serde::Serialize>(value: T) -> Result<Value, String> {
    serde_json::to_value(value).map_err(|error| error.to_string())
}

impl WebCore {
    /// A fresh in-memory wiki, seeded like an empty folder on the desktop,
    /// with a welcome that says where this one is kept.
    pub fn new() -> Result<Self, String> {
        let mut core = Self::open(Arc::new(MemFs::default()))?;
        let mut welcome = core.store.get_tiddler(WELCOME)?;
        welcome.insert("text".into(), WELCOME_TEXT.into());
        core.store.save_tiddler(WELCOME, welcome)?;
        Ok(core)
    }

    /// Reopens a wiki folder that `export_files` saved: JSON `{ "<path under
    /// the wiki root>": "<file text>" | { "base64": "<bytes>" } }`. The web app
    /// appends later changes to that JSON: the last entry of a path counts, and
    /// `null` removes the file.
    pub fn from_files(files_json: &str) -> Result<Self, String> {
        let files: BTreeMap<String, Option<SavedFile>> = serde_json::from_str(files_json)
            .map_err(|error| format!("wiki files are not JSON: {error}"))?;
        let fs = Arc::new(MemFs::default());
        for (relative, file) in files {
            let Some(file) = file else { continue };
            let relative = Path::new(&relative);
            if !relative
                .components()
                .all(|part| matches!(part, Component::Normal(_)))
            {
                return Err(format!("{} is outside the wiki folder", relative.display()));
            }
            let path = Path::new(WIKI_ROOT).join(relative);
            if let Some(dir) = path.parent() {
                fs.create_dir_all(dir).map_err(|error| error.to_string())?;
            }
            let bytes = match file {
                SavedFile::Text(text) => text.into_bytes(),
                SavedFile::Binary { base64 } => B64
                    .decode(base64)
                    .map_err(|error| format!("{}: {error}", relative.display()))?,
            };
            fs.write(&path, &bytes).map_err(|error| error.to_string())?;
        }
        // These are saved already; what opening the wiki writes is not.
        fs.take_changed();
        Self::open(fs)
    }

    fn open(fs: Arc<MemFs>) -> Result<Self, String> {
        let store = WikiStore::with_fs(PathBuf::from(WIKI_ROOT), fs.clone())?;
        let db = Connection::open_in_memory().map_err(|e| e.to_string())?;
        local::init_schema(&db).map_err(|e| e.to_string())?;
        graph::init_schema(&db)?;
        crate::history::init_schema(&db)?;
        Ok(Self {
            store,
            fs,
            sync: SyncSession::default(),
            secrets: MemSecrets::default(),
            approvals: MemSecrets::default(),
            db,
            graph: None,
        })
    }

    /// The sync database (device id, link, outbox, cursor) as SQLite bytes, for IndexedDB.
    pub fn export_db(&self) -> Result<Vec<u8>, String> {
        let data = self
            .db
            .serialize(rusqlite::MAIN_DB)
            .map_err(|e| e.to_string())?;
        Ok(data.to_vec())
    }

    /// Loads a sync database that `export_db` saved.
    pub fn import_db(&mut self, bytes: &[u8]) -> Result<(), String> {
        let mut db = Connection::open_in_memory().map_err(|e| e.to_string())?;
        db.deserialize_read_exact(rusqlite::MAIN_DB, bytes, bytes.len(), false)
            .map_err(|e| format!("saved sync database: {e}"))?;
        // Reading it proves it is a database; sqlite only checks lazily.
        db.query_row("SELECT count(*) FROM sqlite_master", [], |row| {
            row.get::<_, i64>(0)
        })
        .map_err(|e| format!("saved sync database: {e}"))?;
        // An older version saved it without the newer tables.
        local::init_schema(&db)?;
        self.db = db;
        Ok(())
    }

    /// Call it after `import_db`, which holds the outbox that the edits go into.
    pub fn rename_former_titles(&mut self) {
        self.store.rename_former_titles(&self.db);
    }

    /// This browser's device keys as JSON (`{ name: base64 }`), for IndexedDB.
    pub fn export_secrets(&self) -> Result<String, String> {
        self.secrets.export()
    }

    /// Loads keys that `export_secrets` saved.
    pub fn import_secrets(&mut self, secrets_json: &str) -> Result<(), String> {
        self.secrets.import(secrets_json)
    }

    /// This wiki's plugin approval key as JSON, for IndexedDB.
    pub fn export_approval_key(&self) -> Result<String, String> {
        self.approvals.export()
    }

    /// Loads the key that `export_approval_key` saved.
    pub fn import_approval_key(&mut self, key_json: &str) -> Result<(), String> {
        self.approvals.import(key_json)
    }

    /// Every file in the wiki folder, as JSON for `from_files`.
    pub fn export_files(&self) -> Result<String, String> {
        let root = Path::new(WIKI_ROOT);
        let mut files = BTreeMap::new();
        let (paths, walked) = self.fs.walk_files(root, &|_| true);
        walked.map_err(|error| error.to_string())?;
        for path in paths {
            let bytes = self.fs.read(&path).map_err(|error| error.to_string())?;
            let file = SavedFile::from(bytes);
            let relative = path.strip_prefix(root).map_err(|error| error.to_string())?;
            files.insert(relative.to_string_lossy().into_owned(), file);
        }
        serde_json::to_string(&files).map_err(|error| error.to_string())
    }

    /// The files that changed since the last call, as `export_files` gives
    /// them, with `null` for one that is gone.
    pub fn take_changes(&self) -> Result<String, String> {
        let root = Path::new(WIKI_ROOT);
        let files: BTreeMap<String, Option<SavedFile>> = self
            .fs
            .take_changed()
            .iter()
            .filter_map(|path| {
                let relative = path.strip_prefix(root).ok()?.to_string_lossy();
                let file = self.fs.read(path).ok().map(SavedFile::from);
                Some((relative.into_owned(), file))
            })
            .collect();
        serde_json::to_string(&files).map_err(|error| error.to_string())
    }

    /// Runs one command. `args` and the result are JSON text.
    pub fn invoke(&mut self, cmd: &str, args_json: &str) -> Result<String, String> {
        let raw: Value = serde_json::from_str(args_json)
            .map_err(|error| format!("{cmd}: arguments are not JSON: {error}"))?;
        let out = self.dispatch(cmd, &raw)?;
        serde_json::to_string(&out).map_err(|error| error.to_string())
    }

    /// Saves this wiki to the signed-in account: creates the hosted wiki,
    /// queues every tiddler, names it and pushes, as desktop's `sync_enable`
    /// and `sync_now` do.
    fn enable_sync(&mut self, name: &str) -> Result<Value, SyncError> {
        let wiki_id: Uuid = self.sync.create_remote_wiki(&self.secrets)?;
        // The title goes up with the other tiddlers, so every device shows the name.
        if self.site_title() != name {
            let fields = TwFields::from([
                ("title".to_string(), SITE_TITLE.to_string()),
                ("text".to_string(), name.to_string()),
            ]);
            self.store
                .save_tiddler(SITE_TITLE, fields)
                .map_err(SyncError::Local)?;
        }
        let wiki_root = self.wiki_root();
        let tiddlers: Vec<(String, TwFields)> = self
            .store
            .get_skinny_tiddlers()
            .into_iter()
            .filter_map(|skinny| {
                let title = skinny.get("title")?.clone();
                self.store
                    .get_tiddler(&title)
                    .ok()
                    .map(|fields| (title, fields))
            })
            .collect();
        let wall_ms = chrono::Utc::now().timestamp_millis().max(0) as u64;
        local::link_wiki(&self.db, &wiki_root, wiki_id, &tiddlers, wall_ms)?;
        let slug = self.sync.set_wiki_name(&self.secrets, wiki_id, name)?;
        self.sync_round(wiki_id)?;
        Ok(json!({ "wikiId": wiki_id, "slug": slug }))
    }

    /// One sync round (push, then pull), as desktop's `sync_now`.
    fn sync_round(&mut self, wiki_id: Uuid) -> Result<SyncReport, SyncError> {
        self.store.readable_for_sync()?;
        self.sync.begin_round(wiki_id)?;
        match self.round_with_cached_key(wiki_id) {
            // The key was rotated (a device or member removed): fetch it again, once.
            Err(SyncError::StaleKey) => {
                self.sync.forget_wiki_key(wiki_id);
                self.round_with_cached_key(wiki_id)
            }
            result => result,
        }
    }

    fn round_with_cached_key(&mut self, wiki_id: Uuid) -> Result<SyncReport, SyncError> {
        let (remote, crypto) = (
            self.sync.round_remote(wiki_id)?,
            self.sync.wiki_crypto(&self.secrets, wiki_id)?,
        );
        let wiki_root = self.wiki_root();
        let mut wiki = WikiLocal {
            conn: &self.db,
            store: &mut self.store,
            wiki_root,
        };
        let report = run_round(&mut wiki, &remote, &crypto, SYNC_BATCH_SIZE)?;
        self.sync.check_peer_heads(&report.peer_heads)?;
        Ok(report)
    }

    fn site_title(&self) -> String {
        let title = self.store.get_tiddler(SITE_TITLE).ok();
        title
            .and_then(|fields| fields.get("text").cloned())
            .unwrap_or_else(|| WIKI_NAME.into())
    }

    fn wiki_root(&self) -> String {
        self.store.wiki_root().display().to_string()
    }

    /// The hosted wiki this browser's wiki is saved to, if any.
    fn linked_wiki(&self) -> Result<Option<Uuid>, SyncError> {
        Ok(local::linked_wiki(&self.db, &self.wiki_root())?)
    }

    fn sync_status(&mut self) -> Result<Value, SyncError> {
        let linked = self.linked_wiki()?;
        let pending = sync_store::outbox_len(&self.db, &self.wiki_root())?;
        let signed_in = self.sync.remote().is_ok();
        let keys_ready = signed_in && self.sync.local_keys(&self.secrets).is_ok();
        let (next_round_at, queue_position) = linked
            .map(|id| self.sync.round_status(id))
            .unwrap_or_default();
        Ok(json!({
            "signedIn": signed_in,
            "keysReady": keys_ready,
            "linkedWikiId": linked,
            "pending": pending,
            "nextRoundAt": next_round_at.map(|at| at.to_rfc3339()),
            "queuePosition": queue_position,
            "unreadableFile": self.store.unreadable_file(),
        }))
    }

    /// Queues a save or delete for upload once the wiki is saved to an
    /// account. Best-effort, as on desktop: a failure never fails the save.
    fn record_sync_change(&self, title: &str, old: Option<&TwFields>, new: Option<&TwFields>) {
        let wall_ms = chrono::Utc::now().timestamp_millis().max(0) as u64;
        let root = self.wiki_root();
        let result = match new {
            Some(new) => local::record_save(&self.db, &root, title, old, new, wall_ms).map(|_| ()),
            None => {
                let old = old.cloned().unwrap_or_default();
                local::record_delete(&self.db, &root, title, &old, wall_ms).map(|_| ())
            }
        };
        if let Err(error) = result {
            eprintln!("[tiddly] sync: could not queue {title:?}: {error}");
        }
    }

    /// The keys whose approvals count here; a new approval uses the first. The signed-in account's
    /// key leads, so its approvals hold on the user's other devices. The wiki boots before the
    /// sign-in is known, so the accounts whose keys this browser holds count too.
    fn approval_keys(&mut self) -> Result<Vec<ApprovalKey>, String> {
        let signed_in = self.sync.local_keys(&self.secrets).ok();
        let mut keys: Vec<ApprovalKey> = signed_in
            .iter()
            .map(|keys| keys.identity.secret())
            .chain(stored_identities(&self.secrets)?)
            .map(|secret| user_approval_key(&secret))
            .collect();
        keys.push(approval_key(&self.approvals, &self.wiki_root())?);
        Ok(keys)
    }

    /// Approves the plugin content the review dialog showed. Only that dialog asks for it.
    fn approve_plugin(&mut self, title: &str, reviewed: &str) -> Result<(), String> {
        let key = self.approval_keys()?[0];
        let before = self.store.approval_for(&key, title);
        let approval = self.store.approve_plugin(&key, title, reviewed)?;
        let after = self.store.get_tiddler(&approval)?;
        self.record_sync_change(&approval, before.as_ref(), Some(&after));
        Ok(())
    }

    fn set_plugin_disabled(&mut self, title: &str, disabled: bool) -> Result<(), String> {
        let settings = disabled_config_titles(title);
        let before: Vec<_> = settings.iter().map(|s| self.store.get_tiddler(s)).collect();
        self.store.set_plugin_disabled(title, disabled)?;
        for (setting, old) in settings.iter().zip(before) {
            let new = self.store.get_tiddler(setting);
            if old != new {
                self.record_sync_change(setting, old.ok().as_ref(), new.ok().as_ref());
            }
        }
        Ok(())
    }

    /// The index of the notes as they are now, in a database of its own: `db` is saved to
    /// IndexedDB with each edit, and the graph can always be rebuilt from the notes.
    fn graph_index(&mut self) -> Result<&Connection, String> {
        if self.graph.is_none() {
            let index = Connection::open_in_memory().map_err(|e| e.to_string())?;
            graph::init_schema(&index)?;
            let (notes, now) = (self.store.note_snapshot(), tw_timestamp_now());
            graph::full_reindex(&index, &self.wiki_root(), &notes, &now, "web")?;
            self.graph = Some(index);
        }
        self.graph.as_ref().ok_or_else(|| "no graph index".into())
    }

    fn dispatch(&mut self, cmd: &str, raw: &Value) -> Result<Value, String> {
        if !KEEPS_NOTES.contains(&cmd) {
            self.graph = None;
        }
        match cmd {
            "get_shared_app_state" => to_json(self.shared_app_state()),
            "sync_set_auth" => {
                let SetAuthArgs { auth } = args(cmd, raw)?;
                let auth = auth.map(|a| Auth::new(&a.project_url, &a.api_key, &a.access_token));
                self.sync.set_auth(auth);
                Ok(Value::Null)
            }
            "sync_setup_keys" => to_json(self.sync.setup_keys(&self.secrets).map_err(sync_error)?),
            "sync_restore_keys" => {
                let RestoreArgs { recovery_key } = args(cmd, raw)?;
                self.sync
                    .restore_keys(&self.secrets, &recovery_key)
                    .map_err(sync_error)?;
                Ok(Value::Null)
            }
            // A new device asks to be linked and shows the code; a linked
            // device (the desktop app) approves it.
            "sync_enable" => {
                let EnableArgs { name } = if raw.is_null() {
                    EnableArgs::default()
                } else {
                    args(cmd, raw)?
                };
                let name = account_name(&self.site_title(), name.as_deref());
                self.enable_sync(&name).map_err(sync_error)
            }
            "sync_join" => {
                let JoinArgs { remote_wiki_id } = args(cmd, raw)?;
                let wiki_id: Uuid = remote_wiki_id
                    .parse()
                    .map_err(|e| format!("local: invalid wiki id: {e}"))?;
                // Fails before linking if this device cannot decrypt the wiki.
                self.sync
                    .wiki_crypto(&self.secrets, wiki_id)
                    .map_err(sync_error)?;
                local::link_wiki(&self.db, &self.wiki_root(), wiki_id, &[], 0)?;
                Ok(Value::Null)
            }
            "sync_status" => self.sync_status().map_err(sync_error),
            "sync_now" => {
                let wiki_id = self.linked_wiki().map_err(sync_error)?.ok_or(NOT_LINKED)?;
                to_json(self.sync_round(wiki_id).map_err(sync_error)?)
            }
            "sync_request_link" => to_json(self.sync.request_link().map_err(sync_error)?),
            "sync_finish_link" => {
                to_json(self.sync.finish_link(&self.secrets).map_err(sync_error)?)
            }
            "sync_approve_link" => {
                let CodeArgs { code } = args(cmd, raw)?;
                self.sync
                    .approve_link(&self.secrets, &code)
                    .map_err(sync_error)?;
                Ok(Value::Null)
            }
            "sync_list_devices" => {
                to_json(self.sync.list_devices(&self.secrets).map_err(sync_error)?)
            }
            "sync_unlink_device" => {
                let DeviceArgs { id } = args(cmd, raw)?;
                self.sync
                    .unlink_device(&self.secrets, id)
                    .map_err(sync_error)?;
                Ok(Value::Null)
            }
            "sync_sign_out" => {
                self.sync.sign_out(&self.secrets).map_err(sync_error)?;
                Ok(Value::Null)
            }
            "tw_get_status" => Ok(json!({
                "username": "local",
                "anonymous": false,
                "readOnly": false,
                "space": { "recipe": DEFAULT_RECIPE },
                "wikiRootPath": WIKI_ROOT,
            })),
            "tw_get_skinny_tiddlers" => to_json(self.store.get_skinny_tiddlers()),
            "wiki_file_warnings" => to_json(self.store.file_warnings()),
            "tw_reload_wiki_store" => self.store.reload_from_disk().map(|()| Value::Null),
            "tw_get_tiddler" => {
                let TitleArgs { title } = args(cmd, raw)?;
                to_json(self.store.window_tiddler(&title)?)
            }
            "plugin_review" => {
                let TitleArgs { title } = args(cmd, raw)?;
                to_json(self.store.plugin_review(&title)?)
            }
            "tw_put_tiddler" => {
                let PutArgs { title, fields } = args(cmd, raw)?;
                let old = self.store.get_tiddler(&title).ok();
                let saved = self.store.save_tiddler(&title, fields)?;
                if let Ok(new) = self.store.get_tiddler(&title) {
                    self.record_sync_change(&title, old.as_ref(), Some(&new));
                }
                to_json(saved)
            }
            "tw_delete_tiddler" => {
                let TitleArgs { title } = args(cmd, raw)?;
                self.store.delete_tiddler(&title)?;
                self.record_sync_change(&title, None, None);
                Ok(Value::Null)
            }
            "graph_network" => {
                let root = self.wiki_root();
                to_json(graph::network(self.graph_index()?, &root)?)
            }
            "graph_node_detail" => {
                let TitleArgs { title } = args(cmd, raw)?;
                let (root, notes) = (self.wiki_root(), self.store.note_snapshot());
                to_json(graph::node_detail(
                    self.graph_index()?,
                    &root,
                    &title,
                    &notes,
                )?)
            }
            "list_plugins" => to_json(self.store.list_plugins()),
            "plugin_boot_state" => {
                let keys = self.approval_keys()?;
                to_json(self.store.plugin_boot_state(&keys))
            }
            "approve_plugin" => {
                let ApproveArgs { title, hash } = args(cmd, raw)?;
                self.approve_plugin(&title, &hash).map(|()| Value::Null)
            }
            "set_plugin_disabled" => {
                let DisableArgs { title, disabled } = args(cmd, raw)?;
                self.set_plugin_disabled(&title, disabled)
                    .map(|()| Value::Null)
            }
            _ => Err(format!("{cmd} is not available on the web")),
        }
    }

    fn shared_app_state(&self) -> SharedAppState {
        let wiki = WikiSummary {
            id: WIKI_ID.to_string(),
            display_name: self.site_title(),
            root_path: WIKI_ROOT.to_string(),
            platform: PLATFORM.to_string(),
        };
        SharedAppState {
            theme_enabled: true,
            data_root: "/".to_string(),
            platform: PLATFORM.to_string(),
            onboarding: false,
            current_wiki: Some(wiki.clone()),
            recent_wikis: vec![wiki],
            mobile_wikis: Vec::new(),
            startup_error: None,
        }
    }
}

/// `new WebCore()` and `core.invoke(cmd, argsJson)` for the web app's worker.
#[cfg(target_arch = "wasm32")]
mod bindings {
    use wasm_bindgen::prelude::*;

    #[wasm_bindgen(js_name = WebCore)]
    pub struct JsWebCore(super::WebCore);

    #[wasm_bindgen(js_class = WebCore)]
    impl JsWebCore {
        #[wasm_bindgen(constructor)]
        pub fn new() -> Result<JsWebCore, JsError> {
            super::WebCore::new()
                .map(JsWebCore)
                .map_err(|error| JsError::new(&error))
        }

        /// `WebCore.fromFiles(json)`: reopens a saved wiki folder.
        #[wasm_bindgen(js_name = fromFiles)]
        pub fn from_files(files_json: &str) -> Result<JsWebCore, JsError> {
            super::WebCore::from_files(files_json)
                .map(JsWebCore)
                .map_err(|error| JsError::new(&error))
        }

        /// `core.exportFiles()`: the wiki folder as JSON, for `fromFiles`.
        #[wasm_bindgen(js_name = exportFiles)]
        pub fn export_files(&self) -> Result<String, JsError> {
            self.0.export_files().map_err(|error| JsError::new(&error))
        }

        /// `core.takeChanges()`: the files changed since the last call.
        #[wasm_bindgen(js_name = takeChanges)]
        pub fn take_changes(&self) -> Result<String, JsError> {
            self.0.take_changes().map_err(|error| JsError::new(&error))
        }

        /// `core.exportDb()`: the sync database, for IndexedDB.
        #[wasm_bindgen(js_name = exportDb)]
        pub fn export_db(&self) -> Result<Vec<u8>, JsError> {
            self.0.export_db().map_err(|error| JsError::new(&error))
        }

        /// `core.importDb(bytes)`: loads a sync database `exportDb` saved.
        #[wasm_bindgen(js_name = importDb)]
        pub fn import_db(&mut self, bytes: &[u8]) -> Result<(), JsError> {
            self.0
                .import_db(bytes)
                .map_err(|error| JsError::new(&error))
        }

        /// `core.renameFormerTitles()`: updates a wiki from an older version.
        #[wasm_bindgen(js_name = renameFormerTitles)]
        pub fn rename_former_titles(&mut self) {
            self.0.rename_former_titles();
        }

        /// `core.exportSecrets()`: this browser's device keys, for IndexedDB.
        #[wasm_bindgen(js_name = exportSecrets)]
        pub fn export_secrets(&self) -> Result<String, JsError> {
            self.0
                .export_secrets()
                .map_err(|error| JsError::new(&error))
        }

        /// `core.importSecrets(json)`: loads keys `exportSecrets` saved.
        #[wasm_bindgen(js_name = importSecrets)]
        pub fn import_secrets(&mut self, secrets_json: &str) -> Result<(), JsError> {
            self.0
                .import_secrets(secrets_json)
                .map_err(|error| JsError::new(&error))
        }

        /// `core.exportApprovalKey()`: this wiki's plugin approval key, for IndexedDB.
        #[wasm_bindgen(js_name = exportApprovalKey)]
        pub fn export_approval_key(&self) -> Result<String, JsError> {
            self.0
                .export_approval_key()
                .map_err(|error| JsError::new(&error))
        }

        /// `core.importApprovalKey(json)`: loads a key `exportApprovalKey` saved.
        #[wasm_bindgen(js_name = importApprovalKey)]
        pub fn import_approval_key(&mut self, key_json: &str) -> Result<(), JsError> {
            self.0
                .import_approval_key(key_json)
                .map_err(|error| JsError::new(&error))
        }

        /// Resolves to the command's JSON result; throws its error message.
        pub fn invoke(&mut self, cmd: &str, args_json: &str) -> Result<String, JsError> {
            self.0
                .invoke(cmd, args_json)
                .map_err(|error| JsError::new(&error))
        }
    }
}
