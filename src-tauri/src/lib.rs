use std::{
    collections::{btree_map::Entry, BTreeMap, HashSet},
    fs,
    fmt::Write as _,
    path::{Path, PathBuf},
    sync::Mutex,
};

use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use log::{info, LevelFilter};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{
    async_runtime::channel,
    menu::{AboutMetadata, CheckMenuItem, MenuBuilder, MenuItem, MenuItemKind, SubmenuBuilder},
    Emitter, Manager, State, WebviewWindow,
};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use walkdir::WalkDir;

mod rag;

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
const OPEN_WIKI_NEW_WINDOW_MENU_ID: &str = "file-open-wiki-new-window";
/// Default Tauri window label from `tauri.conf.json` / per-window wiki routing.
const DEFAULT_DESKTOP_WINDOW_LABEL: &str = "main";
const MOBILE_SESSION_WINDOW_LABEL: &str = "__mobile_session__";
const VIEW_TOGGLE_THEME_MENU_ID: &str = "view-toggle-theme";
const TOGGLE_THEME_EVENT: &str = "toggle-theme";
const WINDOW_RELOAD_MENU_ID: &str = "window-reload";
const FILE_REINDEX_SEARCH_MENU_ID: &str = "file-reindex-search";
const FILE_EXPORT_WIKIS_MENU_ID: &str = "file-export-wikis";
const OPEN_EXPORT_WIKI_EVENT: &str = "open-export-wiki";
const FILE_SETTINGS_MENU_ID: &str = "file-settings";
const OPEN_SETTINGS_EVENT: &str = "open-settings";
/// macOS: Go → Recent… — emits recent desktop wikis to the focused window for in-app picker.
#[cfg(target_os = "macos")]
const GO_RECENT_WIKIS_MENU_ID: &str = "go-recent-wikis";
#[cfg(target_os = "macos")]
const OPEN_RECENT_WIKIS_PICKER_EVENT: &str = "open-recent-wikis";
/// macOS: File → New Window — blank window (onboarding until user opens a wiki).
#[cfg(target_os = "macos")]
const FILE_NEW_WINDOW_MENU_ID: &str = "file-new-window";

pub type TwFields = BTreeMap<String, String>;

type AppResult<T> = Result<T, String>;

struct SharedAppState {
    core: Mutex<AppCore>,
    theme_enabled: Mutex<bool>,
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
        theme_enabled: Mutex::new(true),
    }
}

#[cfg(feature = "tauri-test-addon")]
#[tauri_test::dispatch(commands = [test_open_desktop_path, test_reset_state, test_tw_put_tiddler])]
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
    /// Open wiki stores keyed by wiki id (shared when multiple windows show the same wiki).
    wiki_stores: BTreeMap<String, WikiStore>,
    /// Invoking window label (desktop) or session key (mobile) → wiki id.
    window_wiki: BTreeMap<String, String>,
    /// Window/session -> selected main wiki root for subwiki scope.
    window_main_root: BTreeMap<String, PathBuf>,
    /// Window/session -> active subwiki id (if any).
    window_active_subwiki: BTreeMap<String, String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SubwikiRecord {
    id: String,
    name: String,
    path: String,
    created_at: String,
    last_opened_at: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SubwikiListResponse {
    main_root_path: String,
    active_subwiki_id: Option<String>,
    subwikis: Vec<SubwikiRecord>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportWikiSpec {
    id: String,
    name: String,
    path: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportSubwikiResponse {
    exported: Vec<ExportWikiSpec>,
    output_dir: String,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
enum ExportMode {
    Static,
    SingleHtml,
}

#[derive(Clone, Copy, Debug, Deserialize)]
enum ExportTheme {
    #[serde(rename = "tiddly-theme")]
    TiddlyTheme,
    #[serde(rename = "vanilla")]
    Vanilla,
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

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SemanticSearchResult {
    title: String,
    score: f64,
    snippet: String,
    match_kinds: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SemanticSearchResponse {
    results: Vec<SemanticSearchResult>,
    debug: Option<SemanticSearchDebug>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SemanticSearchDebug {
    query: String,
    query_token_count: usize,
    docs_considered: usize,
    sparse_candidates: usize,
    dense_candidates: usize,
    fused_candidates: usize,
    graph_nodes: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RagIndexStatus {
    ready: bool,
    docs_indexed: usize,
    chunks_indexed: usize,
    last_indexed_at: String,
    mode: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RagReindexResponse {
    status: String,
}

impl AppCore {
    pub fn new(data_root: PathBuf, platform: PlatformMode) -> AppResult<Self> {
        fs::create_dir_all(&data_root).map_err(|error| error.to_string())?;

        let mut core = Self {
            platform,
            db_path: data_root.join(DB_FILENAME),
            mobile_wikis_dir: data_root.join(MOBILE_WIKIS_DIR),
            wiki_stores: BTreeMap::new(),
            window_wiki: BTreeMap::new(),
            window_main_root: BTreeMap::new(),
            window_active_subwiki: BTreeMap::new(),
        };
        core.initialize()?;
        Ok(core)
    }

    fn wiki_window_key<'a>(&self, webview_label: &'a str) -> &'a str {
        match self.platform {
            PlatformMode::Mobile => MOBILE_SESSION_WINDOW_LABEL,
            PlatformMode::Desktop => webview_label,
        }
    }

    fn default_session_window(&self) -> &'static str {
        match self.platform {
            PlatformMode::Desktop => DEFAULT_DESKTOP_WINDOW_LABEL,
            PlatformMode::Mobile => MOBILE_SESSION_WINDOW_LABEL,
        }
    }

    pub fn startup_state(&self) -> AppResult<StartupState> {
        self.startup_state_for_window(self.default_session_window())
    }

    fn startup_state_for_window(&self, webview_label: &str) -> AppResult<StartupState> {
        let window = self.wiki_window_key(webview_label);
        let onboarding =
            self.platform == PlatformMode::Desktop && !self.window_wiki.contains_key(window);
        let current_wiki = if let Some(id) = self.window_wiki.get(window) {
            self.find_record_by_id(id)?.map(|r| r.to_summary())
        } else {
            None
        };
        Ok(StartupState {
            platform: self.platform.as_str().to_string(),
            onboarding,
            current_wiki,
            recent_wikis: self.recent_desktop_wikis()?,
            mobile_wikis: self.mobile_wiki_summaries()?,
        })
    }

    pub(crate) fn prepare_desktop_wiki_at_path(&mut self, path: PathBuf) -> AppResult<String> {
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
        self.record_id_for_path(self.platform, &canonical_path)
    }

    pub fn open_desktop_path(&mut self, path: PathBuf) -> AppResult<StartupState> {
        self.open_desktop_path_for_window(path, DEFAULT_DESKTOP_WINDOW_LABEL)
    }

    pub fn open_desktop_path_for_window(&mut self, path: PathBuf, webview_label: &str) -> AppResult<StartupState> {
        let wiki_id = self.prepare_desktop_wiki_at_path(path)?;
        self.open_wiki_by_id_and_platform_for_window(&wiki_id, PlatformMode::Desktop, webview_label)?;
        self.startup_state_for_window(webview_label)
    }

    pub fn open_recent_wiki(&mut self, id: &str) -> AppResult<StartupState> {
        self.open_recent_wiki_for_window(id, DEFAULT_DESKTOP_WINDOW_LABEL)
    }

    pub fn open_recent_wiki_for_window(&mut self, id: &str, webview_label: &str) -> AppResult<StartupState> {
        self.open_wiki_by_id_and_platform_for_window(id, PlatformMode::Desktop, webview_label)?;
        self.startup_state_for_window(webview_label)
    }

    pub fn list_mobile_wikis(&self) -> AppResult<Vec<WikiSummary>> {
        self.mobile_wiki_summaries()
    }

    pub fn create_mobile_wiki(&mut self, name: &str) -> AppResult<StartupState> {
        self.create_mobile_wiki_for_window(name, DEFAULT_DESKTOP_WINDOW_LABEL)
    }

    pub fn create_mobile_wiki_for_window(&mut self, name: &str, webview_label: &str) -> AppResult<StartupState> {
        if self.platform != PlatformMode::Mobile {
            return Err("Mobile wiki creation is only available on mobile".to_string());
        }

        let record = self.create_mobile_wiki_record(name)?;
        self.open_record_for_window(record, webview_label)?;
        self.startup_state_for_window(webview_label)
    }

    pub fn switch_wiki(&mut self, id: &str) -> AppResult<StartupState> {
        self.switch_wiki_for_window(id, self.default_session_window())
    }

    pub fn switch_wiki_for_window(&mut self, id: &str, webview_label: &str) -> AppResult<StartupState> {
        let record = self.find_record_by_id(id)?.ok_or_else(|| format!("Wiki not found: {id}"))?;
        if record.platform != self.platform {
            return Err("Wiki does not match the current platform".to_string());
        }
        self.open_record_for_window(record, webview_label)?;
        self.startup_state_for_window(webview_label)
    }

    pub fn detach_window_binding(&mut self, webview_label: &str) {
        if self.platform != PlatformMode::Desktop {
            return;
        }
        let key = self.wiki_window_key(webview_label);
        self.window_wiki.remove(key);
        self.window_main_root.remove(key);
        self.window_active_subwiki.remove(key);
    }

    fn current_main_root_for_window(&self, webview_label: &str) -> AppResult<PathBuf> {
        let key = self.wiki_window_key(webview_label);
        self.window_main_root
            .get(key)
            .cloned()
            .ok_or_else(|| "No main wiki is currently open".to_string())
    }

    fn current_subwiki_id_for_window(&self, webview_label: &str) -> Option<String> {
        let key = self.wiki_window_key(webview_label);
        self.window_active_subwiki.get(key).cloned()
    }

    fn read_subwikis_for_main_root(main_root: &Path) -> AppResult<Vec<SubwikiRecord>> {
        let info = read_wiki_info_value(main_root)?;
        let arr = info
            .get("tiddly")
            .and_then(|v| v.get("subwikis"))
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let mut out = Vec::new();
        for raw in arr {
            if let Ok(record) = serde_json::from_value::<SubwikiRecord>(raw) {
                out.push(record);
            }
        }
        Ok(out)
    }

    fn write_subwikis_for_main_root(main_root: &Path, subwikis: &[SubwikiRecord]) -> AppResult<()> {
        let mut info = read_wiki_info_value(main_root)?;
        if !info.is_object() {
            info = Value::Object(Default::default());
        }
        let obj = info
            .as_object_mut()
            .ok_or_else(|| "Invalid tiddlywiki.info JSON object".to_string())?;
        let tiddly = obj
            .entry("tiddly")
            .or_insert_with(|| Value::Object(Default::default()));
        if !tiddly.is_object() {
            *tiddly = Value::Object(Default::default());
        }
        let tiddly_obj = tiddly
            .as_object_mut()
            .ok_or_else(|| "Invalid tiddly section in tiddlywiki.info".to_string())?;
        tiddly_obj.insert(
            "subwikis".to_string(),
            serde_json::to_value(subwikis).map_err(|error| error.to_string())?,
        );
        write_wiki_info_value(main_root, &info)
    }

    fn subwiki_list_for_window(&self, webview_label: &str) -> AppResult<SubwikiListResponse> {
        let main_root = self.current_main_root_for_window(webview_label)?;
        let subwikis = Self::read_subwikis_for_main_root(&main_root)?;
        Ok(SubwikiListResponse {
            main_root_path: main_root.display().to_string(),
            active_subwiki_id: self.current_subwiki_id_for_window(webview_label),
            subwikis,
        })
    }

    fn subwiki_add_for_window(&mut self, webview_label: &str, path: PathBuf, name: &str) -> AppResult<SubwikiRecord> {
        let main_root = self.current_main_root_for_window(webview_label)?;
        let canonical_main = fs::canonicalize(&main_root).map_err(|error| error.to_string())?;
        fs::create_dir_all(&path).map_err(|error| error.to_string())?;
        let canonical_sub = fs::canonicalize(&path).map_err(|error| error.to_string())?;
        if !canonical_sub.starts_with(&canonical_main) {
            return Err("Subwiki folder must be under the current main wiki root".to_string());
        }
        let rel = canonical_sub
            .strip_prefix(&canonical_main)
            .map_err(|error| error.to_string())?
            .to_path_buf();
        let rel_string = rel.display().to_string();
        let trimmed_name = name.trim();
        if trimmed_name.is_empty() {
            return Err("Subwiki name cannot be empty".to_string());
        }
        let mut subwikis = Self::read_subwikis_for_main_root(&main_root)?;
        if subwikis.iter().any(|s| s.path == rel_string) {
            return Err("This folder is already configured as a subwiki".to_string());
        }
        let now = tw_timestamp_now();
        let created = SubwikiRecord {
            id: make_record_id("subwiki"),
            name: trimmed_name.to_string(),
            path: rel_string,
            created_at: now.clone(),
            last_opened_at: now,
        };
        subwikis.push(created.clone());
        Self::write_subwikis_for_main_root(&main_root, &subwikis)?;
        let _ = WikiStore::new(canonical_sub)?;
        Ok(created)
    }

    fn subwiki_rename_for_window(&mut self, webview_label: &str, id: &str, name: &str) -> AppResult<SubwikiRecord> {
        let main_root = self.current_main_root_for_window(webview_label)?;
        let mut subwikis = Self::read_subwikis_for_main_root(&main_root)?;
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("Subwiki name cannot be empty".to_string());
        }
        let Some(index) = subwikis.iter().position(|entry| entry.id == id) else {
            return Err(format!("Subwiki not found: {id}"));
        };
        subwikis[index].name = trimmed.to_string();
        Self::write_subwikis_for_main_root(&main_root, &subwikis)?;
        Ok(subwikis[index].clone())
    }

    fn subwiki_switch_for_window(&mut self, webview_label: &str, id: Option<String>) -> AppResult<()> {
        let window = self.wiki_window_key(webview_label).to_string();
        let main_root = self.current_main_root_for_window(webview_label)?;
        let canonical_main = fs::canonicalize(&main_root).map_err(|error| error.to_string())?;

        if let Some(subwiki_id) = id {
            let mut subwikis = Self::read_subwikis_for_main_root(&main_root)?;
            let Some(index) = subwikis.iter().position(|entry| entry.id == subwiki_id) else {
                return Err("Subwiki not found".to_string());
            };
            let entry_id = subwikis[index].id.clone();
            let entry_path = subwikis[index].path.clone();
            let sub_root = canonical_main.join(&entry_path);
            if !sub_root.exists() {
                return Err("Subwiki folder does not exist".to_string());
            }
            let canonical_sub = fs::canonicalize(&sub_root).map_err(|error| error.to_string())?;
            if !canonical_sub.starts_with(&canonical_main) {
                return Err("Subwiki path escapes main wiki root".to_string());
            }
            let store_id = format!("subwiki:{}:{}", canonical_main.display(), entry_id);
            match self.wiki_stores.entry(store_id.clone()) {
                Entry::Occupied(mut occ) => {
                    occ.get_mut().reload_from_disk()?;
                }
                Entry::Vacant(vac) => {
                    vac.insert(WikiStore::new(canonical_sub)?);
                }
            }
            subwikis[index].last_opened_at = tw_timestamp_now();
            Self::write_subwikis_for_main_root(&main_root, &subwikis)?;
            self.window_wiki.insert(window.clone(), store_id);
            self.window_active_subwiki.insert(window, entry_id);
            return Ok(());
        }

        let record = self
            .find_record_by_path(PlatformMode::Desktop, &canonical_main)?
            .ok_or_else(|| "Main wiki record missing".to_string())?;
        self.open_record_for_window(record, webview_label)?;
        self.window_main_root.insert(window.clone(), canonical_main);
        self.window_active_subwiki.remove(&window);
        Ok(())
    }

    fn subwiki_move_tiddler_for_window(
        &mut self,
        webview_label: &str,
        from_id: Option<String>,
        to_id: Option<String>,
        title: &str,
        new_title: Option<String>,
    ) -> AppResult<()> {
        let main_root = self.current_main_root_for_window(webview_label)?;
        let canonical_main = fs::canonicalize(&main_root).map_err(|error| error.to_string())?;
        let subwikis = Self::read_subwikis_for_main_root(&main_root)?;
        let resolve_root = |id: Option<String>| -> AppResult<PathBuf> {
            if let Some(id) = id {
                let Some(entry) = subwikis.iter().find(|s| s.id == id) else {
                    return Err("Subwiki id not found".to_string());
                };
                let root = fs::canonicalize(canonical_main.join(&entry.path)).map_err(|error| error.to_string())?;
                if !root.starts_with(&canonical_main) {
                    return Err("Subwiki path escapes main wiki root".to_string());
                }
                Ok(root)
            } else {
                Ok(canonical_main.clone())
            }
        };
        let source_root = resolve_root(from_id)?;
        let target_root = resolve_root(to_id)?;
        let mut source_store = WikiStore::new(source_root)?;
        source_store.reload_from_disk()?;
        let mut target_store = WikiStore::new(target_root)?;
        target_store.reload_from_disk()?;
        let fields = source_store.get_tiddler(title)?;
        let target_title = new_title.as_deref().map(str::trim).filter(|s| !s.is_empty()).unwrap_or(title);
        if target_store.get_tiddler(target_title).is_ok() {
            return Err(format!("Target tiddler already exists: {target_title}"));
        }
        let mut moved = fields;
        moved.remove("title");
        target_store.save_tiddler(target_title, moved)?;
        source_store.delete_tiddler(title)?;
        Ok(())
    }

fn subwiki_export_for_window(
        &mut self,
        webview_label: &str,
        output_dir: PathBuf,
        subwiki_ids: Vec<String>,
        mode: ExportMode,
        theme: ExportTheme,
    ) -> AppResult<ExportSubwikiResponse> {
        let main_root = self.current_main_root_for_window(webview_label)?;
        let canonical_main = fs::canonicalize(&main_root).map_err(|error| error.to_string())?;
        fs::create_dir_all(&output_dir).map_err(|error| error.to_string())?;
        let subwikis = Self::read_subwikis_for_main_root(&main_root)?;
        let mut exported = Vec::new();
        let active_subwiki_id = self.current_subwiki_id_for_window(webview_label);
        let selected: HashSet<String> = subwiki_ids.into_iter().collect();

        let main_name = canonical_main
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("main")
            .to_string();
        let main_slug = slugify(&main_name);
        let export_active_main = active_subwiki_id.is_none();
        if export_active_main {
            let export_path = export_wiki_root(&canonical_main, &output_dir, &main_slug, mode, theme)?;
            exported.push(ExportWikiSpec {
                id: "main".to_string(),
                name: main_name.clone(),
                path: export_path.display().to_string(),
            });
        }
        for subwiki in subwikis {
            let is_active = active_subwiki_id.as_deref() == Some(subwiki.id.as_str());
            if !is_active && !selected.contains(&subwiki.id) {
                continue;
            }
            let sub_root = fs::canonicalize(canonical_main.join(&subwiki.path)).map_err(|error| error.to_string())?;
            if !sub_root.starts_with(&canonical_main) {
                continue;
            }
            let wiki_slug = slugify(&subwiki.name);
            let export_path = export_wiki_root(&sub_root, &output_dir, &wiki_slug, mode, theme)?;
            exported.push(ExportWikiSpec {
                id: subwiki.id,
                name: subwiki.name,
                path: export_path.display().to_string(),
            });
        }
        Ok(ExportSubwikiResponse {
            exported,
            output_dir: output_dir.display().to_string(),
        })
    }

    pub fn get_tiddler(&self, title: &str) -> AppResult<TwFields> {
        self.store_for_window_label(self.wiki_window_key(self.default_session_window()))?
            .get_tiddler(title)
    }

    pub fn get_skinny_tiddlers(&self) -> AppResult<Vec<TwFields>> {
        Ok(
            self.store_for_window_label(self.wiki_window_key(self.default_session_window()))?
                .get_skinny_tiddlers(),
        )
    }

    pub fn put_tiddler(&mut self, title: &str, fields: TwFields) -> AppResult<()> {
        let window = self.wiki_window_key(self.default_session_window()).to_string();
        self.store_for_window_label_mut(&window)?
            .save_tiddler(title, fields)
            .map(|_| ())
    }

    pub fn reload_active_wiki_from_disk(&mut self) -> AppResult<()> {
        let window = self.wiki_window_key(self.default_session_window()).to_string();
        self.store_for_window_label_mut(&window)?.reload_from_disk()
    }

    fn initialize(&mut self) -> AppResult<()> {
        self.init_schema()?;
        match self.platform {
            PlatformMode::Desktop => {
                if let Some(record) = self.last_selected_record(PlatformMode::Desktop)? {
                    if record.root_path.exists() {
                        self.open_record_for_window(record, DEFAULT_DESKTOP_WINDOW_LABEL)?;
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
                self.open_record_for_window(record, DEFAULT_DESKTOP_WINDOW_LABEL)?;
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

    fn open_record_for_window(&mut self, mut record: WikiRecord, webview_label: &str) -> AppResult<()> {
        let window = self.wiki_window_key(webview_label).to_string();
        let now = tw_timestamp_now();
        record.last_opened_at = now;
        self.persist_record(&record)?;
        self.set_setting(record.platform.last_wiki_key(), &record.id)?;

        match self.wiki_stores.entry(record.id.clone()) {
            Entry::Occupied(mut occ) => {
                occ.get_mut().reload_from_disk()?;
                let store = occ.get();
                let notes = store.note_snapshot();
                let _ = rag::ensure_index(store.wiki_root(), &notes, &tw_timestamp_now());
            }
            Entry::Vacant(vac) => {
                let store = vac.insert(WikiStore::new(record.root_path.clone())?);
                let notes = store.note_snapshot();
                let _ = rag::ensure_index(store.wiki_root(), &notes, &tw_timestamp_now());
            }
        }
        self.window_wiki.insert(window, record.id);
        self.window_main_root
            .insert(self.wiki_window_key(webview_label).to_string(), record.root_path.clone());
        self.window_active_subwiki
            .remove(self.wiki_window_key(webview_label));
        Ok(())
    }

    fn open_wiki_by_id_and_platform_for_window(
        &mut self,
        id: &str,
        platform: PlatformMode,
        webview_label: &str,
    ) -> AppResult<()> {
        let record = self.find_record_by_id(id)?.ok_or_else(|| format!("Wiki not found: {id}"))?;
        if record.platform != platform {
            return Err("Wiki does not match the current platform".to_string());
        }
        self.open_record_for_window(record, webview_label)
    }

    fn store_for_window_label(&self, window: &str) -> AppResult<&WikiStore> {
        let wiki_id = self
            .window_wiki
            .get(window)
            .ok_or_else(|| "No wiki is currently open".to_string())?;
        self.wiki_stores
            .get(wiki_id)
            .ok_or_else(|| "Wiki store missing".to_string())
    }

    fn store_for_window_label_mut(&mut self, window: &str) -> AppResult<&mut WikiStore> {
        let wiki_id = self
            .window_wiki
            .get(window)
            .ok_or_else(|| "No wiki is currently open".to_string())?
            .clone();
        self.wiki_stores
            .get_mut(&wiki_id)
            .ok_or_else(|| "Wiki store missing".to_string())
    }

    pub(crate) fn wiki_store_for_invocation(&self, webview_label: &str) -> AppResult<&WikiStore> {
        self.store_for_window_label(self.wiki_window_key(webview_label))
    }

    pub(crate) fn wiki_store_for_invocation_mut(&mut self, webview_label: &str) -> AppResult<&mut WikiStore> {
        let window = self.wiki_window_key(webview_label).to_string();
        self.store_for_window_label_mut(&window)
    }

    pub fn reload_wiki_from_disk_for_window(&mut self, webview_label: &str) -> AppResult<()> {
        let window = self.wiki_window_key(webview_label).to_string();
        self.store_for_window_label_mut(&window)?.reload_from_disk()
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

    fn note_snapshot(&self) -> Vec<(String, TwFields)> {
        self.tiddlers
            .iter()
            .map(|(title, stored)| (title.clone(), stored.fields.clone()))
            .collect()
    }
}

#[tauri::command]
fn get_startup_state(window: WebviewWindow, state: State<'_, SharedAppState>) -> AppResult<StartupState> {
    let core = state.core.lock().map_err(|error| error.to_string())?;
    core.startup_state_for_window(window.label())
}

#[cfg_attr(not(feature = "tauri-test-addon"), tauri::command)]
async fn open_desktop_wiki(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, SharedAppState>,
) -> AppResult<StartupState> {
    let (sender, mut receiver) = channel(1);
    app.dialog().file().pick_folder(move |folder| {
        let _ = sender.try_send(folder);
    });

    let label = window.label().to_string();
    let Some(folder) = receiver.recv().await.flatten() else {
        let core = state.core.lock().map_err(|error| error.to_string())?;
        return core.startup_state_for_window(&label);
    };
    let path = folder
        .into_path()
        .map_err(|error| error.to_string())?;
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    core.open_desktop_path_for_window(path, &label)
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
fn open_recent_wiki(id: String, window: WebviewWindow, state: State<'_, SharedAppState>) -> AppResult<StartupState> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    core.open_recent_wiki_for_window(&id, window.label())
}

#[tauri::command]
fn list_mobile_wikis(state: State<'_, SharedAppState>) -> AppResult<Vec<WikiSummary>> {
    let core = state.core.lock().map_err(|error| error.to_string())?;
    core.list_mobile_wikis()
}

#[tauri::command]
fn create_mobile_wiki(name: String, window: WebviewWindow, state: State<'_, SharedAppState>) -> AppResult<StartupState> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    core.create_mobile_wiki_for_window(&name, window.label())
}

#[tauri::command]
fn switch_wiki(id: String, window: WebviewWindow, state: State<'_, SharedAppState>) -> AppResult<StartupState> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    core.switch_wiki_for_window(&id, window.label())
}

#[tauri::command]
fn subwiki_list(window: WebviewWindow, state: State<'_, SharedAppState>) -> AppResult<SubwikiListResponse> {
    let core = state.core.lock().map_err(|error| error.to_string())?;
    core.subwiki_list_for_window(window.label())
}

#[tauri::command]
fn subwiki_add(window: WebviewWindow, state: State<'_, SharedAppState>, name: String, path: String) -> AppResult<SubwikiRecord> {
    let path = PathBuf::from(path);
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    core.subwiki_add_for_window(window.label(), path, &name)
}

#[tauri::command]
async fn pick_folder(app: tauri::AppHandle) -> AppResult<Option<String>> {
    let (sender, mut receiver) = channel(1);
    app.dialog().file().pick_folder(move |folder| {
        let _ = sender.try_send(folder);
    });
    let Some(folder) = receiver.recv().await else {
        return Ok(None);
    };
    let Some(folder) = folder else {
        return Ok(None);
    };
    let path = folder.into_path().map_err(|error| error.to_string())?;
    Ok(Some(path.display().to_string()))
}

#[tauri::command]
fn subwiki_rename(window: WebviewWindow, state: State<'_, SharedAppState>, id: String, name: String) -> AppResult<SubwikiRecord> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    core.subwiki_rename_for_window(window.label(), &id, &name)
}

#[tauri::command]
fn subwiki_switch(window: WebviewWindow, state: State<'_, SharedAppState>, id: Option<String>) -> AppResult<()> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    core.subwiki_switch_for_window(window.label(), id)
}

#[tauri::command]
fn subwiki_move_tiddler(
    window: WebviewWindow,
    state: State<'_, SharedAppState>,
    from_id: Option<String>,
    to_id: Option<String>,
    title: String,
    new_title: Option<String>,
) -> AppResult<()> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    core.subwiki_move_tiddler_for_window(window.label(), from_id, to_id, &title, new_title)
}

#[tauri::command]
async fn subwiki_export(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, SharedAppState>,
    subwiki_ids: Option<Vec<String>>,
    mode: Option<ExportMode>,
    theme: Option<ExportTheme>,
) -> AppResult<ExportSubwikiResponse> {
    let (sender, mut receiver) = channel(1);
    app.dialog().file().pick_folder(move |folder| {
        let _ = sender.try_send(folder);
    });
    let Some(folder) = receiver.recv().await.flatten() else {
        return Err("Export folder selection was cancelled".to_string());
    };
    let output_dir = folder.into_path().map_err(|error| error.to_string())?;
    let unix_ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let export_dir = output_dir.join(format!("tiddly-export-{unix_ts}"));
    fs::create_dir_all(&export_dir).map_err(|error| error.to_string())?;
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    core.subwiki_export_for_window(
        window.label(),
        export_dir,
        subwiki_ids.unwrap_or_default(),
        mode.unwrap_or(ExportMode::SingleHtml),
        theme.unwrap_or(ExportTheme::TiddlyTheme),
    )
}

#[tauri::command]
fn open_directory(path: String, app: tauri::AppHandle) -> AppResult<()> {
    let canonical = fs::canonicalize(PathBuf::from(path)).map_err(|error| error.to_string())?;
    if !canonical.is_dir() {
        return Err("Target path is not a directory".to_string());
    }
    app.opener()
        .open_path(canonical.display().to_string(), None::<&str>)
        .map_err(|error| error.to_string())
}

/// Fails when no wiki folder is open so the sync adaptor does not report `isReady` and queue saves
/// that would only error with "No wiki is currently open".
#[tauri::command]
fn tw_get_status(window: WebviewWindow, state: State<'_, SharedAppState>) -> AppResult<TwStatus> {
    let core = state.core.lock().map_err(|error| error.to_string())?;
    let store = core.wiki_store_for_invocation(window.label())?;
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
fn tw_get_skinny_tiddlers(window: WebviewWindow, state: State<'_, SharedAppState>) -> AppResult<Vec<TwFields>> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let store = core.wiki_store_for_invocation_mut(window.label())?;
    store.reload_from_disk()?;
    Ok(store.get_skinny_tiddlers())
}

#[tauri::command]
fn tw_reload_wiki_store(window: WebviewWindow, state: State<'_, SharedAppState>) -> AppResult<()> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    core.reload_wiki_from_disk_for_window(window.label())
}

#[tauri::command]
fn tw_get_tiddler(title: String, window: WebviewWindow, state: State<'_, SharedAppState>) -> AppResult<TwFields> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let store = core.wiki_store_for_invocation_mut(window.label())?;
    match store.get_tiddler(&title) {
        Ok(fields) => Ok(fields),
        Err(_) => {
            store.reload_from_disk()?;
            store.get_tiddler(&title)
        }
    }
}

#[tauri::command]
fn tw_put_tiddler(
    title: String,
    fields: TwFields,
    window: WebviewWindow,
    state: State<'_, SharedAppState>,
) -> AppResult<TwPutTiddlerResult> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let store = core.wiki_store_for_invocation_mut(window.label())?;
    let result = store.save_tiddler(&title, fields)?;
    if let Ok(saved_fields) = store.get_tiddler(&title) {
        let _ = rag::incremental_upsert(store.wiki_root(), &title, &saved_fields, &tw_timestamp_now());
    }
    Ok(result)
}

#[cfg(feature = "tauri-test-addon")]
#[tauri::command]
#[tauri_test::command]
fn test_tw_put_tiddler(title: String, fields: TwFields, state: State<'_, SharedAppState>) -> AppResult<TwPutTiddlerResult> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    core.wiki_store_for_invocation_mut(DEFAULT_DESKTOP_WINDOW_LABEL)?
        .save_tiddler(&title, fields)
}

#[cfg(feature = "tauri-test-addon")]
#[napi_derive::napi]
pub async fn invoke(cmd: String, args: serde_json::Value) -> napi::Result<serde_json::Value> {
    ensure_tauri_test_state().map_err(napi::Error::from_reason)?;
    tauri_test::invoke::<TauriTestAddon>(cmd, args).map_err(napi::Error::from_reason)
}

#[tauri::command]
fn tw_delete_tiddler(title: String, window: WebviewWindow, state: State<'_, SharedAppState>) -> AppResult<()> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let store = core.wiki_store_for_invocation_mut(window.label())?;
    store.delete_tiddler(&title)?;
    let _ = rag::incremental_delete(store.wiki_root(), &title, &tw_timestamp_now());
    Ok(())
}

#[tauri::command]
fn semantic_search(
    query: String,
    limit: Option<usize>,
    debug: Option<bool>,
    window: WebviewWindow,
    state: State<'_, SharedAppState>,
) -> AppResult<SemanticSearchResponse> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let store = core.wiki_store_for_invocation_mut(window.label())?;
    store.reload_from_disk()?;
    let notes = store.note_snapshot();
    let (hits, debug_info) = rag::search(
        store.wiki_root(),
        &notes,
        &query,
        limit.unwrap_or(25),
        &tw_timestamp_now(),
    )?;
    Ok(SemanticSearchResponse {
        results: hits
            .into_iter()
            .map(|hit| SemanticSearchResult {
                title: hit.title,
                score: hit.score,
                snippet: hit.snippet,
                match_kinds: hit.match_kinds,
            })
            .collect(),
        debug: if debug.unwrap_or(false) {
            Some(SemanticSearchDebug {
                query: debug_info.query,
                query_token_count: debug_info.query_token_count,
                docs_considered: debug_info.docs_considered,
                sparse_candidates: debug_info.sparse_candidates,
                dense_candidates: debug_info.dense_candidates,
                fused_candidates: debug_info.fused_candidates,
                graph_nodes: debug_info.graph_nodes,
            })
        } else {
            None
        },
    })
}

#[tauri::command]
fn rag_index_status(window: WebviewWindow, state: State<'_, SharedAppState>) -> AppResult<RagIndexStatus> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let store = core.wiki_store_for_invocation_mut(window.label())?;
    store.reload_from_disk()?;
    let notes = store.note_snapshot();
    let status = rag::status(store.wiki_root(), &notes, &tw_timestamp_now())?;
    Ok(RagIndexStatus {
        ready: status.ready,
        docs_indexed: status.docs_indexed,
        chunks_indexed: status.chunks_indexed,
        last_indexed_at: status.last_indexed_at,
        mode: status.mode,
    })
}

#[tauri::command]
fn rag_reindex(full: Option<bool>, window: WebviewWindow, state: State<'_, SharedAppState>) -> AppResult<RagReindexResponse> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let store = core.wiki_store_for_invocation_mut(window.label())?;
    store.reload_from_disk()?;
    let notes = store.note_snapshot();
    let mode = if full.unwrap_or(false) { "manual_full" } else { "manual" };
    let _ = rag::reindex(store.wiki_root(), &notes, &tw_timestamp_now(), mode)?;
    Ok(RagReindexResponse {
        status: if full.unwrap_or(false) {
            "completed".to_string()
        } else {
            "started".to_string()
        },
    })
}

#[tauri::command]
fn tw_rename_tiddler(
    old_title: String,
    new_title: String,
    window: WebviewWindow,
    state: State<'_, SharedAppState>,
) -> AppResult<TwPutTiddlerResult> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let store = core.wiki_store_for_invocation_mut(window.label())?;
    let mut fields = store.get_tiddler(&old_title)?;
    store.delete_tiddler(&old_title)?;
    fields.remove("title");
    let result = store.save_tiddler(&new_title, fields)?;
    if let Ok(saved_fields) = store.get_tiddler(&new_title) {
        let _ = rag::incremental_delete(store.wiki_root(), &old_title, &tw_timestamp_now());
        let _ = rag::incremental_upsert(store.wiki_root(), &new_title, &saved_fields, &tw_timestamp_now());
    }
    Ok(result)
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
                theme_enabled: Mutex::new(true),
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
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                if let Ok(mut core) = window.state::<SharedAppState>().core.lock() {
                    core.detach_window_binding(window.label());
                }
            }
        })
        .on_menu_event(|app, event| {
            match event.id().as_ref() {
                VIEW_TOGGLE_THEME_MENU_ID => {
                    let new_enabled = {
                        let state = app.state::<SharedAppState>();
                        let mut enabled = state.theme_enabled.lock().unwrap_or_else(|p| p.into_inner());
                        *enabled = !*enabled;
                        *enabled
                    };
                    // Best-effort checkmark update.
                    if let Some(menu) = app.menu() {
                        if let Some(MenuItemKind::Check(check)) = menu.get(VIEW_TOGGLE_THEME_MENU_ID) {
                            let _ = check.set_checked(new_enabled);
                        }
                    }
                    let _ = app.emit(TOGGLE_THEME_EVENT, new_enabled);
                }
                WINDOW_RELOAD_MENU_ID => {
                    let label = focused_webview_window_label(app);
                    if let Some(window) = app.get_webview_window(&label) {
                        let _ = window.eval("window.location.reload()");
                    }
                }
                OPEN_WIKI_MENU_ID => {
                    let target = focused_webview_window_label(app);
                    let app_handle = app.clone();
                    app.dialog().file().pick_folder(move |folder| {
                        let Some(folder) = folder else {
                            return;
                        };
                        let Ok(path) = folder.into_path() else {
                            return;
                        };

                        if let Ok(state) =
                            open_desktop_path_from_menu(&app_handle, path, &target)
                        {
                            let _ = app_handle.emit_to(&target, APP_STATE_CHANGED_EVENT, state);
                        }
                    });
                }
                FILE_REINDEX_SEARCH_MENU_ID => {
                    let target = focused_webview_window_label(app);
                    let state = app.state::<SharedAppState>();
                    let mut core = match state.core.lock() {
                        Ok(core) => core,
                        Err(_) => return,
                    };
                    if let Ok(store) = core.wiki_store_for_invocation_mut(&target) {
                        let _ = store.reload_from_disk();
                        let notes = store.note_snapshot();
                        let _ = rag::reindex(
                            store.wiki_root(),
                            &notes,
                            &tw_timestamp_now(),
                            "manual_full",
                        );
                    };
                }
                FILE_EXPORT_WIKIS_MENU_ID => {
                    let target = focused_webview_window_label(app);
                    let _ = app.emit_to(&target, OPEN_EXPORT_WIKI_EVENT, true);
                }
                FILE_SETTINGS_MENU_ID => {
                    let target = focused_webview_window_label(app);
                    let _ = app.emit_to(&target, OPEN_SETTINGS_EVENT, true);
                }
                #[cfg(target_os = "macos")]
                GO_RECENT_WIKIS_MENU_ID => {
                    let target = focused_webview_window_label(app);
                    let recents = {
                        let state = app.state::<SharedAppState>();
                        let core = state.core.lock().ok();
                        core.and_then(|c| c.recent_desktop_wikis().ok())
                            .unwrap_or_default()
                    };
                    let _ = app.emit_to(&target, OPEN_RECENT_WIKIS_PICKER_EVENT, recents);
                }
                #[cfg(target_os = "macos")]
                FILE_NEW_WINDOW_MENU_ID => {
                    let app_handle = app.clone();
                    let label = format!(
                        "n{}",
                        std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .map(|d| d.as_nanos())
                            .unwrap_or(0)
                    );
                    let startup_result: AppResult<StartupState> = (|| {
                        let state = app_handle.state::<SharedAppState>();
                        let core = state.core.lock().map_err(|error| error.to_string())?;
                        core.startup_state_for_window(&label)
                    })();
                    let Ok(startup) = startup_result else {
                        return;
                    };
                    if tauri::WebviewWindowBuilder::new(
                        &app_handle,
                        &label,
                        tauri::WebviewUrl::App("index.html".into()),
                    )
                    .title("tiddly")
                    .build()
                    .is_err()
                    {
                        return;
                    }
                    let _ = app_handle.emit_to(&label, APP_STATE_CHANGED_EVENT, startup);
                }
                OPEN_WIKI_NEW_WINDOW_MENU_ID => {
                    let app_handle = app.clone();
                    app.dialog().file().pick_folder(move |folder| {
                        let Some(folder) = folder else {
                            return;
                        };
                        let Ok(path) = folder.into_path() else {
                            return;
                        };
                        let label = format!(
                            "w{}",
                            std::time::SystemTime::now()
                                .duration_since(std::time::UNIX_EPOCH)
                                .map(|d| d.as_nanos())
                                .unwrap_or(0)
                        );
                        let startup_result: AppResult<StartupState> = (|| {
                            let state = app_handle.state::<SharedAppState>();
                            let mut core = state.core.lock().map_err(|error| error.to_string())?;
                            let wiki_id = core.prepare_desktop_wiki_at_path(path)?;
                            core.open_wiki_by_id_and_platform_for_window(
                                &wiki_id,
                                PlatformMode::Desktop,
                                &label,
                            )?;
                            core.startup_state_for_window(&label)
                        })();
                        let Ok(startup) = startup_result else {
                            return;
                        };
                        if tauri::WebviewWindowBuilder::new(
                            &app_handle,
                            &label,
                            tauri::WebviewUrl::App("index.html".into()),
                        )
                        .title("tiddly")
                        .build()
                        .is_err()
                        {
                            let state = app_handle.state::<SharedAppState>();
                            if let Ok(mut core) = state.core.lock() {
                                core.detach_window_binding(&label);
                            }
                            return;
                        }
                        let _ = app_handle.emit_to(&label, APP_STATE_CHANGED_EVENT, startup);
                    });
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_startup_state,
            open_desktop_wiki,
            open_recent_wiki,
            list_mobile_wikis,
            create_mobile_wiki,
            switch_wiki,
            open_directory,
            pick_folder,
            subwiki_list,
            subwiki_add,
            subwiki_rename,
            subwiki_switch,
            subwiki_move_tiddler,
            subwiki_export,
            tw_get_status,
            tw_get_skinny_tiddlers,
            tw_reload_wiki_store,
            tw_get_tiddler,
            tw_put_tiddler,
            tw_delete_tiddler,
            tw_rename_tiddler,
            semantic_search,
            rag_index_status,
            rag_reindex
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

fn open_desktop_path_from_menu<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    path: PathBuf,
    target_window_label: &str,
) -> AppResult<StartupState> {
    let state = app.state::<SharedAppState>();
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    core.open_desktop_path_for_window(path, target_window_label)
}

fn focused_webview_window_label<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> String {
    app.webview_windows()
        .values()
        .find(|window| window.is_focused().unwrap_or(false))
        .map(|window| window.label().to_string())
        .unwrap_or_else(|| DEFAULT_DESKTOP_WINDOW_LABEL.to_string())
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
    let file_menu = {
        #[cfg(target_os = "macos")]
        let file_new_window = MenuItem::with_id(
            manager,
            FILE_NEW_WINDOW_MENU_ID,
            "New Window",
            true,
            None::<&str>,
        )?;
        let mut b = SubmenuBuilder::new(manager, "File").text(OPEN_WIKI_MENU_ID, "Open...");
        #[cfg(target_os = "macos")]
        {
            b = b.item(&file_new_window);
        }
        b.text(OPEN_WIKI_NEW_WINDOW_MENU_ID, "Open in New Window…")
            .text(FILE_REINDEX_SEARCH_MENU_ID, "Reindex Search")
            .text(FILE_EXPORT_WIKIS_MENU_ID, "Export Wiki…")
            .separator()
            .text(FILE_SETTINGS_MENU_ID, "Settings...")
            .separator()
            .close_window()
            .build()?
    };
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
    let theme_toggle = CheckMenuItem::with_id(
        manager,
        VIEW_TOGGLE_THEME_MENU_ID,
        "Tiddly Theme",
        true,
        true,
        None::<&str>,
    )?;
    let view_menu = SubmenuBuilder::new(manager, "View")
        .item(&theme_toggle)
        .separator()
        .fullscreen()
        .build()?;
    let go_menu = {
        #[cfg(target_os = "macos")]
        let go_recent = MenuItem::with_id(
            manager,
            GO_RECENT_WIKIS_MENU_ID,
            "Recent…",
            true,
            None::<&str>,
        )?;
        let mut builder = SubmenuBuilder::new(manager, "Go")
            .item(&go_back)
            .item(&go_forward)
            .separator()
            .item(&go_to_folder);
        #[cfg(target_os = "macos")]
        {
            builder = builder.separator().item(&go_recent);
        }
        builder.build()?
    };
    let reload_window = MenuItem::with_id(manager, WINDOW_RELOAD_MENU_ID, "Reload Window", true, Some("CmdOrCtrl+R"))?;
    let window_menu = SubmenuBuilder::new(manager, "Window")
        .minimize()
        .maximize()
        .separator()
        .close_window()
        .separator()
        .item(&reload_window)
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

fn read_wiki_info_value(root_dir: &Path) -> AppResult<Value> {
    ensure_wiki_info(root_dir)?;
    let wiki_info_path = root_dir.join("tiddlywiki.info");
    let raw = fs::read_to_string(&wiki_info_path).map_err(|error| error.to_string())?;
    serde_json::from_str::<Value>(&raw).map_err(|error| error.to_string())
}

fn write_wiki_info_value(root_dir: &Path, value: &Value) -> AppResult<()> {
    let wiki_info_path = root_dir.join("tiddlywiki.info");
    let contents = serde_json::to_string_pretty(value).map_err(|error| error.to_string())?;
    fs::write(wiki_info_path, format!("{contents}\n")).map_err(|error| error.to_string())
}

fn export_wiki_root(
    root: &Path,
    output_base_dir: &Path,
    wiki_slug: &str,
    mode: ExportMode,
    theme: ExportTheme,
) -> AppResult<PathBuf> {
    let mut store = WikiStore::new(root.to_path_buf())?;
    store.reload_from_disk()?;
    let mut notes = store.note_snapshot();
    notes.sort_by(|(a, _), (b, _)| a.to_lowercase().cmp(&b.to_lowercase()));
    let user_notes: Vec<(String, TwFields)> = notes
        .into_iter()
        .filter(|(title, _)| !title.starts_with("$:/"))
        .collect();
    match mode {
        ExportMode::SingleHtml => {
            let output_file = output_base_dir.join(format!("{wiki_slug}.html"));
            export_single_html_file(&output_file, &user_notes, theme)?;
            Ok(output_file)
        }
        ExportMode::Static => {
            let output_dir = output_base_dir.join(wiki_slug);
            fs::create_dir_all(&output_dir).map_err(|error| error.to_string())?;
            export_static_site_dir(&output_dir, &user_notes, theme)?;
            Ok(output_dir)
        }
    }
}

fn export_single_html_file(output_file: &Path, notes: &[(String, TwFields)], theme: ExportTheme) -> AppResult<()> {
    let title = "wiki";
    let theme_css = match theme {
        ExportTheme::TiddlyTheme => "body{font-family:ui-sans-serif,system-ui,-apple-system,sans-serif;background:#f6f7f8;color:#101216;}a{color:#1e66f5;}#app{display:grid;grid-template-columns:280px 1fr;min-height:100vh;}aside{padding:16px;border-right:1px solid #d9dde3;background:#fff;}main{padding:20px;}li{margin:6px 0;}article{background:#fff;border:1px solid #d9dde3;border-radius:10px;padding:16px;white-space:pre-wrap;}",
        ExportTheme::Vanilla => "body{font-family:Georgia,serif;background:#fff;color:#111;}a{color:#06c;}#app{display:grid;grid-template-columns:280px 1fr;min-height:100vh;}aside{padding:16px;border-right:1px solid #ddd;}main{padding:20px;}li{margin:6px 0;}article{white-space:pre-wrap;}",
    };
    let mut payload = String::new();
    payload.push('[');
    for (index, (name, fields)) in notes.iter().enumerate() {
        if index > 0 {
            payload.push(',');
        }
        let text = fields.get("text").cloned().unwrap_or_default();
        write!(
            &mut payload,
            "{{\"title\":{},\"text\":{}}}",
            serde_json::to_string(name).map_err(|error| error.to_string())?,
            serde_json::to_string(&text).map_err(|error| error.to_string())?
        )
        .map_err(|error| error.to_string())?;
    }
    payload.push(']');
    let html = format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"/><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"/><title>{}</title><style>{}</style></head><body><div id=\"app\"><aside><h2>Tiddlers</h2><ul id=\"toc\"></ul></aside><main><h1 id=\"title\"></h1><article id=\"text\"></article></main></div><script>const data={};const toc=document.getElementById('toc');const title=document.getElementById('title');const text=document.getElementById('text');const byTitle=new Map(data.map(t=>[t.title,t]));function show(name){{const t=byTitle.get(name);if(!t)return;title.textContent=t.title;text.textContent=t.text;history.replaceState(null,'','#'+encodeURIComponent(name));}}data.forEach(t=>{{const li=document.createElement('li');const a=document.createElement('a');a.href='#'+encodeURIComponent(t.title);a.textContent=t.title;a.onclick=(e)=>{{e.preventDefault();show(t.title);}};li.appendChild(a);toc.appendChild(li);}});const initial=decodeURIComponent((location.hash||'').replace(/^#/,'')||'');show(initial&&byTitle.has(initial)?initial:(data[0]?.title||''));</script></body></html>",
        title, theme_css, payload
    );
    fs::write(output_file, html).map_err(|error| error.to_string())
}

fn export_static_site_dir(output_dir: &Path, notes: &[(String, TwFields)], theme: ExportTheme) -> AppResult<()> {
    let static_dir = output_dir.join("static");
    fs::create_dir_all(&static_dir).map_err(|error| error.to_string())?;
    let file_map = build_static_filename_map(notes);
    let mut items = String::new();
    for (title, fields) in notes {
        let Some(filename) = file_map.get(title) else {
            return Err(format!("Missing static filename for tiddler '{title}'"));
        };
        let text = fields.get("text").map(String::as_str).unwrap_or_default();
        let page = format!(
            "<!doctype html><html><head><meta charset=\"utf-8\"/><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"/><title>{}</title><link rel=\"stylesheet\" href=\"./static.css\"/></head><body><main><h1>{}</h1><article class=\"tiddler-content\" data-static-content>{}</article></main><script src=\"./runtime.js\"></script><script>window.__TIDDLY_STATIC_RUNTIME__&&window.__TIDDLY_STATIC_RUNTIME__.boot();</script></body></html>",
            escape_html(title),
            escape_html(title),
            text
        );
        fs::write(static_dir.join(format!("{filename}.html")), page).map_err(|error| error.to_string())?;
        let _ = writeln!(
            items,
            "<li><a href=\"static/{}.html\">{}</a></li>",
            filename,
            escape_html(title)
        );
    }
    let css = match theme {
        ExportTheme::TiddlyTheme => "body{font-family:ui-sans-serif,system-ui,sans-serif;background:#f6f7f8;color:#111;margin:0;}main{max-width:860px;margin:28px auto;padding:0 16px;}.tiddler-content{white-space:normal;background:#fff;border:1px solid #d9dde3;border-radius:10px;padding:14px;}",
        ExportTheme::Vanilla => "body{font-family:Georgia,serif;color:#111;}main{max-width:860px;margin:28px auto;padding:0 16px;}.tiddler-content{white-space:normal;}",
    };
    fs::write(static_dir.join("static.css"), css).map_err(|error| error.to_string())?;
    let runtime = "window.__TIDDLY_STATIC_RUNTIME__={boot(){document.querySelectorAll('article[data-static-content] script').forEach((s)=>{if(s.dataset.staticExecuted==='1')return;const n=document.createElement('script');for(const a of s.attributes){if(a.name!=='data-static-executed')n.setAttribute(a.name,a.value);}n.textContent=s.textContent||'';n.dataset.staticExecuted='1';s.replaceWith(n);});}};";
    fs::write(static_dir.join("runtime.js"), runtime).map_err(|error| error.to_string())?;
    let index = format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"/><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"/><title>Static Wiki</title><link rel=\"stylesheet\" href=\"static/static.css\"/></head><body><main><h1>Static Wiki Export</h1><ul>{}</ul></main></body></html>",
        items
    );
    fs::write(output_dir.join("static.html"), index).map_err(|error| error.to_string())
}

fn escape_html(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('\"', "&quot;")
}

fn build_static_filename_map(notes: &[(String, TwFields)]) -> BTreeMap<String, String> {
    let mut slug_counts: BTreeMap<String, usize> = BTreeMap::new();
    let mut map = BTreeMap::new();
    for (title, _) in notes {
        let base = static_title_to_basename(title);
        let count = slug_counts.entry(base.clone()).or_insert(0);
        *count += 1;
        let filename = if *count == 1 {
            base
        } else {
            format!("{base}-{}", *count)
        };
        map.insert(title.clone(), filename);
    }
    map
}

fn static_title_to_basename(title: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in title.chars().flat_map(|c| c.to_lowercase()) {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            prev_dash = false;
        } else if !prev_dash {
            out.push('-');
            prev_dash = true;
        }
    }
    let trimmed = out.trim_matches('-');
    if trimmed.is_empty() {
        "tiddler".to_string()
    } else {
        trimmed.to_string()
    }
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

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn static_export_uses_safe_filenames_for_special_titles() {
        let dir = tempdir().expect("create temp dir");
        let notes = vec![
            ("A title with spaces".to_string(), btree_map([("text", "alpha")])),
            ("quote's and %".to_string(), btree_map([("text", "beta")])),
            ("path/with:chars".to_string(), btree_map([("text", "gamma")])),
        ];

        export_static_site_dir(dir.path(), &notes, ExportTheme::Vanilla).expect("export succeeds");
        let index = fs::read_to_string(dir.path().join("static.html")).expect("index exists");
        let static_dir = dir.path().join("static");

        assert!(index.contains("href=\"static/a-title-with-spaces.html\""));
        assert!(index.contains("href=\"static/quote-s-and.html\""));
        assert!(index.contains("href=\"static/path-with-chars.html\""));
        assert!(static_dir.join("a-title-with-spaces.html").exists());
        assert!(static_dir.join("quote-s-and.html").exists());
        assert!(static_dir.join("path-with-chars.html").exists());
    }

    #[test]
    fn static_export_resolves_filename_collisions_deterministically() {
        let dir = tempdir().expect("create temp dir");
        let notes = vec![
            ("A/B".to_string(), btree_map([("text", "one")])),
            ("A:B".to_string(), btree_map([("text", "two")])),
            ("A B".to_string(), btree_map([("text", "three")])),
        ];

        export_static_site_dir(dir.path(), &notes, ExportTheme::Vanilla).expect("export succeeds");
        let index = fs::read_to_string(dir.path().join("static.html")).expect("index exists");
        let static_dir = dir.path().join("static");

        assert!(index.contains("href=\"static/a-b.html\""));
        assert!(index.contains("href=\"static/a-b-2.html\""));
        assert!(index.contains("href=\"static/a-b-3.html\""));
        assert!(static_dir.join("a-b.html").exists());
        assert!(static_dir.join("a-b-2.html").exists());
        assert!(static_dir.join("a-b-3.html").exists());
    }

    #[test]
    fn static_export_writes_css_and_runtime_with_page_references() {
        let dir = tempdir().expect("create temp dir");
        let notes = vec![("Example".to_string(), btree_map([("text", "<p>hello</p>")]))];

        export_static_site_dir(dir.path(), &notes, ExportTheme::TiddlyTheme).expect("export succeeds");
        let page = fs::read_to_string(dir.path().join("static").join("example.html")).expect("page exists");

        assert!(dir.path().join("static").join("static.css").exists());
        assert!(dir.path().join("static").join("runtime.js").exists());
        assert!(page.contains("href=\"./static.css\""));
        assert!(page.contains("src=\"./runtime.js\""));
    }

    #[test]
    fn static_export_preserves_inline_html_and_scripts() {
        let dir = tempdir().expect("create temp dir");
        let html = "<button id=\"b\">Tap</button><script>window.__x=1;</script>";
        let notes = vec![("Interactive".to_string(), btree_map([("text", html)]))];

        export_static_site_dir(dir.path(), &notes, ExportTheme::Vanilla).expect("export succeeds");
        let page = fs::read_to_string(dir.path().join("static").join("interactive.html")).expect("page exists");
        let runtime = fs::read_to_string(dir.path().join("static").join("runtime.js")).expect("runtime exists");

        assert!(page.contains("<button id=\"b\">Tap</button>"));
        assert!(page.contains("<script>window.__x=1;</script>"));
        assert!(runtime.contains("__TIDDLY_STATIC_RUNTIME__"));
    }
}
