use std::{
    collections::{BTreeMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use log::{info, LevelFilter};
use serde::Serialize;
use tauri::{
    async_runtime::channel,
    menu::{AboutMetadata, MenuBuilder, MenuItem, SubmenuBuilder},
    Emitter, Manager, State,
};
use tauri_plugin_dialog::DialogExt;
use walkdir::WalkDir;

const TIDDLERS_DIR: &str = "tiddlers";
const DEFAULT_BAG: &str = "default";
const DEFAULT_RECIPE: &str = "default";
const MOBILE_WIKIS_DIR: &str = "wikis";
const DB_FILENAME: &str = "tiddly.db";
const DESKTOP_LAST_WIKI_KEY: &str = "last_desktop_wiki_id";
const MOBILE_LAST_WIKI_KEY: &str = "last_mobile_wiki_id";
const DESKTOP_RECENTS_LIMIT: usize = 10;
const APP_STATE_CHANGED_EVENT: &str = "app-state-changed";
const OPEN_WIKI_MENU_ID: &str = "file-open-wiki";

pub type TwFields = BTreeMap<String, String>;

type AppResult<T> = Result<T, String>;

struct SharedAppState {
    core: Mutex<AppCore>,
}

#[cfg(feature = "tauri-test-addon")]
fn init_tauri_test_state() -> SharedAppState {
    let data_root = std::env::temp_dir().join(format!(
        "tiddly-tauri-test-{}-{}",
        std::process::id(),
        Utc::now().timestamp_nanos_opt().unwrap_or_default()
    ));
    fs::create_dir_all(&data_root).expect("failed to create tauri-test data root");

    SharedAppState {
        core: Mutex::new(
            AppCore::new(data_root, PlatformMode::Desktop)
                .expect("failed to initialize tauri-test app state"),
        ),
    }
}

#[cfg(feature = "tauri-test-addon")]
#[tauri_test::dispatch(commands = [test_open_desktop_path, test_reset_state, tw_put_tiddler])]
pub struct TauriTestAddon;

#[cfg(feature = "tauri-test-addon")]
fn ensure_tauri_test_state() -> AppResult<()> {
    static INIT: std::sync::Once = std::sync::Once::new();

    INIT.call_once(|| {
        tauri_test::state::clear();
        tauri_test::init_state(init_tauri_test_state());
    });

    Ok(())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PlatformMode {
    Desktop,
    Mobile,
}

impl PlatformMode {
    fn as_str(self) -> &'static str {
        match self {
            Self::Desktop => "desktop",
            Self::Mobile => "mobile",
        }
    }

    fn last_wiki_key(self) -> &'static str {
        match self {
            Self::Desktop => DESKTOP_LAST_WIKI_KEY,
            Self::Mobile => MOBILE_LAST_WIKI_KEY,
        }
    }
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WikiSummary {
    pub id: String,
    pub display_name: String,
    pub root_path: String,
    pub platform: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupState {
    pub platform: String,
    pub onboarding: bool,
    pub current_wiki: Option<WikiSummary>,
    pub recent_wikis: Vec<WikiSummary>,
    pub mobile_wikis: Vec<WikiSummary>,
}

#[derive(Clone, Debug)]
struct WikiRecord {
    id: String,
    platform: PlatformMode,
    display_name: String,
    root_path: PathBuf,
    created_at: String,
    last_opened_at: String,
}

#[derive(Clone)]
struct StoredTiddler {
    fields: TwFields,
    path: PathBuf,
}

#[derive(Default)]
struct WikiStore {
    root_dir: PathBuf,
    tiddlers_dir: PathBuf,
    tiddlers: BTreeMap<String, StoredTiddler>,
}

pub struct AppCore {
    platform: PlatformMode,
    db_path: PathBuf,
    mobile_wikis_dir: PathBuf,
    active_wiki_id: Option<String>,
    active_store: Option<WikiStore>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TwSpace {
    recipe: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TwStatus {
    username: String,
    anonymous: bool,
    read_only: bool,
    space: TwSpace,
    wiki_root_path: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TwPutTiddlerResult {
    bag: String,
    revision: String,
    saved_path: String,
}

impl AppCore {
    pub fn new(data_root: PathBuf, platform: PlatformMode) -> AppResult<Self> {
        fs::create_dir_all(&data_root).map_err(|error| error.to_string())?;

        let mut core = Self {
            platform,
            db_path: data_root.join(DB_FILENAME),
            mobile_wikis_dir: data_root.join(MOBILE_WIKIS_DIR),
            active_wiki_id: None,
            active_store: None,
        };
        core.initialize()?;
        Ok(core)
    }

    pub fn startup_state(&self) -> AppResult<StartupState> {
        Ok(StartupState {
            platform: self.platform.as_str().to_string(),
            onboarding: self.platform == PlatformMode::Desktop && self.active_store.is_none(),
            current_wiki: self.current_wiki_summary()?,
            recent_wikis: self.recent_desktop_wikis()?,
            mobile_wikis: self.mobile_wiki_summaries()?,
        })
    }

    pub fn open_desktop_path(&mut self, path: PathBuf) -> AppResult<StartupState> {
        if self.platform != PlatformMode::Desktop {
            return Err("Desktop wiki selection is not available on mobile".to_string());
        }

        fs::create_dir_all(&path).map_err(|error| error.to_string())?;
        let canonical_path = fs::canonicalize(&path).map_err(|error| error.to_string())?;
        let display_name = canonical_path
            .file_name()
            .and_then(|name| name.to_str())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| canonical_path.display().to_string());
        let record = self
            .find_record_by_path(self.platform, &canonical_path)?
            .unwrap_or_else(|| WikiRecord {
                id: make_record_id("desktop"),
                platform: PlatformMode::Desktop,
                display_name,
                root_path: canonical_path.clone(),
                created_at: tw_timestamp_now(),
                last_opened_at: tw_timestamp_now(),
            });

        self.persist_record(&WikiRecord {
            last_opened_at: tw_timestamp_now(),
            ..record
        })?;
        self.open_wiki_by_id_and_platform(&self.record_id_for_path(self.platform, &canonical_path)?, self.platform)?;
        self.startup_state()
    }

    pub fn open_recent_wiki(&mut self, id: &str) -> AppResult<StartupState> {
        self.open_wiki_by_id_and_platform(id, PlatformMode::Desktop)?;
        self.startup_state()
    }

    pub fn list_mobile_wikis(&self) -> AppResult<Vec<WikiSummary>> {
        self.mobile_wiki_summaries()
    }

    pub fn create_mobile_wiki(&mut self, name: &str) -> AppResult<StartupState> {
        if self.platform != PlatformMode::Mobile {
            return Err("Mobile wiki creation is only available on mobile".to_string());
        }

        let record = self.create_mobile_wiki_record(name)?;
        self.open_record(record)?;
        self.startup_state()
    }

    pub fn switch_wiki(&mut self, id: &str) -> AppResult<StartupState> {
        self.open_wiki_by_id(id)?;
        self.startup_state()
    }

    pub fn get_tiddler(&self, title: &str) -> AppResult<TwFields> {
        self.active_store()?.get_tiddler(title)
    }

    pub fn get_skinny_tiddlers(&self) -> AppResult<Vec<TwFields>> {
        Ok(self.active_store()?.get_skinny_tiddlers())
    }

    pub fn put_tiddler(&mut self, title: &str, fields: TwFields) -> AppResult<()> {
        self.active_store_mut()?.save_tiddler(title, fields).map(|_| ())
    }

    pub fn reload_active_wiki_from_disk(&mut self) -> AppResult<()> {
        self.active_store_mut()?.reload_from_disk()
    }

    fn initialize(&mut self) -> AppResult<()> {
        self.init_schema()?;
        match self.platform {
            PlatformMode::Desktop => {
                if let Some(record) = self.last_selected_record(PlatformMode::Desktop)? {
                    if record.root_path.exists() {
                        self.open_record(record)?;
                    }
                }
            }
            PlatformMode::Mobile => {
                fs::create_dir_all(&self.mobile_wikis_dir).map_err(|error| error.to_string())?;
                let record = if let Some(record) = self.last_selected_record(PlatformMode::Mobile)? {
                    record
                } else if let Some(record) = self.list_records(PlatformMode::Mobile)?.into_iter().next() {
                    record
                } else {
                    self.create_mobile_wiki_record("My Wiki")?
                };
                self.open_record(record)?;
            }
        }
        Ok(())
    }

    fn init_schema(&self) -> AppResult<()> {
        let connection = self.connection()?;
        connection
            .execute_batch(
                "
                CREATE TABLE IF NOT EXISTS wikis (
                    id TEXT PRIMARY KEY,
                    platform TEXT NOT NULL,
                    display_name TEXT NOT NULL,
                    root_path TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    last_opened_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS app_settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );
                ",
            )
            .map_err(|error| error.to_string())
    }

    fn connection(&self) -> AppResult<Connection> {
        Connection::open(&self.db_path).map_err(|error| error.to_string())
    }

    fn open_wiki_by_id(&mut self, id: &str) -> AppResult<()> {
        let record = self.find_record_by_id(id)?.ok_or_else(|| format!("Wiki not found: {id}"))?;
        self.open_record(record)
    }

    fn open_wiki_by_id_and_platform(&mut self, id: &str, platform: PlatformMode) -> AppResult<()> {
        let record = self.find_record_by_id(id)?.ok_or_else(|| format!("Wiki not found: {id}"))?;
        if record.platform != platform {
            return Err("Wiki does not match the current platform".to_string());
        }
        self.open_record(record)
    }

    fn open_record(&mut self, mut record: WikiRecord) -> AppResult<()> {
        let now = tw_timestamp_now();
        record.last_opened_at = now;
        self.persist_record(&record)?;
        self.set_setting(record.platform.last_wiki_key(), &record.id)?;

        let store = WikiStore::new(record.root_path.clone())?;
        self.active_wiki_id = Some(record.id);
        self.active_store = Some(store);
        Ok(())
    }

    fn create_mobile_wiki_record(&mut self, name: &str) -> AppResult<WikiRecord> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("Wiki name cannot be empty".to_string());
        }

        fs::create_dir_all(&self.mobile_wikis_dir).map_err(|error| error.to_string())?;
        let slug = allocate_slug(&self.mobile_wikis_dir, trimmed);
        let root_path = self.mobile_wikis_dir.join(&slug);
        let now = tw_timestamp_now();
        let record = WikiRecord {
            id: make_record_id("mobile"),
            platform: PlatformMode::Mobile,
            display_name: trimmed.to_string(),
            root_path,
            created_at: now.clone(),
            last_opened_at: now,
        };
        self.persist_record(&record)?;
        Ok(record)
    }

    fn persist_record(&self, record: &WikiRecord) -> AppResult<()> {
        let connection = self.connection()?;
        connection
            .execute(
                "
                INSERT INTO wikis (id, platform, display_name, root_path, created_at, last_opened_at)
                VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                ON CONFLICT(id) DO UPDATE SET
                    platform = excluded.platform,
                    display_name = excluded.display_name,
                    root_path = excluded.root_path,
                    created_at = excluded.created_at,
                    last_opened_at = excluded.last_opened_at
                ",
                params![
                    record.id,
                    record.platform.as_str(),
                    record.display_name,
                    record.root_path.display().to_string(),
                    record.created_at,
                    record.last_opened_at,
                ],
            )
            .map(|_| ())
            .map_err(|error| error.to_string())
    }

    fn set_setting(&self, key: &str, value: &str) -> AppResult<()> {
        let connection = self.connection()?;
        connection
            .execute(
                "
                INSERT INTO app_settings (key, value)
                VALUES (?1, ?2)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value
                ",
                params![key, value],
            )
            .map(|_| ())
            .map_err(|error| error.to_string())
    }

    fn get_setting(&self, key: &str) -> AppResult<Option<String>> {
        let connection = self.connection()?;
        connection
            .query_row(
                "SELECT value FROM app_settings WHERE key = ?1",
                params![key],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|error| error.to_string())
    }

    fn last_selected_record(&self, platform: PlatformMode) -> AppResult<Option<WikiRecord>> {
        let Some(id) = self.get_setting(platform.last_wiki_key())? else {
            return Ok(None);
        };
        let Some(record) = self.find_record_by_id(&id)? else {
            return Ok(None);
        };
        if record.platform == platform && record.root_path.exists() {
            Ok(Some(record))
        } else {
            Ok(None)
        }
    }

    fn find_record_by_id(&self, id: &str) -> AppResult<Option<WikiRecord>> {
        let connection = self.connection()?;
        connection
            .query_row(
                "
                SELECT id, platform, display_name, root_path, created_at, last_opened_at
                FROM wikis
                WHERE id = ?1
                ",
                params![id],
                row_to_record,
            )
            .optional()
            .map_err(|error| error.to_string())
    }

    fn find_record_by_path(
        &self,
        platform: PlatformMode,
        root_path: &Path,
    ) -> AppResult<Option<WikiRecord>> {
        let connection = self.connection()?;
        connection
            .query_row(
                "
                SELECT id, platform, display_name, root_path, created_at, last_opened_at
                FROM wikis
                WHERE platform = ?1 AND root_path = ?2
                ",
                params![platform.as_str(), root_path.display().to_string()],
                row_to_record,
            )
            .optional()
            .map_err(|error| error.to_string())
    }

    fn record_id_for_path(&self, platform: PlatformMode, root_path: &Path) -> AppResult<String> {
        self.find_record_by_path(platform, root_path)?
            .map(|record| record.id)
            .ok_or_else(|| "Wiki record was not persisted".to_string())
    }

    fn list_records(&self, platform: PlatformMode) -> AppResult<Vec<WikiRecord>> {
        let connection = self.connection()?;
        let mut statement = connection
            .prepare(
                "
                SELECT id, platform, display_name, root_path, created_at, last_opened_at
                FROM wikis
                WHERE platform = ?1
                ORDER BY last_opened_at DESC
                ",
            )
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map(params![platform.as_str()], row_to_record)
            .map_err(|error| error.to_string())?;
        let records = rows
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        Ok(records)
    }

    fn recent_desktop_wikis(&self) -> AppResult<Vec<WikiSummary>> {
        let mut seen = HashSet::new();
        let mut records = Vec::new();

        for record in self.list_records(PlatformMode::Desktop)? {
            if !record.root_path.exists() {
                continue;
            }
            let key = record.root_path.display().to_string();
            if seen.insert(key) {
                records.push(record.to_summary());
            }
            if records.len() == DESKTOP_RECENTS_LIMIT {
                break;
            }
        }

        Ok(records)
    }

    fn mobile_wiki_summaries(&self) -> AppResult<Vec<WikiSummary>> {
        self.list_records(PlatformMode::Mobile)
            .map(|records| records.into_iter().map(WikiRecord::to_summary).collect())
    }

    fn current_wiki_summary(&self) -> AppResult<Option<WikiSummary>> {
        let Some(active_wiki_id) = &self.active_wiki_id else {
            return Ok(None);
        };
        self.find_record_by_id(active_wiki_id)
            .map(|record| record.map(|record| record.to_summary()))
    }

    fn active_store(&self) -> AppResult<&WikiStore> {
        self.active_store
            .as_ref()
            .ok_or_else(|| "No wiki is currently open".to_string())
    }

    fn active_store_mut(&mut self) -> AppResult<&mut WikiStore> {
        self.active_store
            .as_mut()
            .ok_or_else(|| "No wiki is currently open".to_string())
    }
}

impl WikiRecord {
    fn to_summary(self) -> WikiSummary {
        WikiSummary {
            id: self.id,
            display_name: self.display_name,
            root_path: self.root_path.display().to_string(),
            platform: self.platform.as_str().to_string(),
        }
    }
}

impl WikiStore {
    fn wiki_root(&self) -> &Path {
        self.root_dir.as_path()
    }

    fn new(root_dir: PathBuf) -> AppResult<Self> {
        let tiddlers_dir = root_dir.join(TIDDLERS_DIR);
        fs::create_dir_all(&tiddlers_dir).map_err(|error| error.to_string())?;
        ensure_wiki_info(&root_dir)?;

        let mut store = Self {
            root_dir,
            tiddlers_dir,
            tiddlers: BTreeMap::new(),
        };
        store.reload()?;
        if store.tiddlers.is_empty() {
            store.seed_defaults()?;
        } else {
            store.ensure_required_system_tiddlers()?;
        }
        Ok(store)
    }

    fn reload(&mut self) -> AppResult<()> {
        let mut loaded = BTreeMap::new();
        for entry in WalkDir::new(&self.tiddlers_dir)
            .into_iter()
            .filter_map(Result::ok)
            .filter(|entry| entry.file_type().is_file())
        {
            let path = entry.into_path();
            if path.extension().and_then(|ext| ext.to_str()) != Some("tid") {
                continue;
            }
            let fields = read_tid_file(&path)?;
            let Some(title) = fields.get("title").cloned() else {
                continue;
            };
            loaded.insert(title, StoredTiddler { fields, path });
        }
        self.tiddlers = loaded;
        Ok(())
    }

    /// Rescan `tiddlers/` from disk so sync-from-server sees external edits.
    fn reload_from_disk(&mut self) -> AppResult<()> {
        self.reload()
    }

    fn seed_defaults(&mut self) -> AppResult<()> {
        self.save_tiddler(
            "GettingStarted",
            btree_map([
                ("title", "GettingStarted"),
                (
                    "text",
                    "Welcome to your local TiddlyWiki.\n\nChanges are persisted in the selected wiki folder.",
                ),
                ("tags", ""),
                ("type", "text/vnd.tiddlywiki"),
            ]),
        )?;
        self.ensure_required_system_tiddlers()
    }

    fn ensure_required_system_tiddlers(&mut self) -> AppResult<()> {
        if !self.tiddlers.contains_key("$:/DefaultTiddlers") {
            self.save_tiddler(
                "$:/DefaultTiddlers",
                btree_map([("title", "$:/DefaultTiddlers"), ("text", "[[GettingStarted]]")]),
            )?;
        }
        if !self.tiddlers.contains_key("$:/StoryList") {
            self.save_tiddler(
                "$:/StoryList",
                btree_map([("title", "$:/StoryList"), ("list", "[[GettingStarted]]")]),
            )?;
        }
        if !self.tiddlers.contains_key("$:/HistoryList") {
            self.save_tiddler(
                "$:/HistoryList",
                btree_map([("title", "$:/HistoryList"), ("text", "")]),
            )?;
        }
        if !self.tiddlers.contains_key("$:/SiteTitle") {
            let site_title = self
                .root_dir
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("Local TiddlyWiki");
            self.save_tiddler(
                "$:/SiteTitle",
                btree_map([("title", "$:/SiteTitle"), ("text", site_title)]),
            )?;
        }
        Ok(())
    }

    fn get_skinny_tiddlers(&self) -> Vec<TwFields> {
        self.tiddlers
            .values()
            .map(|stored| {
                let mut fields = stored.fields.clone();
                fields.remove("text");
                fields.insert("bag".to_string(), DEFAULT_BAG.to_string());
                fields
            })
            .collect()
    }

    fn get_tiddler(&self, title: &str) -> AppResult<TwFields> {
        let Some(stored) = self.tiddlers.get(title) else {
            return Err(format!("Tiddler not found: {title}"));
        };
        let mut fields = stored.fields.clone();
        fields.insert("bag".to_string(), DEFAULT_BAG.to_string());
        Ok(fields)
    }

    fn save_tiddler(&mut self, title: &str, mut incoming_fields: TwFields) -> AppResult<TwPutTiddlerResult> {
        let now = tw_timestamp_now();
        let existing = self.tiddlers.get(title).cloned();
        let next_revision = existing
            .as_ref()
            .and_then(|stored| stored.fields.get("revision"))
            .and_then(|revision| revision.parse::<u64>().ok())
            .unwrap_or(0)
            + 1;

        incoming_fields.insert("title".to_string(), title.to_string());
        incoming_fields.remove("bag");
        incoming_fields.insert("revision".to_string(), next_revision.to_string());
        incoming_fields
            .entry("type".to_string())
            .or_insert_with(|| "text/vnd.tiddlywiki".to_string());
        incoming_fields.insert("modified".to_string(), now.clone());
        incoming_fields
            .entry("created".to_string())
            .or_insert_with(|| {
                existing
                    .as_ref()
                    .and_then(|stored| stored.fields.get("created").cloned())
                    .unwrap_or_else(|| now.clone())
            });

        let path = existing
            .as_ref()
            .map(|stored| stored.path.clone())
            .unwrap_or_else(|| self.allocate_tid_path(title));
        let saved_path = path
            .canonicalize()
            .map(|canonical| canonical.display().to_string())
            .unwrap_or_else(|_| path.display().to_string());
        write_tid_file(&path, &incoming_fields)?;

        // Always visible in `tauri dev` / terminal stderr (independent of log plugin filters).
        eprintln!("[tiddly] saved tiddler {:?} -> {}", title, saved_path);
        info!("saved tiddler {:?} -> {}", title, saved_path);

        self.tiddlers.insert(
            title.to_string(),
            StoredTiddler {
                fields: incoming_fields,
                path,
            },
        );

        Ok(TwPutTiddlerResult {
            bag: DEFAULT_BAG.to_string(),
            revision: next_revision.to_string(),
            saved_path,
        })
    }

    fn delete_tiddler(&mut self, title: &str) -> AppResult<()> {
        let Some(stored) = self.tiddlers.remove(title) else {
            return Ok(());
        };
        if stored.path.exists() {
            fs::remove_file(&stored.path).map_err(|error| error.to_string())?;
        }
        remove_empty_dirs_up_to(stored.path.parent(), &self.tiddlers_dir)?;
        Ok(())
    }

    fn allocate_tid_path(&self, title: &str) -> PathBuf {
        let base_name = sanitize_title_for_path(title);
        let mut counter = 0_u32;
        let in_use: HashSet<PathBuf> = self
            .tiddlers
            .values()
            .map(|stored| stored.path.clone())
            .collect();

        loop {
            let suffix = if counter == 0 {
                String::new()
            } else {
                format!("_{counter}")
            };
            let candidate = self.tiddlers_dir.join(format!("{base_name}{suffix}.tid"));
            if !candidate.exists() && !in_use.contains(&candidate) {
                return candidate;
            }
            counter += 1;
        }
    }
}

#[tauri::command]
fn get_startup_state(state: State<'_, SharedAppState>) -> AppResult<StartupState> {
    let core = state.core.lock().map_err(|error| error.to_string())?;
    core.startup_state()
}

#[cfg_attr(not(feature = "tauri-test-addon"), tauri::command)]
async fn open_desktop_wiki(
    app: tauri::AppHandle,
    state: State<'_, SharedAppState>,
) -> AppResult<StartupState> {
    let (sender, mut receiver) = channel(1);
    app.dialog().file().pick_folder(move |folder| {
        let _ = sender.try_send(folder);
    });

    let Some(folder) = receiver.recv().await.flatten() else {
        let core = state.core.lock().map_err(|error| error.to_string())?;
        return core.startup_state();
    };
    let path = folder
        .into_path()
        .map_err(|error| error.to_string())?;
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    core.open_desktop_path(path)
}

#[cfg(feature = "tauri-test-addon")]
#[tauri::command]
#[tauri_test::command]
fn test_open_desktop_path(path: String, state: State<'_, SharedAppState>) -> AppResult<StartupState> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    core.open_desktop_path(PathBuf::from(path))
}

#[cfg(feature = "tauri-test-addon")]
#[tauri::command]
#[tauri_test::command]
fn test_reset_state() {
    tauri_test::state::clear();
    tauri_test::init_state(init_tauri_test_state());
}

#[tauri::command]
fn open_recent_wiki(id: String, state: State<'_, SharedAppState>) -> AppResult<StartupState> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    core.open_recent_wiki(&id)
}

#[tauri::command]
fn list_mobile_wikis(state: State<'_, SharedAppState>) -> AppResult<Vec<WikiSummary>> {
    let core = state.core.lock().map_err(|error| error.to_string())?;
    core.list_mobile_wikis()
}

#[tauri::command]
fn create_mobile_wiki(name: String, state: State<'_, SharedAppState>) -> AppResult<StartupState> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    core.create_mobile_wiki(&name)
}

#[tauri::command]
fn switch_wiki(id: String, state: State<'_, SharedAppState>) -> AppResult<StartupState> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    core.switch_wiki(&id)
}

/// Fails when no wiki folder is open so the sync adaptor does not report `isReady` and queue saves
/// that would only error with "No wiki is currently open".
#[tauri::command]
fn tw_get_status(state: State<'_, SharedAppState>) -> AppResult<TwStatus> {
    let core = state.core.lock().map_err(|error| error.to_string())?;
    let store = core.active_store()?;
    let wiki_root_path = Some(
        store
            .wiki_root()
            .canonicalize()
            .map(|path| path.display().to_string())
            .unwrap_or_else(|_| store.wiki_root().display().to_string()),
    );
    Ok(TwStatus {
        username: "local".to_string(),
        anonymous: false,
        read_only: false,
        space: TwSpace {
            recipe: DEFAULT_RECIPE.to_string(),
        },
        wiki_root_path,
    })
}

/// Always rescans `tiddlers/` from disk first so new or edited `.tid` files on disk are visible.
#[tauri::command]
fn tw_get_skinny_tiddlers(state: State<'_, SharedAppState>) -> AppResult<Vec<TwFields>> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let store = core.active_store_mut()?;
    store.reload_from_disk()?;
    Ok(store.get_skinny_tiddlers())
}

#[tauri::command]
fn tw_reload_wiki_store(state: State<'_, SharedAppState>) -> AppResult<()> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    core.reload_active_wiki_from_disk()
}

#[tauri::command]
fn tw_get_tiddler(title: String, state: State<'_, SharedAppState>) -> AppResult<TwFields> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let store = core.active_store_mut()?;
    match store.get_tiddler(&title) {
        Ok(fields) => Ok(fields),
        Err(_) => {
            store.reload_from_disk()?;
            store.get_tiddler(&title)
        }
    }
}

#[tauri::command]
#[tauri_test::command]
fn tw_put_tiddler(
    title: String,
    fields: TwFields,
    state: State<'_, SharedAppState>,
) -> AppResult<TwPutTiddlerResult> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    core.active_store_mut()?.save_tiddler(&title, fields)
}

#[cfg(feature = "tauri-test-addon")]
#[napi_derive::napi]
pub async fn invoke(cmd: String, args: serde_json::Value) -> napi::Result<serde_json::Value> {
    ensure_tauri_test_state().map_err(napi::Error::from_reason)?;
    tauri_test::invoke::<TauriTestAddon>(cmd, args).map_err(napi::Error::from_reason)
}

#[tauri::command]
fn tw_delete_tiddler(title: String, state: State<'_, SharedAppState>) -> AppResult<()> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    core.active_store_mut()?.delete_tiddler(&title)
}

#[cfg(not(feature = "tauri-test-addon"))]
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if std::env::var_os("RUST_LOG").is_none() {
        // Quieter winit/tao on macOS (drops `window_delegate` trace-style noise by default).
        std::env::set_var(
            "RUST_LOG",
            "info,winit=warn,winit::platform_impl=warn,tao=warn,tauri=info,tiddly_lib=info",
        );
    }

    let platform = current_platform();
    tauri::Builder::default()
        .setup(move |app| {
            let data_root = resolve_app_data_root(app)?;
            app.manage(SharedAppState {
                core: Mutex::new(AppCore::new(data_root, platform).map_err(std::io::Error::other)?),
            });
            if platform == PlatformMode::Desktop {
                let menu = build_desktop_menu(app)?;
                app.set_menu(menu)?;
            }
            Ok(())
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(LevelFilter::Info)
                .filter(|metadata| {
                    let target = metadata.target();
                    !target.contains("window_delegate")
                })
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        .on_menu_event(|app, event| {
            if event.id().as_ref() != OPEN_WIKI_MENU_ID {
                return;
            }
            let app_handle = app.clone();
            app.dialog().file().pick_folder(move |folder| {
                let Some(folder) = folder else {
                    return;
                };
                let Ok(path) = folder.into_path() else {
                    return;
                };

                if let Ok(state) = open_desktop_path_from_menu(&app_handle, path) {
                    let _ = app_handle.emit(APP_STATE_CHANGED_EVENT, state);
                }
            });
        })
        .invoke_handler(tauri::generate_handler![
            get_startup_state,
            open_desktop_wiki,
            open_recent_wiki,
            list_mobile_wikis,
            create_mobile_wiki,
            switch_wiki,
            tw_get_status,
            tw_get_skinny_tiddlers,
            tw_reload_wiki_store,
            tw_get_tiddler,
            tw_put_tiddler,
            tw_delete_tiddler
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

fn open_desktop_path_from_menu<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    path: PathBuf,
) -> AppResult<StartupState> {
    let state = app.state::<SharedAppState>();
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    core.open_desktop_path(path)
}

fn build_desktop_menu<R: tauri::Runtime, M: Manager<R>>(manager: &M) -> tauri::Result<tauri::menu::Menu<R>> {
    let selection_expand = MenuItem::with_id(
        manager,
        "selection-expand",
        "Expand Selection",
        false,
        None::<&str>,
    )?;
    let selection_shrink = MenuItem::with_id(
        manager,
        "selection-shrink",
        "Shrink Selection",
        false,
        None::<&str>,
    )?;
    let go_back = MenuItem::with_id(manager, "go-back", "Back", false, None::<&str>)?;
    let go_forward = MenuItem::with_id(manager, "go-forward", "Forward", false, None::<&str>)?;
    let go_to_folder = MenuItem::with_id(
        manager,
        "go-to-folder",
        "Enclosing Folder",
        false,
        None::<&str>,
    )?;

    let app_menu = SubmenuBuilder::new(manager, "tiddly")
        .about(Some(AboutMetadata::default()))
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;
    let file_menu = SubmenuBuilder::new(manager, "File")
        .text(OPEN_WIKI_MENU_ID, "Open...")
        .separator()
        .close_window()
        .build()?;
    let edit_menu = SubmenuBuilder::new(manager, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .separator()
        .select_all()
        .build()?;
    let selection_menu = SubmenuBuilder::new(manager, "Selection")
        .item(&selection_expand)
        .item(&selection_shrink)
        .separator()
        .select_all()
        .build()?;
    let view_menu = SubmenuBuilder::new(manager, "View")
        .fullscreen()
        .build()?;
    let go_menu = SubmenuBuilder::new(manager, "Go")
        .item(&go_back)
        .item(&go_forward)
        .separator()
        .item(&go_to_folder)
        .build()?;
    let window_menu = SubmenuBuilder::new(manager, "Window")
        .minimize()
        .maximize()
        .separator()
        .close_window()
        .separator()
        .fullscreen()
        .build()?;
    let help_menu = SubmenuBuilder::new(manager, "Help")
        .about_with_text("About tiddly", Some(AboutMetadata::default()))
        .build()?;
    MenuBuilder::new(manager)
        .item(&app_menu)
        .item(&file_menu)
        .item(&edit_menu)
        .item(&selection_menu)
        .item(&view_menu)
        .item(&go_menu)
        .item(&window_menu)
        .item(&help_menu)
        .build()
}

fn resolve_app_data_root<R: tauri::Runtime, M: Manager<R>>(manager: &M) -> tauri::Result<PathBuf> {
    manager.path().app_data_dir()
}

fn ensure_wiki_info(root_dir: &Path) -> AppResult<()> {
    let wiki_info_path = root_dir.join("tiddlywiki.info");
    if wiki_info_path.exists() {
        return Ok(());
    }
    let contents = serde_json::to_string_pretty(&serde_json::json!({
        "description": "Local wiki data",
        "plugins": [],
        "themes": ["tiddlywiki/vanilla", "tiddlywiki/snowwhite"]
    }))
    .map_err(|error| error.to_string())?;
    fs::create_dir_all(root_dir).map_err(|error| error.to_string())?;
    fs::write(wiki_info_path, format!("{contents}\n")).map_err(|error| error.to_string())
}

fn read_tid_file(path: &Path) -> AppResult<TwFields> {
    let contents = fs::read_to_string(path).map_err(|error| error.to_string())?;
    let normalized = contents.replace("\r\n", "\n");
    let (header_text, body) = match normalized.split_once("\n\n") {
        Some((headers, text)) => (headers, text),
        None => (normalized.as_str(), ""),
    };

    let mut fields = BTreeMap::new();
    for line in header_text.lines() {
        if line.trim().is_empty() {
            continue;
        }
        if let Some((name, value)) = line.split_once(':') {
            let value = value.strip_prefix(' ').unwrap_or(value);
            fields.insert(name.to_string(), value.to_string());
        }
    }
    fields.insert("text".to_string(), body.to_string());
    Ok(fields)
}

fn write_tid_file(path: &Path, fields: &TwFields) -> AppResult<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }

    let mut lines = Vec::new();
    if let Some(title) = fields.get("title") {
        lines.push(format!("title: {title}"));
    }
    for (name, value) in fields {
        if name == "title" || name == "text" || name == "bag" {
            continue;
        }
        lines.push(format!("{name}: {value}"));
    }
    let text = fields.get("text").cloned().unwrap_or_default();
    let mut output = lines.join("\n");
    output.push_str("\n\n");
    output.push_str(&text);

    fs::write(path, output).map_err(|error| error.to_string())
}

fn remove_empty_dirs_up_to(start: Option<&Path>, stop_at: &Path) -> AppResult<()> {
    let mut current = start.map(Path::to_path_buf);
    while let Some(dir) = current {
        if dir == stop_at || dir == stop_at.parent().unwrap_or(stop_at) {
            break;
        }
        let is_empty = fs::read_dir(&dir)
            .map_err(|error| error.to_string())?
            .next()
            .is_none();
        if !is_empty {
            break;
        }
        fs::remove_dir(&dir).map_err(|error| error.to_string())?;
        current = dir.parent().map(Path::to_path_buf);
    }
    Ok(())
}

fn sanitize_title_for_path(title: &str) -> String {
    let mut sanitized = title.replace(['/', '\\'], "_");
    sanitized = sanitized
        .chars()
        .map(|character| match character {
            '<' | '>' | '~' | ':' | '"' | '|' | '?' | '*' | '^' => '_',
            control if control.is_control() => '_',
            other => other,
        })
        .collect::<String>();

    if is_windows_reserved_name(&sanitized) {
        sanitized = format!("_{sanitized}_");
    }

    let leading_spaces = sanitized.chars().take_while(|character| *character == ' ').count();
    if leading_spaces > 0 {
        sanitized.replace_range(..leading_spaces, &"_".repeat(leading_spaces));
    }

    while sanitized.starts_with('.') {
        sanitized.replace_range(..1, "_");
    }

    while sanitized.ends_with(['.', ' ']) {
        sanitized.pop();
        sanitized.push('_');
    }

    if sanitized.len() > 200 {
        sanitized.truncate(200);
    }

    if sanitized.is_empty() || sanitized.chars().all(|character| character == '_') {
        sanitized = title
            .chars()
            .map(|character| character as u32)
            .map(|code| code.to_string())
            .collect::<Vec<_>>()
            .join("-");
    }

    sanitized
}

fn is_windows_reserved_name(candidate: &str) -> bool {
    matches!(
        candidate.to_ascii_lowercase().as_str(),
        "con"
            | "prn"
            | "aux"
            | "nul"
            | "com1"
            | "com2"
            | "com3"
            | "com4"
            | "com5"
            | "com6"
            | "com7"
            | "com8"
            | "com9"
            | "lpt1"
            | "lpt2"
            | "lpt3"
            | "lpt4"
            | "lpt5"
            | "lpt6"
            | "lpt7"
            | "lpt8"
            | "lpt9"
    )
}

fn allocate_slug(parent_dir: &Path, name: &str) -> String {
    let base = slugify(name);
    let mut counter = 0_u32;
    loop {
        let slug = if counter == 0 {
            base.clone()
        } else {
            format!("{base}-{counter}")
        };
        if !parent_dir.join(&slug).exists() {
            return slug;
        }
        counter += 1;
    }
}

fn slugify(value: &str) -> String {
    let mut slug = String::new();
    let mut previous_was_dash = false;

    for character in value.chars() {
        if character.is_ascii_alphanumeric() {
            slug.push(character.to_ascii_lowercase());
            previous_was_dash = false;
        } else if !previous_was_dash {
            slug.push('-');
            previous_was_dash = true;
        }
    }

    let trimmed = slug.trim_matches('-');
    if trimmed.is_empty() {
        "wiki".to_string()
    } else {
        trimmed.to_string()
    }
}

fn make_record_id(prefix: &str) -> String {
    format!("{prefix}-{}", tw_timestamp_now())
}

fn row_to_record(row: &rusqlite::Row<'_>) -> rusqlite::Result<WikiRecord> {
    let platform = match row.get::<_, String>(1)?.as_str() {
        "desktop" => PlatformMode::Desktop,
        "mobile" => PlatformMode::Mobile,
        _ => PlatformMode::Desktop,
    };
    Ok(WikiRecord {
        id: row.get(0)?,
        platform,
        display_name: row.get(2)?,
        root_path: PathBuf::from(row.get::<_, String>(3)?),
        created_at: row.get(4)?,
        last_opened_at: row.get(5)?,
    })
}

fn tw_timestamp_now() -> String {
    Utc::now().format("%Y%m%d%H%M%S%3f").to_string()
}

fn current_platform() -> PlatformMode {
    #[cfg(mobile)]
    {
        PlatformMode::Mobile
    }
    #[cfg(not(mobile))]
    {
        PlatformMode::Desktop
    }
}

fn btree_map<const N: usize>(pairs: [(&str, &str); N]) -> TwFields {
    pairs
        .into_iter()
        .map(|(name, value)| (name.to_string(), value.to_string()))
        .collect()
}
