use std::{
    collections::{BTreeMap, HashMap},
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, LockResult, Mutex, MutexGuard, PoisonError,
    },
    thread,
    time::Duration as StdDuration,
};

use chrono::Utc;
use log::LevelFilter;
use serde::Serialize;
#[cfg(desktop)]
use tauri::menu::{
    AboutMetadata, CheckMenuItem, MenuBuilder, MenuItem, MenuItemKind, SubmenuBuilder,
};
use tauri::{async_runtime::channel, AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::{DialogExt, FilePath};
use tauri_plugin_opener::OpenerExt;

pub mod ai;
mod ai_codex;
pub mod ai_hosted;
pub mod ai_http;
pub mod ai_keys;
pub mod ai_loop;
pub mod ai_tools;
pub mod ai_turns;
mod anki;
mod app_core;
mod babel;
mod babel_driver;
mod babel_trust;
mod browser;
pub mod catalog;
mod cite;
mod cite_sources;
mod confirm;
pub mod docs;
#[cfg(feature = "e2e")]
mod e2e;
pub mod graph;
pub mod history;
mod ics;
#[cfg(desktop)]
mod leaving;
#[cfg(desktop)]
mod note_window;
mod pdf_writeback;
mod pipe_tables;
pub mod plugin_guide;
mod publish;
mod rag;
pub mod registry;
pub mod sync;
mod sync_commands;
#[cfg(any(target_os = "macos", test))]
mod title_bar;
pub mod tool_channel;
#[cfg(desktop)]
mod wiki_watch;
mod zoom;
mod zotero;
// Named unqualified by the `tauri_test::setup` expansion of the sync commands.
#[cfg(feature = "vitest")]
use sync_commands::SyncAuthArgs;
#[cfg(feature = "vitest")]
use uuid::Uuid;
mod terminal;
mod workflows;

pub use ai::{AiProvider, AiProviderStatus, AiRunInfo, AiRunRequest, AiState};
pub use ai_hosted::{AiUsage, HostedModel};
pub use ai_keys::{AiKeyStatus, ByokProvider};
pub use terminal::{AgentProvider, TerminalSessionInfo, TerminalState};

pub type TwFields = BTreeMap<String, String>;

pub(crate) use app_core::{
    approval_key, disabled_config_titles, tw_timestamp_now, user_approval_key, AppResult,
    ApprovalKey, ExportMode, ExportSubwikiResponse, ExportTheme, MarkdownStorageState, OrgItem,
    OrgItemUpdate, PluginBootState, PluginList, PluginReview, SubwikiListResponse, SubwikiRecord,
    TwPutTiddlerResult, WikiSummary, DEFAULT_DESKTOP_WINDOW_LABEL, DEFAULT_RECIPE,
    MARKDOWN_STORAGE_SETTING,
};
pub use app_core::{AppCore, PlatformMode, SharedAppState};

#[cfg(desktop)]
const OPEN_FOLDER_EVENT: &str = "open-folder";
#[cfg(desktop)]
const APP_STATE_CHANGED_EVENT: &str = "app-state-changed";
/// Sent to a window when files of the wiki it shows changed on disk.
#[cfg(desktop)]
const WIKI_FILES_CHANGED_EVENT: &str = "wiki-files-changed";
/// How often the watcher picks up wikis opened or closed since.
#[cfg(desktop)]
const WIKI_WATCH_RECONCILE_SECS: u64 = 2;
#[cfg(desktop)]
const OPEN_WIKI_MENU_ID: &str = "file-open-wiki";
#[cfg(desktop)]
const OPEN_WIKI_NEW_WINDOW_MENU_ID: &str = "file-open-wiki-new-window";
#[cfg(desktop)]
const VIEW_TOGGLE_THEME_MENU_ID: &str = "view-toggle-theme";
#[cfg(desktop)]
const TOGGLE_THEME_EVENT: &str = "toggle-theme";
#[cfg(desktop)]
const VIEW_ZOOM_IN_MENU_ID: &str = "view-zoom-in";
#[cfg(desktop)]
const VIEW_ZOOM_OUT_MENU_ID: &str = "view-zoom-out";
#[cfg(desktop)]
const WINDOW_RELOAD_MENU_ID: &str = "window-reload";
#[cfg(desktop)]
const QUIT_MENU_ID: &str = "quit";
#[cfg(desktop)]
const FILE_REINDEX_SEARCH_MENU_ID: &str = "file-reindex-search";
#[cfg(desktop)]
const FILE_EXPORT_WIKIS_MENU_ID: &str = "file-export-wikis";
#[cfg(desktop)]
const OPEN_EXPORT_WIKI_EVENT: &str = "open-export-wiki";
#[cfg(desktop)]
const FILE_SETTINGS_MENU_ID: &str = "file-settings";
#[cfg(desktop)]
const OPEN_SETTINGS_EVENT: &str = "open-settings";
#[cfg(desktop)]
const FILE_SYNC_MENU_ID: &str = "file-sync";
#[cfg(desktop)]
const OPEN_SYNC_EVENT: &str = "open-sync";
#[cfg(desktop)]
const FILE_PUBLISH_MENU_ID: &str = "file-publish";
#[cfg(desktop)]
const OPEN_PUBLISH_EVENT: &str = "open-publish";
const WORKFLOW_RUN_EVENT: &str = "workflow-run-completed";
const WORKFLOW_TICK_INTERVAL_SECS: u64 = 30;
/// macOS: Go → Recent… — emits recent desktop wikis to the focused window for in-app picker.
#[cfg(target_os = "macos")]
const GO_RECENT_WIKIS_MENU_ID: &str = "go-recent-wikis";
#[cfg(target_os = "macos")]
const OPEN_RECENT_WIKIS_PICKER_EVENT: &str = "open-recent-wikis";
/// macOS: File → New Window — blank window (onboarding until user opens a wiki).
#[cfg(target_os = "macos")]
const FILE_NEW_WINDOW_MENU_ID: &str = "file-new-window";

#[cfg_attr(feature = "vitest", tauri_test::setup(init = init_test_state, state = AppHost))]
pub struct App;

/// The core's lock. A panic while it is held does not stop every later command: the notes are in
/// their files, and a panic leaves the core no worse than an error half-way through a command.
struct CoreLock(Mutex<AppCore>);

impl CoreLock {
    fn lock(&self) -> LockResult<MutexGuard<'_, AppCore>> {
        Ok(self.0.lock().unwrap_or_else(PoisonError::into_inner))
    }
}

pub struct AppHost {
    core: CoreLock,
    theme_enabled: Mutex<bool>,
    /// Whether the Workflows preview is on. The shell keeps that setting and reports it
    /// (`set_workflows_enabled`); until it does, no workflow runs by itself.
    workflows_enabled: AtomicBool,
    sync: Mutex<sync::session::SyncSession>,
    secrets: sync::session::FileSecretStore,
    /// Asks the user before an action that a plugin must not take by itself.
    confirm: confirm::Confirmer,
}

impl AppHost {
    fn snapshot_for_window(&self, window_label: &str) -> AppResult<SharedAppState> {
        let theme_enabled = *self
            .theme_enabled
            .lock()
            .map_err(|error| error.to_string())?;
        let core = self.core.lock().map_err(|error| error.to_string())?;
        core.shared_app_state_for_window(window_label, theme_enabled)
    }
}

impl Serialize for AppHost {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        self.snapshot_for_window(DEFAULT_DESKTOP_WINDOW_LABEL)
            .map_err(serde::ser::Error::custom)?
            .serialize(serializer)
    }
}

#[cfg(feature = "vitest")]
fn init_test_state() -> AppHost {
    let data_root = std::env::temp_dir().join(format!(
        "tiddly-tauri-test-{}-{}",
        std::process::id(),
        Utc::now().timestamp_nanos_opt().unwrap_or_default()
    ));
    fs::create_dir_all(&data_root).expect("failed to create tauri-test data root");

    let data_root_secrets = data_root.join("secrets");
    let mut core = AppCore::new(data_root.clone(), PlatformMode::Desktop)
        .expect("failed to initialize tauri-test app state");
    core.open_desktop_path_for_window(data_root, DEFAULT_DESKTOP_WINDOW_LABEL)
        .expect("failed to open test wiki for default window");

    AppHost {
        core: CoreLock(Mutex::new(core)),
        theme_enabled: Mutex::new(true),
        workflows_enabled: AtomicBool::new(false),
        sync: Mutex::default(),
        secrets: sync::session::FileSecretStore::new(data_root_secrets),
        // The tests that call commands through this bridge agree to each question.
        confirm: confirm::Confirmer::new(|_, _| true),
    }
}

#[inline]
fn window_label_from_invoke(window_label: Option<String>) -> String {
    window_label.unwrap_or_else(|| DEFAULT_DESKTOP_WINDOW_LABEL.to_string())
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

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GraphNode {
    id: String,
    title: String,
    node_type: String,
    degree: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GraphEdge {
    source: String,
    target: String,
    relation: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GraphStats {
    node_count: usize,
    edge_count: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GraphNetworkResponse {
    nodes: Vec<GraphNode>,
    edges: Vec<GraphEdge>,
    stats: GraphStats,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GraphBacklink {
    title: String,
    snippet: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GraphNodeDetailResponse {
    title: String,
    tags: Vec<String>,
    outgoing: Vec<String>,
    backlinks: Vec<GraphBacklink>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GraphIndexStatus {
    ready: bool,
    node_count: usize,
    edge_count: usize,
    last_indexed_at: String,
    mode: String,
    version: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HistoryVersionSummary {
    id: i64,
    change_type: String,
    snapshot_at: String,
    revision: Option<String>,
    /// The member whose signed change this was; `None` when made here.
    author: Option<String>,
}

#[tauri::command]
fn get_shared_app_state(
    host: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<SharedAppState> {
    let label = window_label_from_invoke(window_label);
    host.snapshot_for_window(&label)
}

/// Long enough for the wiki page to load, since indexing holds the lock that its commands need.
const INDEX_AFTER: StdDuration = StdDuration::from_secs(5);

/// Indexes the wiki that the app started on. A search or a look at the graph before then does it.
fn index_after_start(app: AppHandle) {
    thread::spawn(move || {
        thread::sleep(INDEX_AFTER);
        let host = app.state::<AppHost>();
        let Ok(mut core) = host.core.lock() else {
            return;
        };
        if core.has_unindexed_wikis() {
            let _ = core.indexed_connection();
        }
    });
}

/// Shows the folder picker. `Ok(None)` means the user closed it.
#[cfg(desktop)]
async fn ask_for_folder(app: &AppHandle) -> AppResult<Option<FilePath>> {
    let (sender, mut receiver) = channel(1);
    app.dialog().file().pick_folder(move |folder| {
        let _ = sender.try_send(folder);
    });
    Ok(receiver.recv().await.flatten())
}

/// The dialog plugin has no folder picker on iOS or Android.
#[cfg(mobile)]
async fn ask_for_folder(_app: &AppHandle) -> AppResult<Option<FilePath>> {
    Err("Choosing a folder needs a computer".to_string())
}

#[tauri::command]
async fn open_desktop_wiki(
    app: tauri::AppHandle,
    window_label: Option<String>,
) -> AppResult<SharedAppState> {
    let label = window_label_from_invoke(window_label);
    let Some(folder) = ask_for_folder(&app).await? else {
        return app.state::<AppHost>().snapshot_for_window(&label);
    };
    let path = folder.into_path().map_err(|error| error.to_string())?;
    let host = app.state::<AppHost>();
    {
        let mut core = host.core.lock().map_err(|error| error.to_string())?;
        core.open_desktop_path_for_window(path, label.as_str())?;
    }
    host.snapshot_for_window(&label)
}

#[tauri::command]
fn open_desktop_path(
    path: String,
    host: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<SharedAppState> {
    let label = window_label_from_invoke(window_label);
    {
        let mut core = host.core.lock().map_err(|error| error.to_string())?;
        core.open_desktop_path_for_window(PathBuf::from(path), label.as_str())?;
    }
    host.snapshot_for_window(&label)
}

#[tauri::command]
fn open_recent_wiki(
    id: String,
    host: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<SharedAppState> {
    let label = window_label_from_invoke(window_label);
    {
        let mut core = host.core.lock().map_err(|error| error.to_string())?;
        core.open_recent_wiki_for_window(&id, label.as_str())?;
    }
    host.snapshot_for_window(&label)
}

#[tauri::command]
fn list_mobile_wikis(state: State<'_, AppHost>) -> AppResult<Vec<WikiSummary>> {
    let core = state.core.lock().map_err(|error| error.to_string())?;
    core.list_mobile_wikis()
}

#[tauri::command]
fn create_mobile_wiki(
    name: String,
    host: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<SharedAppState> {
    let label = window_label_from_invoke(window_label);
    {
        let mut core = host.core.lock().map_err(|error| error.to_string())?;
        core.create_mobile_wiki_for_window(&name, label.as_str())?;
    }
    host.snapshot_for_window(&label)
}

#[tauri::command]
fn switch_wiki(
    id: String,
    host: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<SharedAppState> {
    let label = window_label_from_invoke(window_label);
    {
        let mut core = host.core.lock().map_err(|error| error.to_string())?;
        core.switch_wiki_for_window(&id, label.as_str())?;
    }
    host.snapshot_for_window(&label)
}

/// Opens the local folder synced to a remote wiki, for a tiddly://wiki/<id>
/// link from the tiddly.app dashboard.
#[tauri::command]
fn open_synced_wiki(
    remote_wiki_id: String,
    host: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<SharedAppState> {
    let label = window_label_from_invoke(window_label);
    let wiki_id: uuid::Uuid = remote_wiki_id
        .parse()
        .map_err(|e| format!("invalid wiki id: {e}"))?;
    {
        let mut core = host.core.lock().map_err(|error| error.to_string())?;
        core.open_synced_wiki_for_window(wiki_id, label.as_str())?;
    }
    host.snapshot_for_window(&label)
}

#[tauri::command]
fn subwiki_list(
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<SubwikiListResponse> {
    let core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    core.subwiki_list_for_window(label.as_str())
}

#[tauri::command]
fn subwiki_add(
    name: String,
    path: String,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<SubwikiRecord> {
    let path = PathBuf::from(path);
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    core.subwiki_add_for_window(label.as_str(), path, &name)
}

#[tauri::command]
async fn pick_folder(app: tauri::AppHandle) -> AppResult<Option<String>> {
    let Some(folder) = ask_for_folder(&app).await? else {
        return Ok(None);
    };
    let path = folder.into_path().map_err(|error| error.to_string())?;
    Ok(Some(path.display().to_string()))
}

#[tauri::command]
fn subwiki_rename(
    id: String,
    name: String,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<SubwikiRecord> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    core.subwiki_rename_for_window(label.as_str(), &id, &name)
}

#[tauri::command]
fn subwiki_configure(
    id: String,
    name: String,
    path: String,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<SubwikiRecord> {
    let path = PathBuf::from(path);
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    core.subwiki_configure_for_window(label.as_str(), &id, &name, path)
}

#[tauri::command]
fn subwiki_switch(
    id: Option<String>,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<()> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    core.subwiki_switch_for_window(label.as_str(), id)
}

#[tauri::command]
fn subwiki_delete(
    id: String,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<()> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    core.subwiki_delete_for_window(label.as_str(), &id)
}

#[tauri::command]
fn subwiki_move_tiddler(
    from_id: Option<String>,
    to_id: Option<String>,
    title: String,
    new_title: Option<String>,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<()> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    core.subwiki_move_tiddler_for_window(label.as_str(), from_id, to_id, &title, new_title)
}

#[tauri::command]
async fn subwiki_export(
    app: tauri::AppHandle,
    state: State<'_, AppHost>,
    subwiki_ids: Option<Vec<String>>,
    mode: Option<ExportMode>,
    theme: Option<ExportTheme>,
    drawing_svgs: Option<HashMap<String, String>>,
    window_label: Option<String>,
) -> AppResult<ExportSubwikiResponse> {
    let Some(folder) = ask_for_folder(&app).await? else {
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
    let label = window_label_from_invoke(window_label);
    core.subwiki_export_for_window(
        label.as_str(),
        export_dir,
        subwiki_ids.unwrap_or_default(),
        mode.unwrap_or(ExportMode::SingleHtml),
        theme.unwrap_or(ExportTheme::TiddlyTheme),
        &drawing_svgs.unwrap_or_default(),
    )
}

/// Drawing scenes in the wikis an export would include, for the webview to render to SVG first.
#[tauri::command]
fn export_drawing_scenes(
    state: State<'_, AppHost>,
    subwiki_ids: Option<Vec<String>>,
    window_label: Option<String>,
) -> AppResult<Vec<String>> {
    let core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    core.export_drawing_scenes_for_window(label.as_str(), subwiki_ids.unwrap_or_default())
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

/// Native multi-file picker for one file type. Returns an empty list if the user cancels.
async fn pick_files(
    app: tauri::AppHandle,
    name: &str,
    extensions: &[&str],
) -> AppResult<Vec<String>> {
    let (sender, mut receiver) = channel(1);
    app.dialog()
        .file()
        .add_filter(name, extensions)
        .pick_files(move |files| {
            let _ = sender.try_send(files);
        });
    let Some(files) = receiver.recv().await.flatten() else {
        return Ok(Vec::new());
    };
    files
        .into_iter()
        .map(|file| {
            file.into_path()
                .map(|path| path.display().to_string())
                .map_err(|error| error.to_string())
        })
        .collect()
}

/// For the calendar plugin's "Import calendar" button.
#[tauri::command]
async fn pick_ics_files(app: tauri::AppHandle) -> AppResult<Vec<String>> {
    pick_files(app, "iCalendar", &["ics"]).await
}

/// For the flashcards "Import Anki deck" button.
#[tauri::command]
async fn pick_apkg_files(app: tauri::AppHandle) -> AppResult<Vec<String>> {
    pick_files(app, "Anki deck", &["apkg"]).await
}

/// Lets the user choose bibliography files for tiddly-cite (BibTeX, BibLaTeX, RIS or CSL-JSON).
#[tauri::command]
async fn pick_bibliography_files(app: tauri::AppHandle) -> AppResult<Vec<String>> {
    pick_files(app, "Bibliography", &["bib", "bibtex", "ris", "json"]).await
}

/// Saves a copy of a PDF tiddler with its annotations written in (`specs` from
/// `writeback-core.ts`), through a Save dialog. Returns the saved path, or `None` if the user
/// cancels. Reached from the wiki iframe: the stored PDF is not changed.
#[tauri::command]
async fn pdf_export_annotated(
    title: String,
    specs: Vec<pdf_writeback::AnnotSpec>,
    app: tauri::AppHandle,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<Option<String>> {
    let fields = {
        let mut core = state.core.lock().map_err(|error| error.to_string())?;
        let label = window_label_from_invoke(window_label);
        core.wiki_store_for_invocation_mut(label.as_str())?
            .get_tiddler(&title)?
    };
    let annotated = pdf_writeback::annotated_fields(fields, &specs, "")?;
    let bytes = {
        use base64::{engine::general_purpose::STANDARD, Engine};
        STANDARD
            .decode(annotated.get("text").cloned().unwrap_or_default())
            .map_err(|error| error.to_string())?
    };
    let stem = title
        .strip_suffix(".pdf")
        .or_else(|| title.strip_suffix(".PDF"))
        .unwrap_or(&title);
    let (sender, mut receiver) = channel(1);
    app.dialog()
        .file()
        .add_filter("PDF", &["pdf"])
        .set_file_name(format!(
            "{} (annotated).pdf",
            stem.replace(['/', '\\'], "_")
        ))
        .save_file(move |path| {
            let _ = sender.try_send(path);
        });
    let Some(path) = receiver.recv().await.flatten() else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|error| error.to_string())?;
    fs::write(&path, bytes).map_err(|error| error.to_string())?;
    Ok(Some(path.display().to_string()))
}

/// Rewrites a stored PDF tiddler with its annotations written in (the "keep the PDF in sync"
/// setting), stamping `tiddly-pdf-written` so the viewer can tell its own write apart.
#[tauri::command]
fn pdf_sync_annotations(
    title: String,
    specs: Vec<pdf_writeback::AnnotSpec>,
    stamp: String,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<()> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    let store = core.wiki_store_for_invocation_mut(label.as_str())?;
    let fields = pdf_writeback::annotated_fields(store.get_tiddler(&title)?, &specs, &stamp)?;
    store.save_tiddler(&title, fields)?;
    Ok(())
}

/// Opens an `https://` URL in the system browser (used to hand a calendar event
/// off to Google Calendar's "quick add" page). Restricted to `https` since this
/// command is reachable from the wiki iframe.
#[tauri::command]
fn calendar_open_url(url: String, app: tauri::AppHandle) -> AppResult<()> {
    if !url.starts_with("https://") {
        return Err("Only https URLs may be opened".to_string());
    }
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|error| error.to_string())
}

/// Writes a single-event `.ics` file to a temp dir and opens it with the OS's
/// default handler (Calendar.app, Outlook, etc. depending on platform) so the
/// user can accept it into an external calendar. `file_name` is sanitized to a
/// bare filename to prevent writing outside the temp dir.
#[tauri::command]
fn calendar_export_ics_file(
    file_name: String,
    contents: String,
    app: tauri::AppHandle,
) -> AppResult<String> {
    let path = std::env::temp_dir().join(sanitize_ics_file_name(&file_name));
    fs::write(&path, contents).map_err(|error| error.to_string())?;
    app.opener()
        .open_path(path.display().to_string(), None::<&str>)
        .map_err(|error| error.to_string())?;
    Ok(path.display().to_string())
}

/// Saves a drawing exported from the Excalidraw editor (PNG or SVG) where the user picks.
/// Returns the saved path, or `None` when the user cancelled the dialog.
#[tauri::command]
async fn save_drawing_export(
    app: tauri::AppHandle,
    file_name: String,
    format: String,
    data_base64: String,
) -> AppResult<Option<String>> {
    if format != "png" && format != "svg" {
        return Err(format!("Unsupported drawing export format: {format}"));
    }
    let suggested = drawing_export_file_name(&file_name, &format);
    let Some(path) = ask_for_save_path(&app, suggested, &format).await? else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|error| error.to_string())?;
    write_drawing_export(&path, &data_base64)?;
    Ok(Some(path.display().to_string()))
}

#[cfg(desktop)]
async fn ask_for_save_path(
    app: &AppHandle,
    file_name: String,
    format: &str,
) -> AppResult<Option<FilePath>> {
    let (sender, mut receiver) = channel(1);
    let label = format.to_ascii_uppercase();
    app.dialog()
        .file()
        .set_file_name(file_name)
        .add_filter(label, &[format])
        .save_file(move |path| {
            let _ = sender.try_send(path);
        });
    Ok(receiver.recv().await.flatten())
}

#[cfg(mobile)]
async fn ask_for_save_path(
    _app: &AppHandle,
    _file_name: String,
    _format: &str,
) -> AppResult<Option<FilePath>> {
    Err("Saving a drawing export needs a computer".to_string())
}

/// The title as a file name: base name only, characters illegal on Windows/macOS replaced,
/// and always ending in `.<format>`.
fn drawing_export_file_name(title: &str, format: &str) -> String {
    let base = title.rsplit(['/', '\\']).next().unwrap_or_default();
    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*') {
                '_'
            } else {
                c
            }
        })
        .collect();
    let cleaned = cleaned.trim().trim_start_matches('.');
    let suffix = format!(".{format}");
    let stem = cleaned.strip_suffix(suffix.as_str()).unwrap_or(cleaned);
    let stem = if stem.is_empty() { "drawing" } else { stem };
    format!("{stem}{suffix}")
}

fn write_drawing_export(path: &Path, data_base64: &str) -> AppResult<()> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let bytes = STANDARD
        .decode(data_base64)
        .map_err(|error| error.to_string())?;
    fs::write(path, bytes).map_err(|error| error.to_string())
}

/// tiddly-docs (shell commands, not syncadaptor ones). Rendering can take
/// seconds for a long PDF, so it runs off the main thread.
#[tauri::command]
fn docs_formats() -> Vec<docs::DocTarget> {
    docs::targets()
}

/// Renders a text target (for example `html` for the live preview).
#[tauri::command]
async fn docs_render(request: docs::DocRequest, target: String) -> AppResult<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = docs::render(&request, &target)?;
        String::from_utf8(bytes).map_err(|_| format!("'{target}' is a binary format"))
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Writes each target into `folder`. Callers that show progress export one
/// target per call.
#[tauri::command]
async fn docs_export(
    request: docs::DocRequest,
    targets: Vec<String>,
    folder: String,
    file_stem: String,
) -> AppResult<Vec<docs::ExportResult>> {
    tauri::async_runtime::spawn_blocking(move || {
        docs::export_to_dir(&request, &targets, Path::new(&folder), &file_stem, |_| {})
    })
    .await
    .map_err(|error| error.to_string())
}

/// Writes the fields of one note, which the wiki has already put into the format `target`.
#[tauri::command]
fn docs_save_data(
    target: String,
    data: String,
    folder: String,
    file_stem: String,
) -> docs::ExportResult {
    docs::save_data(&target, &data, Path::new(&folder), &file_stem)
}

fn sanitize_ics_file_name(file_name: &str) -> String {
    let base = Path::new(file_name)
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("event.ics");
    let sanitized: String = base
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        .collect();
    let sanitized = sanitized.trim_start_matches('.').to_string();
    if !sanitized.is_empty() && sanitized.to_ascii_lowercase().ends_with(".ics") {
        return sanitized;
    }
    let stem = if sanitized.is_empty() {
        "event".to_string()
    } else {
        sanitized
    };
    format!("{stem}.ics")
}

/// Fails when no wiki folder is open so the sync adaptor does not report `isReady` and queue saves
/// that would only error with "No wiki is currently open".
#[tauri::command]
fn tw_get_status(state: State<'_, AppHost>, window_label: Option<String>) -> AppResult<TwStatus> {
    let core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    let store = core.wiki_store_for_invocation(label.as_str())?;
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
fn tw_get_skinny_tiddlers(
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<Vec<TwFields>> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    // The syncer polls this, so it is where edits made outside the app show up.
    core.reload_and_record_external_edits(label.as_str())?;
    Ok(core
        .wiki_store_for_invocation(label.as_str())?
        .get_skinny_tiddlers())
}

#[tauri::command]
fn tw_reload_wiki_store(state: State<'_, AppHost>, window_label: Option<String>) -> AppResult<()> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    core.reload_wiki_from_disk_for_window(label.as_str())
}

/// What loading the wiki did about files that share a title.
#[tauri::command]
fn wiki_file_warnings(
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<Vec<String>> {
    let core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    Ok(core
        .wiki_store_for_invocation(label.as_str())?
        .file_warnings())
}

#[tauri::command]
fn tw_get_tiddler(
    title: String,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<TwFields> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    if let Ok(fields) = core
        .wiki_store_for_invocation(label.as_str())?
        .window_tiddler(&title)
    {
        return Ok(fields);
    }
    core.reload_and_record_external_edits(label.as_str())?;
    core.wiki_store_for_invocation(label.as_str())?
        .window_tiddler(&title)
}

/// Queues a local save for upload when the wiki is linked to a sync server.
/// Best-effort like history: a failure is logged and never fails the save.
fn record_sync_save(
    connection: &rusqlite::Connection,
    wiki_root: &str,
    title: &str,
    old: Option<&TwFields>,
    new: &TwFields,
) {
    if let Err(error) =
        sync::local::record_save(connection, wiki_root, title, old, new, sync_wall_ms())
    {
        eprintln!("[tiddly] sync: could not queue save of {title:?}: {error}");
    }
}

fn record_sync_delete(
    connection: &rusqlite::Connection,
    wiki_root: &str,
    title: &str,
    old: &TwFields,
) {
    if let Err(error) =
        sync::local::record_delete(connection, wiki_root, title, old, sync_wall_ms())
    {
        eprintln!("[tiddly] sync: could not queue delete of {title:?}: {error}");
    }
}

fn sync_wall_ms() -> u64 {
    chrono::Utc::now().timestamp_millis().max(0) as u64
}

#[tauri::command]
fn tw_put_tiddler(
    title: String,
    fields: TwFields,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<TwPutTiddlerResult> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    let (result, saved_fields, wiki_root, fields_before_save) = {
        let store = core.wiki_store_for_invocation_mut(label.as_str())?;
        let fields_before_save = store.get_tiddler(&title).ok();
        let result = store.save_tiddler(&title, fields)?;
        let saved_fields = store.get_tiddler(&title).ok();
        let wiki_root = store.wiki_root().display().to_string();
        (result, saved_fields, wiki_root, fields_before_save)
    };
    if let Some(saved_fields) = &saved_fields {
        let now = tw_timestamp_now();
        let _ = rag::incremental_upsert(
            PathBuf::from(&wiki_root).as_path(),
            &title,
            saved_fields,
            &now,
        );
        if let Ok(connection) = core.connection() {
            let _ = graph::incremental_upsert(&connection, &wiki_root, &title, saved_fields, &now);
            let _ = history::record_snapshot(
                &connection,
                &wiki_root,
                &title,
                saved_fields,
                history::CHANGE_TYPE_SAVE,
                &now,
            );
            record_sync_save(
                &connection,
                &wiki_root,
                &title,
                fields_before_save.as_ref(),
                saved_fields,
            );
        }
        if state.workflows_enabled.load(Ordering::Relaxed) {
            run_due_onsave_workflows(&mut core, label.as_str(), &title, saved_fields, &wiki_root);
        }
    }
    Ok(result)
}

/// Runs every enabled `onSave`-triggered workflow whose filter matches the tiddler that was
/// just saved (see `workflows::matches_onsave`). Best-effort: a workflow that errors during
/// execution is still recorded to history (see `workflows::run_workflow`), and a workflow
/// that can't be looked up or run at all is silently skipped rather than failing the save.
fn run_due_onsave_workflows(
    core: &mut AppCore,
    label: &str,
    saved_title: &str,
    saved_fields: &TwFields,
    wiki_root: &str,
) {
    let due_titles = {
        let Ok(store) = core.wiki_store_for_invocation(label) else {
            return;
        };
        workflows::matches_onsave(store, saved_title, saved_fields)
    };
    for workflow_title in due_titles {
        let started_at = tw_timestamp_now();
        let outcome = core.run_workflow_for_window(label, &workflow_title, &started_at);
        let Ok(outcome) = outcome else { continue };
        let finished_at = tw_timestamp_now();
        for (touched_title, touched_fields) in &outcome.touched {
            let _ = rag::incremental_upsert(
                PathBuf::from(wiki_root).as_path(),
                touched_title,
                touched_fields,
                &finished_at,
            );
            if let Ok(connection) = core.connection() {
                let _ = graph::incremental_upsert(
                    &connection,
                    wiki_root,
                    touched_title,
                    touched_fields,
                    &finished_at,
                );
            }
        }
        if let Ok(connection) = core.connection() {
            let _ = workflows::record_run(
                &connection,
                wiki_root,
                &workflow_title,
                &started_at,
                &finished_at,
                &outcome.status,
                &outcome.message,
                outcome.actions_run,
            );
        }
    }
}

/// Lets interval, daily and on-save workflows run, or stops them.
#[tauri::command]
fn set_workflows_enabled(enabled: bool, state: State<'_, AppHost>) -> AppResult<()> {
    state.workflows_enabled.store(enabled, Ordering::Relaxed);
    Ok(())
}

#[tauri::command]
fn workflow_run_now(
    title: String,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<workflows::WorkflowRunRecord> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    let started_at = tw_timestamp_now();
    let outcome = core.run_workflow_for_window(label.as_str(), &title, &started_at)?;
    let wiki_root = core
        .wiki_store_for_invocation(label.as_str())?
        .wiki_root()
        .display()
        .to_string();
    let finished_at = tw_timestamp_now();
    for (touched_title, touched_fields) in &outcome.touched {
        let _ = rag::incremental_upsert(
            PathBuf::from(&wiki_root).as_path(),
            touched_title,
            touched_fields,
            &finished_at,
        );
        if let Ok(connection) = core.connection() {
            let _ = graph::incremental_upsert(
                &connection,
                &wiki_root,
                touched_title,
                touched_fields,
                &finished_at,
            );
        }
    }
    let connection = core.connection()?;
    let id = workflows::record_run(
        &connection,
        &wiki_root,
        &title,
        &started_at,
        &finished_at,
        &outcome.status,
        &outcome.message,
        outcome.actions_run,
    )?;
    Ok(workflows::WorkflowRunRecord {
        id,
        workflow_title: title,
        started_at,
        finished_at,
        status: outcome.status,
        message: outcome.message,
        actions_run: outcome.actions_run as i64,
    })
}

#[tauri::command]
fn workflow_history(
    title: Option<String>,
    limit: Option<usize>,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<Vec<workflows::WorkflowRunRecord>> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    let wiki_root = {
        let store = core.wiki_store_for_invocation_mut(label.as_str())?;
        store.wiki_root().display().to_string()
    };
    let connection = core.connection()?;
    workflows::history(
        &connection,
        &wiki_root,
        title.as_deref(),
        limit.unwrap_or(50),
    )
}

/// Watches the folders of open wikis and tells their windows when another
/// program changed the files, without waiting for the syncer's poll.
#[cfg(desktop)]
fn spawn_wiki_watcher(app: AppHandle) {
    let emitter = app.clone();
    let mut watch = wiki_watch::WikiWatch::new(StdDuration::from_millis(300), move |root| {
        let edited = match emitter.state::<AppHost>().core.lock() {
            Ok(mut core) => core.windows_with_outside_edits(root),
            Err(_) => return,
        };
        // An unreadable file is reported by the next poll.
        for label in edited.unwrap_or_default() {
            let _ = emitter.emit_to(label.as_str(), WIKI_FILES_CHANGED_EVENT, ());
        }
    });
    thread::spawn(move || loop {
        let open = match app.state::<AppHost>().core.lock() {
            Ok(core) => core.open_wiki_roots(),
            Err(_) => return,
        };
        watch.reconcile(open);
        thread::sleep(StdDuration::from_secs(WIKI_WATCH_RECONCILE_SECS));
    });
}

/// Background scheduler: ticks every [`WORKFLOW_TICK_INTERVAL_SECS`]. Each tick first tops up
/// the job queue with every enabled interval/daily workflow's next occurrence
/// (`workflows::populate_jobs` — this is the "regular interval" the queue is populated in
/// advance at), then dispatches whatever in that queue has actually become due
/// (`workflows::dispatch_due_jobs`), running it on the matching wiki and emitting
/// [`WORKFLOW_RUN_EVENT`] so an open window can refresh its history view. A dedicated OS thread
/// (rather than an async task) keeps this independent of any particular async runtime setup;
/// each tick briefly locks `AppHost::core`, matching every other command.
fn spawn_workflow_scheduler(app: AppHandle) {
    thread::spawn(move || loop {
        thread::sleep(StdDuration::from_secs(WORKFLOW_TICK_INTERVAL_SECS));
        run_workflow_tick(&app);
    });
}

fn run_workflow_tick(app: &AppHandle) {
    let host = app.state::<AppHost>();
    if !host.workflows_enabled.load(Ordering::Relaxed) {
        return;
    }
    let Ok(mut core) = host.core.lock() else {
        return;
    };
    let now = Utc::now().naive_utc();

    for wiki_id in core.active_wiki_ids() {
        let Ok(connection) = core.connection() else {
            continue;
        };
        let wiki_root = match core.wiki_store_by_id(&wiki_id) {
            Ok(store) => store.wiki_root().display().to_string(),
            Err(_) => continue,
        };

        if let Ok(store) = core.wiki_store_by_id(&wiki_id) {
            let _ = workflows::populate_jobs(&connection, store, &wiki_root, now);
        }

        let dispatched = {
            let Ok(store) = core.wiki_store_by_id_mut(&wiki_id) else {
                continue;
            };
            match workflows::dispatch_due_jobs(&connection, store, &wiki_root, now) {
                Ok(dispatched) => dispatched,
                Err(_) => continue,
            }
        };

        for workflows::DispatchedJob {
            workflow_title,
            outcome,
            started_at,
            finished_at,
        } in dispatched
        {
            for (touched_title, touched_fields) in &outcome.touched {
                let _ = rag::incremental_upsert(
                    PathBuf::from(&wiki_root).as_path(),
                    touched_title,
                    touched_fields,
                    &finished_at,
                );
                if let Ok(graph_connection) = core.connection() {
                    let _ = graph::incremental_upsert(
                        &graph_connection,
                        &wiki_root,
                        touched_title,
                        touched_fields,
                        &finished_at,
                    );
                }
            }
            let _ = workflows::record_run(
                &connection,
                &wiki_root,
                &workflow_title,
                &started_at,
                &finished_at,
                &outcome.status,
                &outcome.message,
                outcome.actions_run,
            );
            let _ = app.emit(
                WORKFLOW_RUN_EVENT,
                serde_json::json!({
                    "wikiId": wiki_id,
                    "workflowTitle": workflow_title,
                    "status": outcome.status,
                }),
            );
        }
    }
}

#[tauri::command]
fn tw_delete_tiddler(
    title: String,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<()> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    let (wiki_root, fields_before_delete) = {
        let store = core.wiki_store_for_invocation_mut(label.as_str())?;
        let fields_before_delete = store.get_tiddler(&title).ok();
        store.delete_tiddler(&title)?;
        let wiki_root = store.wiki_root().display().to_string();
        let _ = rag::incremental_delete(store.wiki_root(), &title, &tw_timestamp_now());
        (wiki_root, fields_before_delete)
    };
    if let Ok(connection) = core.connection() {
        let now = tw_timestamp_now();
        let _ = graph::incremental_delete(&connection, &wiki_root, &title, &now);
        if let Some(fields_before_delete) = fields_before_delete {
            let _ = history::record_snapshot(
                &connection,
                &wiki_root,
                &title,
                &fields_before_delete,
                history::CHANGE_TYPE_DELETE,
                &now,
            );
            record_sync_delete(&connection, &wiki_root, &title, &fields_before_delete);
        }
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ImportedTiddlerFileError {
    path: String,
    message: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ImportTiddlerFilesResult {
    imported: Vec<String>,
    errors: Vec<ImportedTiddlerFileError>,
    notices: Vec<String>,
    cards: usize,
    counted: Vec<String>,
}

/// Reads a dropped Obsidian `.canvas` file. The shell converts it into canvas tiddlers in
/// TypeScript (`json-canvas-import.ts`), so this only hands back the text, and refuses any
/// other kind of file.
fn read_canvas_source(path: &Path) -> AppResult<String> {
    let is_canvas = path
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("canvas"));
    if !is_canvas {
        return Err(format!("Not a .canvas file: {}", path.display()));
    }
    fs::read_to_string(path).map_err(|error| error.to_string())
}

/// File types a workshop plugin can carry. Keep in step with `tiddly-workshop/assets.ts`.
const PLUGIN_ASSET_TYPES: [&str; 12] = [
    "png", "jpg", "jpeg", "gif", "webp", "mp3", "svg", "css", "json", "csv", "txt", "md",
];
const PLUGIN_ASSET_LIMIT: u64 = 2 * 1024 * 1024;

/// Reads a file dropped on the plugin workshop, as base64. Tauri hands a drop to the shell
/// as paths only. Refuses other types and large files.
fn read_plugin_asset(path: &Path) -> AppResult<String> {
    use base64::Engine;
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let known = path
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| PLUGIN_ASSET_TYPES.contains(&ext.to_ascii_lowercase().as_str()));
    if !known {
        return Err(format!(
            "{name} cannot be added. Use PNG, JPG, GIF, WebP, SVG, MP3, CSS, JSON, CSV, TXT or MD files."
        ));
    }
    let size = fs::metadata(path).map_err(|error| error.to_string())?.len();
    if size > PLUGIN_ASSET_LIMIT {
        return Err(format!("{name} is larger than 2 MB."));
    }
    let bytes = fs::read(path).map_err(|error| error.to_string())?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

#[tauri::command]
fn read_plugin_asset_file(path: String) -> AppResult<String> {
    read_plugin_asset(Path::new(&path))
}

#[tauri::command]
fn read_canvas_file(path: String) -> AppResult<String> {
    read_canvas_source(Path::new(&path))
}

/// Every tiddler of the active wiki with all its fields, for the pub.tiddly.app site builder.
/// Images come without their bytes: `publish_upload` reads those of the images a page shows.
#[tauri::command]
fn publish_tiddlers(
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<Vec<TwFields>> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    let (_, mut all) = core.notes_on_disk(label.as_str())?;
    all.extend(
        core.wiki_store_for_invocation(label.as_str())?
            .image_snapshot(),
    );
    Ok(publish::all_tiddlers(all))
}

/// Uploads a built site to presigned R2 URLs; poll `publish_upload_progress` meanwhile.
#[tauri::command]
async fn publish_upload(
    mut files: Vec<publish::PublishFile>,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<()> {
    if files.iter().any(|file| file.tiddler.is_some()) {
        let core = state.core.lock().map_err(|error| error.to_string())?;
        let label = window_label_from_invoke(window_label);
        let store = core.wiki_store_for_invocation(label.as_str())?;
        for file in &mut files {
            if let Some(title) = &file.tiddler {
                let image = store.get_tiddler(title)?;
                let text = image.get("text").map(String::as_str).unwrap_or_default();
                file.bytes = Some(app_core::image_bytes(text));
            }
        }
    }
    tauri::async_runtime::spawn_blocking(move || {
        publish::upload(&files, publish::http_put, |progress| {
            if let Ok(mut p) = publish::PROGRESS.lock() {
                *p = progress;
            }
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
fn publish_upload_progress() -> AppResult<publish::PublishProgress> {
    publish::PROGRESS
        .lock()
        .map(|p| *p)
        .map_err(|error| error.to_string())
}

/// Imports dropped `.tid` / `.json` files into the active wiki. The frontend feeds this the
/// `paths` from a native window drag-drop event — including tiddlers dragged in from a
/// browser-hosted TiddlyWiki, since browsers materialize a dragged tiddler as a real file for
/// the OS to hand off to other applications.
#[tauri::command]
fn import_tiddler_files(
    paths: Vec<String>,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<ImportTiddlerFilesResult> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    let mut imported: Vec<String> = Vec::new();
    let mut errors: Vec<ImportedTiddlerFileError> = Vec::new();
    let mut to_index: Vec<(String, TwFields)> = Vec::new();
    let mut notices: Vec<String> = Vec::new();
    let mut cards = 0;
    let mut counted = Vec::new();
    let wiki_root = {
        let store = core.wiki_store_for_invocation_mut(label.as_str())?;
        for path in &paths {
            match store.import_file(Path::new(path)) {
                Ok(titles) => {
                    for title in titles {
                        if let Ok(fields) = store.get_tiddler(&title) {
                            to_index.push((title.clone(), fields));
                        }
                        imported.push(title);
                    }
                }
                Err(message) => errors.push(ImportedTiddlerFileError {
                    path: path.clone(),
                    message,
                }),
            }
        }
        notices.append(&mut store.import_notices);
        cards += std::mem::take(&mut store.import_cards);
        counted.append(&mut store.import_counted);
        store.wiki_root().display().to_string()
    };
    let now = tw_timestamp_now();
    let _ = rag::incremental_upsert_all(Path::new(&wiki_root), &to_index, &now);
    if let Ok(connection) = core.connection() {
        record_imported(&connection, &wiki_root, &to_index, &now);
    }
    Ok(ImportTiddlerFilesResult {
        imported,
        errors,
        notices,
        cards,
        counted,
    })
}

/// The graph, history and sync records of imported notes, in one database transaction.
fn record_imported(
    connection: &rusqlite::Connection,
    wiki_root: &str,
    notes: &[(String, TwFields)],
    now: &str,
) {
    let recorded = sync::store::atomic(connection, |connection| {
        for (title, fields) in notes {
            let _ = graph::incremental_upsert(connection, wiki_root, title, fields, now);
            let _ = history::record_snapshot(
                connection,
                wiki_root,
                title,
                fields,
                history::CHANGE_TYPE_SAVE,
                now,
            );
            record_sync_save(connection, wiki_root, title, None, fields);
        }
        Ok(())
    });
    if let Err(error) = recorded {
        eprintln!("[tiddly] import: could not record the imported notes: {error}");
    }
}

/// Lists plugin tiddlers in the wiki folder and the titles marked disabled. Shell-only
/// (Settings dialog): not a syncadaptor command.
#[tauri::command]
fn list_plugins(state: State<'_, AppHost>, window_label: Option<String>) -> AppResult<PluginList> {
    let core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    Ok(core
        .wiki_store_for_invocation(label.as_str())?
        .list_plugins())
}

/// Whether the open wiki stores notes as Markdown files. Shell-only (Settings dialog).
#[tauri::command]
fn get_markdown_storage(
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<MarkdownStorageState> {
    let core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    Ok(core
        .wiki_store_for_invocation(label.as_str())?
        .markdown_storage())
}

/// Every heading of every `.org` file in the open wiki, as agenda items. Shell-only.
#[tauri::command]
fn org_items(state: State<'_, AppHost>, window_label: Option<String>) -> AppResult<Vec<OrgItem>> {
    let core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    Ok(core.wiki_store_for_invocation(label.as_str())?.org_items())
}

/// Sets a heading's TODO keyword, priority or planning dates by patching its `.org` file.
#[tauri::command]
fn org_item_update(
    update: OrgItemUpdate,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<OrgItem> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    core.wiki_store_for_invocation_mut(label.as_str())?
        .org_item_update(&update)
}

/// Resolves an Org `id:` or `denote:` link to `Title` or `Title#Heading`. Shell-only.
#[tauri::command]
fn org_resolve_link(
    link: String,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<Option<String>> {
    let core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    Ok(core
        .wiki_store_for_invocation(label.as_str())?
        .resolve_org_link(&link))
}

/// Turns Markdown storage on or off for the open wiki via its config tiddler. Notes change
/// format the next time they are saved.
#[tauri::command]
fn set_markdown_storage(
    enabled: bool,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<MarkdownStorageState> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    let (wiki_root, before, after, result) = {
        let store = core.wiki_store_for_invocation_mut(label.as_str())?;
        let before = store.get_tiddler(MARKDOWN_STORAGE_SETTING).ok();
        store.set_markdown_storage(enabled)?;
        let after = store.get_tiddler(MARKDOWN_STORAGE_SETTING)?;
        (
            store.wiki_root().display().to_string(),
            before,
            after,
            store.markdown_storage(),
        )
    };
    if let Ok(connection) = core.connection() {
        record_sync_save(
            &connection,
            &wiki_root,
            MARKDOWN_STORAGE_SETTING,
            before.as_ref(),
            &after,
        );
    }
    Ok(result)
}

/// Marks a plugin disabled or enabled via `$:/config/Plugins/Disabled/<title>`. The change
/// applies the next time the wiki boots.
#[tauri::command]
fn set_plugin_disabled(
    title: String,
    disabled: bool,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<()> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    let config_titles = disabled_config_titles(title.trim());
    let (wiki_root, before, after) = {
        let store = core.wiki_store_for_invocation_mut(label.as_str())?;
        let read = |store: &app_core::WikiStore| -> Vec<Option<TwFields>> {
            config_titles
                .iter()
                .map(|config_title| store.get_tiddler(config_title).ok())
                .collect()
        };
        let before = read(store);
        store.set_plugin_disabled(&title, disabled)?;
        let after = read(store);
        (store.wiki_root().display().to_string(), before, after)
    };
    if let Ok(connection) = core.connection() {
        for ((config_title, before), after) in config_titles.iter().zip(&before).zip(&after) {
            match after {
                Some(fields) if before.as_ref() != Some(fields) => record_sync_save(
                    &connection,
                    &wiki_root,
                    config_title,
                    before.as_ref(),
                    fields,
                ),
                None => {
                    if let Some(before) = before {
                        record_sync_delete(&connection, &wiki_root, config_title, before)
                    }
                }
                _ => {}
            }
        }
    }
    Ok(())
}

/// The keys whose approvals count for this user: the signed-in user's key (derived from
/// their account identity key, so it is the same on each of their devices) first, then
/// this wiki's local key. Takes the sync lock alone, never under the core lock.
fn plugin_approval_keys(state: &AppHost, wiki_root: &str) -> AppResult<Vec<ApprovalKey>> {
    let user_secret = state
        .sync
        .lock()
        .map_err(|error| error.to_string())?
        .local_keys(&state.secrets)
        .ok()
        .map(|keys| keys.identity.secret());
    let mut keys: Vec<ApprovalKey> = user_secret.iter().map(user_approval_key).collect();
    keys.push(approval_key(&state.secrets, wiki_root)?);
    Ok(keys)
}

fn invocation_wiki_root(state: &AppHost, label: &str) -> AppResult<String> {
    let core = state.core.lock().map_err(|error| error.to_string())?;
    Ok(core
        .wiki_store_for_invocation(label)?
        .wiki_root()
        .display()
        .to_string())
}

/// Plugin packs to preload before boot, and titles to boot disabled (user-disabled or
/// pending approval). Shell-only: the React shell reads it before mounting the iframe.
#[tauri::command]
fn plugin_boot_state(
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<PluginBootState> {
    let label = window_label_from_invoke(window_label);
    let keys = plugin_approval_keys(&state, &invocation_wiki_root(&state, &label)?)?;
    let core = state.core.lock().map_err(|error| error.to_string())?;
    Ok(core
        .wiki_store_for_invocation(label.as_str())?
        .plugin_boot_state(&keys))
}

/// A plugin pack's fields to review, with the hash to pass to `approve_plugin`. Shell-only.
#[tauri::command]
fn plugin_review(
    title: String,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<PluginReview> {
    let core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    core.wiki_store_for_invocation(label.as_str())?
        .plugin_review(&title)
}

/// Approves a plugin pack so it loads at the next boot, if its content still has the `hash`
/// that `plugin_review` returned. Shell-only: only the review dialog calls it, never the
/// iframe or an agent tool. The user agrees in a native dialog first.
#[tauri::command(async)]
fn approve_plugin(
    title: String,
    hash: String,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<()> {
    approve_pack(
        &state,
        &window_label_from_invoke(window_label),
        &title,
        &hash,
    )
}

fn approve_pack(state: &AppHost, label: &str, title: &str, hash: &str) -> AppResult<()> {
    let wiki_root = invocation_wiki_root(state, label)?;
    // No question about content the user did not review.
    let reviewed = state
        .core
        .lock()
        .map_err(|error| error.to_string())?
        .wiki_store_for_invocation(label)?
        .plugin_review(title)?;
    if reviewed.hash != hash {
        return Err(format!("{title} changed after it was reviewed"));
    }
    state.confirm.require(
        &format!(
            "Approve the plugin \"{}\"?\n\nAfter a reload it runs in your wiki with the same \
             access as Tiddly. If it has JavaScript, it can run code on this device.",
            confirm::one_line(title)
        ),
        "Approve plugin",
    )?;
    if invocation_wiki_root(state, label)? != wiki_root {
        return Err("The window opened another wiki. Nothing was approved.".into());
    }
    let key = plugin_approval_keys(state, &wiki_root)?[0];
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let (approval_title, before, after) = {
        let store = core.wiki_store_for_invocation_mut(label)?;
        let before = store.approval_for(&key, title);
        let approval_title = store.approve_plugin(&key, title, hash)?;
        let after = store.get_tiddler(&approval_title)?;
        (approval_title, before, after)
    };
    if let Ok(connection) = core.connection() {
        record_sync_save(
            &connection,
            &wiki_root,
            &approval_title,
            before.as_ref(),
            &after,
        );
    }
    Ok(())
}

/// Saves a plugin pack as a `.json` file the user picks, for sharing. The file imports
/// back by drag and drop, and lands pending review. Shell-only. Returns the saved path.
#[tauri::command]
async fn export_plugin(
    title: String,
    app: AppHandle,
    window_label: Option<String>,
) -> AppResult<Option<String>> {
    let json = {
        let host = app.state::<AppHost>();
        let core = host.core.lock().map_err(|error| error.to_string())?;
        let label = window_label_from_invoke(window_label);
        core.wiki_store_for_invocation(label.as_str())?
            .export_plugin_json(&title)?
    };
    let slug = title.rsplit('/').next().unwrap_or("plugin").to_string();
    let (sender, mut receiver) = channel(1);
    app.dialog()
        .file()
        .add_filter("TiddlyWiki plugin", &["json"])
        .set_file_name(format!("{slug}.json"))
        .save_file(move |path| {
            let _ = sender.try_send(path);
        });
    let Some(path) = receiver.recv().await.flatten() else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|error| error.to_string())?;
    fs::write(&path, json).map_err(|error| error.to_string())?;
    Ok(Some(path.display().to_string()))
}

/// Runs a code block through a local interpreter in the invoking window's wiki root.
/// Shell-only; desktop only. Refused unless code blocks are allowed on this device; each
/// run is logged with the block's hash. Trust prompts are the caller's job: this command
/// never runs on its own, only when the user clicks Run.
#[tauri::command]
async fn babel_run(
    request: babel::BabelRequest,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<babel::BabelResponse> {
    let (root, wiki_id, connection) = {
        let core = state.core.lock().map_err(|error| error.to_string())?;
        let label = window_label_from_invoke(window_label);
        let root = core
            .wiki_store_for_invocation(label.as_str())?
            .wiki_root()
            .to_path_buf();
        (
            root,
            core.wiki_id_for_invocation(label.as_str())?,
            core.connection()?,
        )
    };
    if !babel_trust::is_enabled(&connection)? {
        return Err(
            "Code blocks are not allowed to run on this device. Turn this on in Settings.".into(),
        );
    }
    let hash = babel_trust::block_hash(&request.lang, &request.header_args, &request.code);
    let (title, lang) = (request.title.clone(), request.lang.clone());
    let response = tauri::async_runtime::spawn_blocking(move || babel::run(&root, request))
        .await
        .map_err(|error| error.to_string())??;
    let run = babel_trust::BabelRunRecord {
        title,
        hash,
        lang,
        exit_code: response.exit_code,
        timed_out: response.timed_out,
        duration_ms: response.duration_ms,
        ran_at: tw_timestamp_now(),
    };
    babel_trust::record_run(&connection, &wiki_id, &run)?;
    Ok(response)
}

/// Stops the code block run with this id, and the programs it started.
#[tauri::command]
fn babel_stop(run_id: String) -> AppResult<()> {
    babel::stop(&run_id);
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BabelSettings {
    enabled: bool,
}

/// Device setting: whether code blocks may run here. Off by default; never synced.
#[tauri::command]
fn babel_settings_get(state: State<'_, AppHost>) -> AppResult<BabelSettings> {
    let connection = state
        .core
        .lock()
        .map_err(|error| error.to_string())?
        .connection()?;
    Ok(BabelSettings {
        enabled: babel_trust::is_enabled(&connection)?,
    })
}

#[tauri::command]
fn babel_settings_set(enabled: bool, state: State<'_, AppHost>) -> AppResult<BabelSettings> {
    let connection = state
        .core
        .lock()
        .map_err(|error| error.to_string())?
        .connection()?;
    babel_trust::set_enabled(&connection, enabled)?;
    if !enabled {
        babel_driver::SESSIONS.end_all();
    }
    Ok(BabelSettings { enabled })
}

/// Settings: how many blocks this device trusts.
#[tauri::command]
fn babel_trust_count(state: State<'_, AppHost>) -> AppResult<usize> {
    let connection = state
        .core
        .lock()
        .map_err(|error| error.to_string())?
        .connection()?;
    babel_trust::trusted_count(&connection)
}

/// Settings: drops the trust in every block. Returns how many were dropped.
#[tauri::command]
fn babel_trust_forget(state: State<'_, AppHost>) -> AppResult<usize> {
    let connection = state
        .core
        .lock()
        .map_err(|error| error.to_string())?
        .connection()?;
    babel_trust::forget_all(&connection)
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct BabelBlockRef {
    title: String,
    lang: String,
    #[serde(default)]
    header_args: String,
    code: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BabelTrust {
    hash: String,
    trusted: bool,
}

fn babel_trust_context(
    state: &AppHost,
    window_label: Option<String>,
) -> AppResult<(String, rusqlite::Connection)> {
    let core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    Ok((
        core.wiki_id_for_invocation(label.as_str())?,
        core.connection()?,
    ))
}

/// Whether this device trusts the block (wiki, title, hash of lang + header args + code).
#[tauri::command]
fn babel_trust_check(
    block: BabelBlockRef,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<BabelTrust> {
    let (wiki_id, connection) = babel_trust_context(&state, window_label)?;
    let hash = babel_trust::block_hash(&block.lang, &block.header_args, &block.code);
    let trusted = babel_trust::is_trusted(&connection, &wiki_id, &block.title, &hash)?;
    Ok(BabelTrust { hash, trusted })
}

/// Trusts the block as it is now; any edit changes the hash and asks again.
#[tauri::command]
fn babel_trust_grant(
    block: BabelBlockRef,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<BabelTrust> {
    let (wiki_id, connection) = babel_trust_context(&state, window_label)?;
    let hash = babel_trust::block_hash(&block.lang, &block.header_args, &block.code);
    babel_trust::grant(
        &connection,
        &wiki_id,
        &block.title,
        &hash,
        &tw_timestamp_now(),
    )?;
    Ok(BabelTrust {
        hash,
        trusted: true,
    })
}

/// Run log for the invoking window's wiki, newest first.
#[tauri::command]
fn babel_runs_list(
    title: Option<String>,
    limit: Option<u32>,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<Vec<babel_trust::BabelRunRecord>> {
    let (wiki_id, connection) = babel_trust_context(&state, window_label)?;
    babel_trust::list_runs(
        &connection,
        &wiki_id,
        title.as_deref(),
        limit.unwrap_or(100),
    )
}

fn registry_auth(state: &AppHost) -> AppResult<ai_hosted::HostedAuth> {
    ai::hosted_auth(state)?.ok_or_else(|| "Sign in to use the plugin registry.".to_string())
}

fn registry_json(call: &ai_http::HttpCall) -> AppResult<serde_json::Value> {
    let mut body = String::new();
    std::io::Read::read_to_string(&mut ai_http::send(call)?, &mut body)
        .map_err(|error| error.to_string())?;
    serde_json::from_str(&body).map_err(|error| error.to_string())
}

/// Plugins in the registry, newest first. Shell-only (the Browse dialog and agent tools).
#[tauri::command]
async fn registry_search(
    query: String,
    state: State<'_, AppHost>,
) -> AppResult<Vec<registry::RegistryListing>> {
    let call = registry::search_call(&registry_auth(&state)?, &query);
    let body = tauri::async_runtime::spawn_blocking(move || registry_json(&call))
        .await
        .map_err(|error| error.to_string())??;
    serde_json::from_value(body).map_err(|error| error.to_string())
}

/// Downloads a registry plugin into the wiki folder, where it waits for review like any
/// other new pack. Shell-only. Returns the installed title.
#[tauri::command]
async fn registry_install(
    slug: String,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<String> {
    let call = registry::pack_call(&registry_auth(&state)?, &slug);
    let body = tauri::async_runtime::spawn_blocking(move || registry_json(&call))
        .await
        .map_err(|error| error.to_string())??;
    let row = body
        .as_array()
        .and_then(|rows| rows.first())
        .ok_or("No such plugin in the registry.")?;
    let fields = registry::verify_download(&slug, row)?;
    save_downloaded_pack(&state, window_label, fields)
}

/// Saves a downloaded plugin pack into the wiki folder, where it waits for review.
fn save_downloaded_pack(
    state: &AppHost,
    window_label: Option<String>,
    fields: TwFields,
) -> AppResult<String> {
    let title = fields.get("title").cloned().unwrap_or_default();
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    let (wiki_root, before, after) = {
        let store = core.wiki_store_for_invocation_mut(label.as_str())?;
        let before = store.get_tiddler(&title).ok();
        store.save_tiddler(&title, fields)?;
        (
            store.wiki_root().display().to_string(),
            before,
            store.get_tiddler(&title)?,
        )
    };
    if let Ok(connection) = core.connection() {
        let _ = history::record_snapshot(
            &connection,
            &wiki_root,
            &title,
            &after,
            history::CHANGE_TYPE_SAVE,
            &tw_timestamp_now(),
        );
        record_sync_save(&connection, &wiki_root, &title, before.as_ref(), &after);
    }
    Ok(title)
}

/// First-party plugins and themes from the pinned catalog. Shell-only; no sign-in.
#[tauri::command]
async fn catalog_list() -> AppResult<Vec<catalog::CatalogEntry>> {
    tauri::async_runtime::spawn_blocking(|| catalog::parse(&catalog::load(&catalog::location())?))
        .await
        .map_err(|error| error.to_string())?
}

/// Downloads a catalog pack and saves it only when its SHA-256 matches the catalog. It
/// then waits for review like any other new pack. Shell-only. Returns the installed title.
#[tauri::command]
async fn catalog_install(
    id: String,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<String> {
    let fields = tauri::async_runtime::spawn_blocking(move || {
        let location = catalog::location();
        let entry = catalog::parse(&catalog::load(&location)?)?
            .into_iter()
            .find(|entry| entry.id == id)
            .ok_or_else(|| format!("{id} is not in the plugin catalog."))?;
        if !catalog::pack_allowed(&location, &entry.url) {
            return Err(format!("{} is not served over HTTPS.", entry.url));
        }
        catalog::verify_pack(&entry, &catalog::load(&entry.url)?)
    })
    .await
    .map_err(|error| error.to_string())??;
    save_downloaded_pack(&state, window_label, fields)
}

#[derive(Serialize)]
struct RegistryPublished {
    slug: String,
    version: String,
}

/// Publishes a user plugin's current content to the registry. Shell-only: the UI asks
/// the user to confirm first, for agent requests too.
#[tauri::command]
async fn registry_publish(
    title: String,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<RegistryPublished> {
    let fields = {
        let core = state.core.lock().map_err(|error| error.to_string())?;
        let label = window_label_from_invoke(window_label);
        core.wiki_store_for_invocation(label.as_str())?
            .get_tiddler(&title)?
    };
    let (slug, pack) = registry::to_registry_pack(&fields)?;
    let call = registry::publish_call(&registry_auth(&state)?, &slug, &fields, &pack);
    let body = tauri::async_runtime::spawn_blocking(move || registry_json(&call))
        .await
        .map_err(|error| error.to_string())??;
    let version = body["version"].as_str().unwrap_or_default().to_string();
    Ok(RegistryPublished { slug, version })
}

/// The app's agent tool channel (see [`tool_channel`]).
pub(crate) struct ToolChannelState(pub Arc<tool_channel::ToolChannel>);

/// Emitted to a wiki window with a [`tool_channel::ToolRequest`] for its iframe to run.
pub(crate) const PLUGIN_TOOL_REQUEST_EVENT: &str = "plugin-tool-request";

/// The wiki window's answer to a [`PLUGIN_TOOL_REQUEST_EVENT`]. Shell-only.
#[tauri::command]
fn plugin_tool_reply(
    id: u64,
    result: Option<serde_json::Value>,
    error: Option<String>,
    channel: State<'_, ToolChannelState>,
) -> AppResult<()> {
    channel.0.reply(
        id,
        error.map_or_else(|| Ok(result.unwrap_or_default()), Err),
    );
    Ok(())
}

/// Runs a blocking AnkiConnect call off the async runtime's worker threads.
async fn anki_blocking<T: Send + 'static>(
    work: impl FnOnce(&str) -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(move || work(&anki::base_url()))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn anki_status() -> AppResult<anki::AnkiStatus> {
    anki_blocking(|base| Ok(anki::status(base))).await
}

#[tauri::command]
async fn anki_decks() -> AppResult<Vec<anki::AnkiDeck>> {
    anki_blocking(anki::decks).await
}

#[tauri::command]
async fn anki_due_cards(deck: String) -> AppResult<Vec<String>> {
    anki_blocking(move |base| anki::due_card_ids(base, &deck)).await
}

#[tauri::command]
async fn anki_card(card_id: String) -> AppResult<anki::AnkiCard> {
    anki_blocking(move |base| anki::card(base, &card_id)).await
}

#[tauri::command]
async fn anki_answer(
    card_id: String,
    rating: String,
    state_token: String,
    elapsed_ms: Option<u64>,
) -> AppResult<()> {
    anki_blocking(move |base| {
        anki::answer(
            base,
            &card_id,
            &rating,
            &state_token,
            elapsed_ms.unwrap_or(0),
        )
    })
    .await
}

#[tauri::command]
async fn anki_media(filename: String) -> AppResult<String> {
    anki_blocking(move |base| anki::media_data_url(base, &filename)).await
}

/// The open wiki's root and a database connection, for the `cite_*` commands.
fn cite_wiki(
    state: &AppHost,
    window_label: Option<String>,
) -> AppResult<(rusqlite::Connection, String)> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    let root = core
        .wiki_store_for_invocation_mut(label.as_str())?
        .wiki_root()
        .display()
        .to_string();
    Ok((core.connection()?, root))
}

/// Runs library work off the main thread: parsing a large library can take a while.
async fn cite_blocking<T: Send + 'static>(
    state: State<'_, AppHost>,
    window_label: Option<String>,
    work: impl FnOnce(&rusqlite::Connection, &str, &mut cite_sources::LibraryCache) -> AppResult<T>
        + Send
        + 'static,
) -> AppResult<T> {
    let (connection, root) = cite_wiki(&state, window_label)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut cache = cite_sources::shared_cache()
            .lock()
            .map_err(|error| error.to_string())?;
        work(&connection, &root, &mut cache)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn cite_status(
    connection: &rusqlite::Connection,
    root: &str,
    cache: &mut cite_sources::LibraryCache,
) -> AppResult<Vec<cite_sources::CiteSourceStatus>> {
    let paths = cite_sources::source_paths(connection, root)?;
    let mut files = cache.library(&paths).1.into_iter();
    // Keep the order the sources were added in; Zotero reports its own connection state.
    Ok(paths
        .iter()
        .filter_map(|path| {
            if path == cite_sources::ZOTERO_SOURCE {
                let zotero = zotero::status(&zotero::base_url());
                return Some(cite_sources::CiteSourceStatus {
                    path: path.clone(),
                    entries: 0,
                    error: zotero.error,
                });
            }
            files.next()
        })
        .collect())
}

#[tauri::command]
async fn cite_sources(
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<Vec<cite_sources::CiteSourceStatus>> {
    cite_blocking(state, window_label, cite_status).await
}

#[tauri::command]
async fn cite_add_source(
    path: String,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<Vec<cite_sources::CiteSourceStatus>> {
    cite_blocking(state, window_label, move |connection, root, cache| {
        cite_sources::add_source(connection, root, &path)?;
        cite_status(connection, root, cache)
    })
    .await
}

#[tauri::command]
async fn cite_remove_source(
    path: String,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<Vec<cite_sources::CiteSourceStatus>> {
    cite_blocking(state, window_label, move |connection, root, cache| {
        cite_sources::remove_source(connection, root, &path)?;
        cite_status(connection, root, cache)
    })
    .await
}

#[tauri::command]
async fn cite_library(
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<Vec<serde_json::Value>> {
    cite_blocking(state, window_label, |connection, root, cache| {
        Ok(cache
            .library(&cite_sources::source_paths(connection, root)?)
            .0)
    })
    .await
}

/// The citation styles that ship with the app; the first is the default.
#[tauri::command]
fn cite_styles() -> Vec<cite::BundledStyle> {
    cite::BUNDLED_STYLES.to_vec()
}

#[tauri::command]
async fn cite_render(
    groups: Vec<Vec<cite::CiteItem>>,
    style: Option<String>,
    saved: Option<Vec<serde_json::Value>>,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<cite::Rendered> {
    cite_blocking(state, window_label, move |connection, root, cache| {
        let style = cite::resolve_style(style.as_deref())?;
        let paths = cite_sources::source_paths(connection, root)?;
        let mut keys: Vec<String> = Vec::new();
        for item in groups.iter().flatten() {
            if !keys.contains(&item.key) {
                keys.push(item.key.clone());
            }
        }
        let saved = saved.unwrap_or_default();
        let found = cache.references(&paths, &keys, &saved, |missing| {
            zotero::export(&zotero::base_url(), missing)
        });
        let mut rendered = cite::render(&groups, &found.items, Some(&style))?;
        rendered.warning = found.warning;
        Ok(rendered)
    })
    .await
}

/// CSL items for citation keys: library files first, then Zotero when it is a source.
#[tauri::command]
async fn cite_references(
    keys: Vec<String>,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<cite_sources::Found> {
    cite_blocking(state, window_label, move |connection, root, cache| {
        let paths = cite_sources::source_paths(connection, root)?;
        Ok(cache.references(&paths, &keys, &[], |missing| {
            zotero::export(&zotero::base_url(), missing)
        }))
    })
    .await
}

async fn zotero_blocking<T: Send + 'static>(
    work: impl FnOnce(&str) -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    tauri::async_runtime::spawn_blocking(move || work(&zotero::base_url()))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn zotero_status() -> AppResult<zotero::ZoteroStatus> {
    zotero_blocking(|base| Ok(zotero::status(base))).await
}

#[tauri::command]
async fn zotero_search(query: String) -> AppResult<Vec<serde_json::Value>> {
    zotero_blocking(move |base| zotero::search(base, &query)).await
}

#[tauri::command]
async fn zotero_cayw() -> AppResult<String> {
    zotero_blocking(zotero::pick).await
}

#[tauri::command]
fn semantic_search(
    query: String,
    limit: Option<usize>,
    debug: Option<bool>,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<SemanticSearchResponse> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    let (wiki_root, notes) = core.search_notes_on_disk(label.as_str())?;
    let (hits, debug_info) = rag::search(
        &wiki_root,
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
fn rag_index_status(
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<RagIndexStatus> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    let (wiki_root, notes) = core.search_notes_on_disk(label.as_str())?;
    let status = rag::status(&wiki_root, &notes, &tw_timestamp_now())?;
    Ok(RagIndexStatus {
        ready: status.ready,
        docs_indexed: status.docs_indexed,
        chunks_indexed: status.chunks_indexed,
        last_indexed_at: status.last_indexed_at,
        mode: status.mode,
    })
}

#[tauri::command]
fn rag_reindex(
    full: Option<bool>,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<RagReindexResponse> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    let (wiki_root, notes) = core.search_notes_on_disk(label.as_str())?;
    let mode = if full.unwrap_or(false) {
        "manual_full"
    } else {
        "manual"
    };
    let _ = rag::reindex(&wiki_root, &notes, &tw_timestamp_now(), mode)?;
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
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<TwPutTiddlerResult> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    let (result, fields_before_delete, saved_fields, wiki_root_path) = {
        let store = core.wiki_store_for_invocation_mut(label.as_str())?;
        let mut fields = store.get_tiddler(&old_title)?;
        let fields_before_delete = fields.clone();
        store.delete_tiddler(&old_title)?;
        fields.remove("title");
        let result = store.save_tiddler(&new_title, fields)?;
        let saved_fields = store.get_tiddler(&new_title).ok();
        let _ = rag::incremental_delete(store.wiki_root(), &old_title, &tw_timestamp_now());
        if let Some(ref current_fields) = saved_fields {
            let _ = rag::incremental_upsert(
                store.wiki_root(),
                &new_title,
                current_fields,
                &tw_timestamp_now(),
            );
        }
        (
            result,
            fields_before_delete,
            saved_fields,
            store.wiki_root().display().to_string(),
        )
    };
    if let Ok(connection) = core.connection() {
        let now = tw_timestamp_now();
        let _ = graph::incremental_delete(&connection, &wiki_root_path, &old_title, &now);
        let _ = history::record_snapshot(
            &connection,
            &wiki_root_path,
            &old_title,
            &fields_before_delete,
            history::CHANGE_TYPE_DELETE,
            &now,
        );
        record_sync_delete(
            &connection,
            &wiki_root_path,
            &old_title,
            &fields_before_delete,
        );
        if let Some(saved_fields) = saved_fields {
            let _ = graph::incremental_upsert(
                &connection,
                &wiki_root_path,
                &new_title,
                &saved_fields,
                &now,
            );
            let _ = history::record_snapshot(
                &connection,
                &wiki_root_path,
                &new_title,
                &saved_fields,
                history::CHANGE_TYPE_SAVE,
                &now,
            );
            record_sync_save(
                &connection,
                &wiki_root_path,
                &new_title,
                None,
                &saved_fields,
            );
        }
    }
    Ok(result)
}

#[tauri::command]
fn graph_index_status(
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<GraphIndexStatus> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    let wiki_root = {
        let store = core.wiki_store_for_invocation_mut(label.as_str())?;
        store.wiki_root().display().to_string()
    };
    let connection = core.indexed_connection()?;
    let status = graph::status(&connection, &wiki_root)?;
    Ok(GraphIndexStatus {
        ready: status.ready,
        node_count: status.node_count,
        edge_count: status.edge_count,
        last_indexed_at: status.last_indexed_at,
        mode: status.mode,
        version: status.version,
    })
}

#[tauri::command]
fn graph_reindex(
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<GraphIndexStatus> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    let (wiki_root, notes) = core.notes_on_disk(label.as_str())?;
    let wiki_root = wiki_root.display().to_string();
    let connection = core.connection()?;
    graph::full_reindex(
        &connection,
        &wiki_root,
        &notes,
        &tw_timestamp_now(),
        "manual_full",
    )?;
    let status = graph::status(&connection, &wiki_root)?;
    Ok(GraphIndexStatus {
        ready: status.ready,
        node_count: status.node_count,
        edge_count: status.edge_count,
        last_indexed_at: status.last_indexed_at,
        mode: status.mode,
        version: status.version,
    })
}

#[tauri::command]
fn graph_network(
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<GraphNetworkResponse> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    let wiki_root = {
        let store = core.wiki_store_for_invocation_mut(label.as_str())?;
        store.wiki_root().display().to_string()
    };
    let connection = core.indexed_connection()?;
    let graph = graph::network(&connection, &wiki_root)?;
    Ok(GraphNetworkResponse {
        nodes: graph
            .nodes
            .into_iter()
            .map(|node| GraphNode {
                id: node.id,
                title: node.title,
                node_type: node.node_type,
                degree: node.degree,
            })
            .collect(),
        edges: graph
            .edges
            .into_iter()
            .map(|edge| GraphEdge {
                source: edge.source,
                target: edge.target,
                relation: edge.relation,
            })
            .collect(),
        stats: GraphStats {
            node_count: graph.stats.node_count,
            edge_count: graph.stats.edge_count,
        },
    })
}

#[tauri::command]
fn graph_node_detail(
    title: String,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<GraphNodeDetailResponse> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    let (wiki_root, notes) = {
        let store = core.wiki_store_for_invocation_mut(label.as_str())?;
        (
            store.wiki_root().display().to_string(),
            store.note_snapshot(),
        )
    };
    let connection = core.indexed_connection()?;
    let detail = graph::node_detail(&connection, &wiki_root, &title, &notes)?;
    Ok(GraphNodeDetailResponse {
        title: detail.title,
        tags: detail.tags,
        outgoing: detail.outgoing,
        backlinks: detail
            .backlinks
            .into_iter()
            .map(|item| GraphBacklink {
                title: item.title,
                snippet: item.snippet,
            })
            .collect(),
    })
}

#[tauri::command]
fn history_list_versions(
    title: String,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<Vec<HistoryVersionSummary>> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    let wiki_root = {
        let store = core.wiki_store_for_invocation_mut(label.as_str())?;
        store.wiki_root().display().to_string()
    };
    let connection = core.connection()?;
    let versions = history::list_versions(&connection, &wiki_root, &title)?;
    Ok(versions
        .into_iter()
        .map(|version| HistoryVersionSummary {
            id: version.id,
            change_type: version.change_type,
            snapshot_at: version.snapshot_at,
            revision: version.revision,
            author: version.author,
        })
        .collect())
}

/// One version in the wiki-wide activity feed.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HistoryActivityEntry {
    id: i64,
    title: String,
    change_type: String,
    snapshot_at: String,
    /// The member whose signed change this was; `None` when made here.
    author: Option<String>,
}

/// Recent versions across the open wiki's tiddlers, newest first.
#[tauri::command]
fn history_recent_activity(
    limit: i64,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<Vec<HistoryActivityEntry>> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    let wiki_root = core
        .wiki_store_for_invocation_mut(label.as_str())?
        .wiki_root()
        .display()
        .to_string();
    let connection = core.connection()?;
    Ok(
        history::recent_activity(&connection, &wiki_root, limit.clamp(1, 500))?
            .into_iter()
            .map(|entry| HistoryActivityEntry {
                id: entry.id,
                title: entry.title,
                change_type: entry.change_type,
                snapshot_at: entry.snapshot_at,
                author: entry.author,
            })
            .collect(),
    )
}

#[tauri::command]
fn history_get_version(
    title: String,
    version_id: i64,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<TwFields> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    let wiki_root = {
        let store = core.wiki_store_for_invocation_mut(label.as_str())?;
        store.wiki_root().display().to_string()
    };
    let connection = core.connection()?;
    history::get_version(&connection, &wiki_root, &title, version_id)
}

/// Keeps a renamed note's versions with it. The wiki calls this once `from` is deleted.
#[tauri::command]
fn history_rename(
    from: String,
    to: String,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<()> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    let wiki_root = core
        .wiki_store_for_invocation_mut(label.as_str())?
        .wiki_root()
        .display()
        .to_string();
    history::rename(&core.connection()?, &wiki_root, &from, &to)
}

/// A card of a tree keeps the place it has now, so restoring an older text does not move it.
fn keep_tree_place(mut version: TwFields, current: Option<&TwFields>) -> TwFields {
    if let Some(current) = current.filter(|fields| fields.contains_key("tree-root")) {
        for key in ["tree-root", "tree-parent", "tree-order"] {
            match current.get(key) {
                Some(value) => version.insert(key.into(), value.clone()),
                None => version.remove(key),
            };
        }
    }
    version
}

/// Restores tiddler `title` to the fields captured in history row `version_id`. The restore
/// itself is written through the normal save path, so it becomes a new `save` history entry
/// rather than mutating or removing the row it restored from -- a restore is always undoable.
#[tauri::command]
fn history_restore_version(
    title: String,
    version_id: i64,
    state: State<'_, AppHost>,
    window_label: Option<String>,
) -> AppResult<TwPutTiddlerResult> {
    let mut core = state.core.lock().map_err(|error| error.to_string())?;
    let label = window_label_from_invoke(window_label);
    let wiki_root = {
        let store = core.wiki_store_for_invocation_mut(label.as_str())?;
        store.wiki_root().display().to_string()
    };
    let version_fields = {
        let connection = core.connection()?;
        history::get_version(&connection, &wiki_root, &title, version_id)?
    };
    let (result, saved_fields, fields_before_save) = {
        let store = core.wiki_store_for_invocation_mut(label.as_str())?;
        let fields_before_save = store.get_tiddler(&title).ok();
        let fields = keep_tree_place(version_fields, fields_before_save.as_ref());
        let result = store.save_tiddler(&title, fields)?;
        let saved_fields = store.get_tiddler(&title).ok();
        (result, saved_fields, fields_before_save)
    };
    if let Some(saved_fields) = saved_fields {
        let now = tw_timestamp_now();
        let _ = rag::incremental_upsert(
            PathBuf::from(&wiki_root).as_path(),
            &title,
            &saved_fields,
            &now,
        );
        if let Ok(connection) = core.connection() {
            let _ = graph::incremental_upsert(&connection, &wiki_root, &title, &saved_fields, &now);
            let _ = history::record_snapshot(
                &connection,
                &wiki_root,
                &title,
                &saved_fields,
                history::CHANGE_TYPE_SAVE,
                &now,
            );
            record_sync_save(
                &connection,
                &wiki_root,
                &title,
                fields_before_save.as_ref(),
                &saved_fields,
            );
        }
        if state.workflows_enabled.load(Ordering::Relaxed) {
            run_due_onsave_workflows(&mut core, label.as_str(), &title, &saved_fields, &wiki_root);
        }
    }
    Ok(result)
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
    let builder = tauri::Builder::default();
    // On Linux and Windows the OS opens a deep link (the Google sign-in
    // redirect) by starting the app again; this hands the link to the running
    // app instead. Left out of e2e builds, which run two apps as two devices.
    #[cfg(all(any(target_os = "linux", target_os = "windows"), not(feature = "e2e")))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|_app, _argv, _cwd| {}));
    #[cfg(target_os = "macos")]
    let builder = builder.plugin(title_bar::init());
    #[cfg(desktop)]
    let builder = builder
        .plugin(zoom::init())
        .plugin(leaving::init())
        .plugin(note_window::init());
    let builder = builder
        .plugin(tauri_plugin_deep_link::init())
        .setup(move |app| {
            // Installers register the tiddly:// scheme; dev builds do it here.
            #[cfg(all(debug_assertions, any(target_os = "linux", target_os = "windows")))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                if let Err(error) = app.deep_link().register_all() {
                    eprintln!("[tiddly] could not register the tiddly:// scheme: {error}");
                }
            }
            let data_root = resolve_app_data_root(app)?;
            let secrets = sync::session::FileSecretStore::new(data_root.join("secrets"));
            app.manage(AppHost {
                core: CoreLock(Mutex::new(
                    AppCore::new(data_root, platform).map_err(std::io::Error::other)?,
                )),
                theme_enabled: Mutex::new(true),
                workflows_enabled: AtomicBool::new(false),
                sync: Mutex::default(),
                secrets,
                #[cfg(not(feature = "e2e"))]
                confirm: confirm::Confirmer::native(app.handle().clone()),
                #[cfg(feature = "e2e")]
                confirm: e2e::confirmer(app.handle()),
            });
            app.manage(TerminalState::default());
            app.manage(ai::AiState::default());
            let handle = app.handle().clone();
            let executor: Arc<tool_channel::Executor> = Arc::new(move |label: &str, request| {
                handle
                    .emit_to(label, PLUGIN_TOOL_REQUEST_EVENT, request)
                    .map_err(|error| error.to_string())
            });
            match tool_channel::ToolChannel::start(executor) {
                Ok(channel) => {
                    app.manage(ToolChannelState(channel));
                }
                Err(error) => eprintln!("[tiddly] agent tool channel unavailable: {error}"),
            }
            // Only now, because a page can call commands as soon as it loads.
            for window in &app.config().app.windows {
                tauri::WebviewWindowBuilder::from_config(app.handle(), window)?.build()?;
            }
            #[cfg(desktop)]
            if platform == PlatformMode::Desktop {
                let menu = build_desktop_menu(app)?;
                app.set_menu(menu)?;
            }
            spawn_workflow_scheduler(app.handle().clone());
            index_after_start(app.handle().clone());
            #[cfg(desktop)]
            spawn_wiki_watcher(app.handle().clone());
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
        .plugin(browser::init())
        .on_window_event(|window, event| {
            #[cfg(desktop)]
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                leaving::request(window.app_handle(), window.label(), leaving::Leave::Close);
            }
            if matches!(event, tauri::WindowEvent::Destroyed) {
                if let Ok(mut core) = window.state::<AppHost>().core.lock() {
                    core.detach_window_binding(window.label());
                }
            }
        });
    // Menus exist on desktop only.
    #[cfg(desktop)]
    let builder = builder.on_menu_event(|app, event| {
        match event.id().as_ref() {
            VIEW_TOGGLE_THEME_MENU_ID => {
                let new_enabled = {
                    let state = app.state::<AppHost>();
                    let mut enabled = state
                        .theme_enabled
                        .lock()
                        .unwrap_or_else(|p| p.into_inner());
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
            id @ (VIEW_ZOOM_IN_MENU_ID | VIEW_ZOOM_OUT_MENU_ID) => {
                if let Err(error) = zoom::step(app, id == VIEW_ZOOM_IN_MENU_ID) {
                    eprintln!("[tiddly] could not change the zoom: {error}");
                }
            }
            QUIT_MENU_ID => leaving::quit(app),
            WINDOW_RELOAD_MENU_ID => {
                let label = focused_webview_window_label(app);
                leaving::request(app, &label, leaving::Leave::Reload);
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

                    // The page opens it, because it must first save the open wiki.
                    let _ = app_handle.emit_to(&target, OPEN_FOLDER_EVENT, path);
                });
            }
            FILE_REINDEX_SEARCH_MENU_ID => {
                let target = focused_webview_window_label(app);
                let state = app.state::<AppHost>();
                let mut core = match state.core.lock() {
                    Ok(core) => core,
                    Err(_) => return,
                };
                let _ = core.reload_and_record_external_edits(&target);
                if let Ok(store) = core.wiki_store_for_invocation(&target) {
                    // The index is written inside the folder, so a missing one would come back.
                    if !store.wiki_root().is_dir() {
                        return;
                    }
                    let notes = store.search_snapshot();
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
            FILE_SYNC_MENU_ID => {
                let target = focused_webview_window_label(app);
                let _ = app.emit_to(&target, OPEN_SYNC_EVENT, true);
            }
            FILE_PUBLISH_MENU_ID => {
                let target = focused_webview_window_label(app);
                let _ = app.emit_to(&target, OPEN_PUBLISH_EVENT, true);
            }
            #[cfg(target_os = "macos")]
            GO_RECENT_WIKIS_MENU_ID => {
                let target = focused_webview_window_label(app);
                let recents = {
                    let state = app.state::<AppHost>();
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
                let shared_result = app_handle.state::<AppHost>().snapshot_for_window(&label);
                let Ok(shared) = shared_result else {
                    return;
                };
                let window = tauri::WebviewWindowBuilder::new(
                    &app_handle,
                    &label,
                    tauri::WebviewUrl::App("index.html".into()),
                )
                .title("tiddly");
                let window = title_bar::overlay(window, app_handle.config());
                if window.build().is_err() {
                    return;
                }
                let _ = app_handle.emit_to(&label, APP_STATE_CHANGED_EVENT, shared);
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
                    let shared_result: AppResult<SharedAppState> = (|| {
                        let host = app_handle.state::<AppHost>();
                        {
                            let mut core = host.core.lock().map_err(|error| error.to_string())?;
                            let wiki_id = core.prepare_desktop_wiki_at_path(path)?;
                            core.open_wiki_by_id_and_platform_for_window(
                                &wiki_id,
                                PlatformMode::Desktop,
                                &label,
                            )?;
                        }
                        host.snapshot_for_window(&label)
                    })();
                    let Ok(shared) = shared_result else {
                        return;
                    };
                    let window = tauri::WebviewWindowBuilder::new(
                        &app_handle,
                        &label,
                        tauri::WebviewUrl::App("index.html".into()),
                    )
                    .title("tiddly");
                    #[cfg(target_os = "macos")]
                    let window = title_bar::overlay(window, app_handle.config());
                    if window.build().is_err() {
                        let state = app_handle.state::<AppHost>();
                        if let Ok(mut core) = state.core.lock() {
                            core.detach_window_binding(&label);
                        }
                        return;
                    }
                    let _ = app_handle.emit_to(&label, APP_STATE_CHANGED_EVENT, shared);
                });
            }
            _ => {}
        }
    });
    let builder = builder.invoke_handler(tauri::generate_handler![
        #[cfg(target_os = "macos")]
        title_bar::title_bar_double_click,
        #[cfg(desktop)]
        leaving::leave_window,
        #[cfg(desktop)]
        leaving::stay_in_window,
        #[cfg(desktop)]
        note_window::open_note_window,
        zoom::ui_zoom,
        zoom::set_ui_zoom,
        zoom::step_ui_zoom,
        sync_commands::sync_set_auth,
        sync_commands::sync_sign_out,
        sync_commands::sync_status,
        sync_commands::sync_setup_keys,
        sync_commands::sync_restore_keys,
        sync_commands::sync_request_link,
        sync_commands::sync_finish_link,
        sync_commands::sync_approve_link,
        sync_commands::sync_list_devices,
        sync_commands::sync_unlink_device,
        sync_commands::sync_safety_number,
        sync_commands::sync_confirm_identity,
        sync_commands::collab_members,
        sync_commands::collab_wiki_invites,
        sync_commands::collab_invite,
        sync_commands::collab_cancel_invite,
        sync_commands::collab_add_accepted,
        sync_commands::collab_remove_member,
        sync_commands::collab_my_invites,
        sync_commands::collab_accept_invite,
        sync_commands::collab_seal_presence,
        sync_commands::collab_open_presence,
        sync_commands::sync_enable,
        sync_commands::sync_join,
        open_synced_wiki,
        sync_commands::sync_now,
        get_shared_app_state,
        open_desktop_wiki,
        open_desktop_path,
        open_recent_wiki,
        list_mobile_wikis,
        create_mobile_wiki,
        switch_wiki,
        open_directory,
        pick_folder,
        pick_ics_files,
        pick_apkg_files,
        pick_bibliography_files,
        browser::browser_open,
        browser::browser_place,
        browser::browser_go,
        browser::browser_send,
        browser::browser_snapshot,
        browser::browser_close,
        calendar_open_url,
        calendar_export_ics_file,
        pdf_export_annotated,
        pdf_sync_annotations,
        docs_formats,
        docs_render,
        docs_export,
        docs_save_data,
        subwiki_list,
        subwiki_add,
        subwiki_rename,
        subwiki_configure,
        subwiki_switch,
        subwiki_delete,
        subwiki_move_tiddler,
        subwiki_export,
        export_drawing_scenes,
        save_drawing_export,
        tw_get_status,
        tw_get_skinny_tiddlers,
        tw_reload_wiki_store,
        wiki_file_warnings,
        tw_get_tiddler,
        tw_put_tiddler,
        tw_delete_tiddler,
        tw_rename_tiddler,
        import_tiddler_files,
        publish_tiddlers,
        publish_upload,
        publish_upload_progress,
        read_canvas_file,
        read_plugin_asset_file,
        list_plugins,
        set_plugin_disabled,
        get_markdown_storage,
        set_markdown_storage,
        org_items,
        org_item_update,
        org_resolve_link,
        plugin_boot_state,
        plugin_review,
        approve_plugin,
        plugin_tool_reply,
        export_plugin,
        registry_search,
        babel_run,
        babel_stop,
        babel_settings_get,
        babel_settings_set,
        babel_trust_check,
        babel_trust_grant,
        babel_trust_count,
        babel_trust_forget,
        babel_runs_list,
        registry_install,
        catalog_list,
        catalog_install,
        registry_publish,
        anki_status,
        anki_decks,
        anki_due_cards,
        anki_card,
        anki_answer,
        anki_media,
        cite_sources,
        cite_add_source,
        cite_remove_source,
        cite_library,
        cite_render,
        cite_references,
        cite_styles,
        zotero_status,
        zotero_search,
        zotero_cayw,
        semantic_search,
        rag_index_status,
        rag_reindex,
        graph_index_status,
        graph_reindex,
        graph_network,
        graph_node_detail,
        history_list_versions,
        history_recent_activity,
        history_get_version,
        history_restore_version,
        history_rename,
        set_workflows_enabled,
        workflow_run_now,
        workflow_history,
        terminal::terminal_spawn,
        terminal::terminal_write,
        terminal::terminal_resize,
        terminal::terminal_kill,
        terminal::terminal_list,
        ai::ai_run,
        ai::ai_cancel,
        ai::ai_provider_status,
        ai::ai_test_connection,
        ai::ai_usage,
        ai::ai_hosted_models,
        ai_keys::ai_set_key,
        ai_keys::ai_clear_key,
        ai_keys::ai_key_status
    ]);
    #[cfg(feature = "e2e")]
    let builder = e2e::register(builder);
    builder
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|_, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                babel_driver::SESSIONS.end_all();
            }
        });
}

#[cfg(desktop)]
fn focused_webview_window_label<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> String {
    app.webview_windows()
        .values()
        .find(|window| window.is_focused().unwrap_or(false))
        .map(|window| window.label().to_string())
        .unwrap_or_else(|| DEFAULT_DESKTOP_WINDOW_LABEL.to_string())
}

#[cfg(desktop)]
fn build_desktop_menu<R: tauri::Runtime, M: Manager<R>>(
    manager: &M,
) -> tauri::Result<tauri::menu::Menu<R>> {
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

    // The system's own Quit ends the app without closing its windows, so nothing could be saved.
    let quit = MenuItem::with_id(
        manager,
        QUIT_MENU_ID,
        "Quit tiddly",
        true,
        Some("CmdOrCtrl+Q"),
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
        .item(&quit)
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
        #[cfg_attr(not(target_os = "macos"), allow(unused_mut))]
        let mut b = SubmenuBuilder::new(manager, "File").text(OPEN_WIKI_MENU_ID, "Open...");
        #[cfg(target_os = "macos")]
        {
            b = b.item(&file_new_window);
        }
        b.text(OPEN_WIKI_NEW_WINDOW_MENU_ID, "Open in New Window…")
            .text(FILE_REINDEX_SEARCH_MENU_ID, "Reindex Search")
            .text(FILE_EXPORT_WIKIS_MENU_ID, "Export Wiki…")
            .separator()
            .text(FILE_SYNC_MENU_ID, "Sync…")
            .text(FILE_PUBLISH_MENU_ID, "Publish to the Web…")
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
    let zoom_in = MenuItem::with_id(
        manager,
        VIEW_ZOOM_IN_MENU_ID,
        "Zoom In",
        true,
        Some("CmdOrCtrl+="),
    )?;
    let zoom_out = MenuItem::with_id(
        manager,
        VIEW_ZOOM_OUT_MENU_ID,
        "Zoom Out",
        true,
        Some("CmdOrCtrl+-"),
    )?;
    let view_menu = SubmenuBuilder::new(manager, "View")
        .item(&theme_toggle)
        .separator()
        .item(&zoom_in)
        .item(&zoom_out)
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
        #[cfg_attr(not(target_os = "macos"), allow(unused_mut))]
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
    let reload_window = MenuItem::with_id(
        manager,
        WINDOW_RELOAD_MENU_ID,
        "Reload Window",
        true,
        Some("CmdOrCtrl+R"),
    )?;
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_core::{btree_map, export_static_site_dir, ExportTheme};
    use tempfile::tempdir;

    /// Tauri opens a window with `create: true` before `setup` runs. On Android its page
    /// then calls commands from another thread, before `AppHost` exists.
    #[test]
    fn setup_opens_the_windows_itself() {
        for config in [
            include_str!("../tauri.conf.json"),
            include_str!("../tauri.macos.conf.json"),
        ] {
            let config: serde_json::Value = serde_json::from_str(config).unwrap();
            for window in config["app"]["windows"].as_array().unwrap() {
                assert_eq!(window["create"], false);
            }
        }
    }

    #[test]
    fn an_import_records_all_its_notes_in_one_transaction() {
        let dir = tempdir().expect("create temp dir");
        let path = dir.path().join("tiddly.db");
        let connection = rusqlite::Connection::open(&path).expect("open database");
        graph::init_schema(&connection).expect("graph schema");
        history::init_schema(&connection).expect("history schema");
        sync::local::init_schema(&connection).expect("sync schema");
        // SQLite's file change counter: one step for each committed write transaction.
        let commits = || {
            let header = fs::read(&path).expect("read database");
            u32::from_be_bytes(header[24..28].try_into().expect("counter"))
        };
        let notes: Vec<(String, TwFields)> = ["A", "B", "C"]
            .map(|title| (title.to_string(), btree_map([("text", "see [[A]]")])))
            .into();
        let before = commits();
        record_imported(&connection, "wiki", &notes, "20260101000000000");
        assert_eq!(commits() - before, 1);
        for (title, _) in &notes {
            let versions = history::list_versions(&connection, "wiki", title).expect("history");
            assert_eq!(versions.len(), 1);
        }
        let network = graph::network(&connection, "wiki").expect("graph");
        assert_eq!((network.nodes.len(), network.edges.len()), (3, 3));
    }

    #[test]
    fn read_plugin_asset_reads_only_small_files_of_known_types() {
        let dir = tempdir().expect("create temp dir");
        let write = |name: &str, size: usize| {
            let path = dir.path().join(name);
            fs::write(&path, vec![b'a'; size]).expect("write file");
            path
        };
        assert_eq!(read_plugin_asset(&write("Note.TXT", 3)), Ok("YWFh".into()));
        for name in ["id_rsa", "run.exe", "page.html"] {
            let error = read_plugin_asset(&write(name, 3)).unwrap_err();
            assert!(error.starts_with(&format!("{name} cannot be added")));
        }
        assert!(read_plugin_asset(&write("max.css", 2 * 1024 * 1024)).is_ok());
        assert_eq!(
            read_plugin_asset(&write("big.css", 2 * 1024 * 1024 + 1)),
            Err("big.css is larger than 2 MB.".into())
        );
        assert!(read_plugin_asset(&dir.path().join("gone.png")).is_err());
    }

    #[test]
    fn read_canvas_source_reads_only_canvas_files() {
        let dir = tempdir().expect("create temp dir");
        let canvas = dir.path().join("Map.canvas");
        fs::write(&canvas, r#"{"nodes":[]}"#).expect("write canvas");
        assert_eq!(
            read_canvas_source(&canvas).expect("reads"),
            r#"{"nodes":[]}"#
        );

        let other = dir.path().join("secret.txt");
        fs::write(&other, "no").expect("write other");
        assert!(read_canvas_source(&other).unwrap_err().contains(".canvas"));
    }

    #[test]
    fn drawing_export_file_names_keep_the_title_and_force_the_format_extension() {
        assert_eq!(
            drawing_export_file_name("My Diagram.png", "png"),
            "My Diagram.png"
        );
        assert_eq!(
            drawing_export_file_name("../etc/passwd", "svg"),
            "passwd.svg"
        );
        assert_eq!(drawing_export_file_name("a:b/c?.svg", "svg"), "c_.svg");
        assert_eq!(drawing_export_file_name("", "png"), "drawing.png");
        assert_eq!(drawing_export_file_name("x.exe", "svg"), "x.exe.svg");
    }

    #[test]
    fn writes_decoded_drawing_export_bytes() {
        let dir = tempdir().expect("create temp dir");
        let path = dir.path().join("out.png");
        write_drawing_export(&path, "iVBORw0K").expect("writes");
        assert_eq!(
            fs::read(&path).unwrap(),
            vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a]
        );
        assert!(write_drawing_export(&path, "not base64!").is_err());
    }

    #[test]
    fn saves_work_after_another_command_panicked() {
        let dir = tempdir().expect("create temp dir");
        let mut core = AppCore::new(dir.path().join("data"), PlatformMode::Desktop).unwrap();
        core.open_desktop_path(dir.path().join("wiki")).unwrap();
        let core = CoreLock(Mutex::new(core));
        let panicked = thread::scope(|scope| {
            scope
                .spawn(|| {
                    let _core = core.lock();
                    panic!("a command fails");
                })
                .join()
        });
        assert!(panicked.is_err());

        let mut core = core.lock().map_err(|error| error.to_string()).unwrap();
        core.put_tiddler("Next", btree_map([("text", "kept")]))
            .unwrap();
        assert_eq!(core.get_tiddler("Next").unwrap()["text"], "kept");
    }

    #[test]
    fn static_export_uses_safe_filenames_for_special_titles() {
        let dir = tempdir().expect("create temp dir");
        let notes = vec![
            (
                "A title with spaces".to_string(),
                btree_map([("text", "alpha")]),
            ),
            ("quote's and %".to_string(), btree_map([("text", "beta")])),
            (
                "path/with:chars".to_string(),
                btree_map([("text", "gamma")]),
            ),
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

        export_static_site_dir(dir.path(), &notes, ExportTheme::TiddlyTheme)
            .expect("export succeeds");
        let page = fs::read_to_string(dir.path().join("static").join("example.html"))
            .expect("page exists");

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
        let page = fs::read_to_string(dir.path().join("static").join("interactive.html"))
            .expect("page exists");
        let runtime = fs::read_to_string(dir.path().join("static").join("runtime.js"))
            .expect("runtime exists");

        assert!(page.contains("<button id=\"b\">Tap</button>"));
        assert!(page.contains("<script>window.__x=1;</script>"));
        assert!(runtime.contains("__TIDDLY_STATIC_RUNTIME__"));
    }
}
