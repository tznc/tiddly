//! Core wiki registry, on-disk stores, and window routing.

use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    ffi::OsString,
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
    sync::Arc,
};

use chrono::Utc;
use log::info;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::sync::trash;
use crate::TwFields;
use crate::{graph, history, ics, rag, workflows};

mod anki_html;
mod apkg;
#[cfg(test)]
mod attachment_tests;
mod duplicates;
mod excalidraw;
mod exports;
#[cfg(test)]
mod file_name_tests;
mod late_trash;
#[cfg(test)]
mod late_trash_tests;
#[cfg(test)]
mod line_break_tests;
mod line_breaks;
mod logseq;
mod markdown;
mod obsidian;
#[cfg(test)]
mod open_search_tests;
mod org;
mod outside_copies;
mod plugin_approvals;
mod plugins;
#[cfg(test)]
mod properties_tests;
#[cfg(test)]
mod reload_tests;
#[cfg(test)]
mod revision_tests;
#[cfg(test)]
mod startup_tests;
mod subwikis;
mod sync;
#[cfg(test)]
mod unreadable_tests;
mod vfs;
#[allow(unused_imports)] // The web core (web.rs) keeps its wiki in memory.
pub(crate) use vfs::{Fs as VfsFs, MemFs};
use vfs::{Fs, StdFs};

pub(crate) use excalidraw::indexable_text;
#[cfg(test)]
pub(crate) use exports::export_static_site_dir;
pub(crate) use exports::{ExportMode, ExportSubwikiResponse, ExportTheme};
pub(crate) use logseq::is_binary_type;
pub(crate) use markdown::{MarkdownStorageState, SETTING_TITLE as MARKDOWN_STORAGE_SETTING};
pub(crate) use obsidian::parse_tw_tags_field;
pub(crate) use org::link_aliases as org_link_aliases;
pub(crate) use org::{org_words, ORG_TYPE};
pub(crate) use org::{OrgItem, OrgItemUpdate};
pub(crate) use plugin_approvals::{
    approval_key, user_approval_key, ApprovalKey, PluginBootState, PluginReview,
};
pub(crate) use plugins::{disabled_config_titles, PluginList};
pub(crate) use subwikis::{SubwikiListResponse, SubwikiRecord};
pub(crate) use sync::{CoreLocal, SYNC_BATCH_SIZE};
// Only web.rs uses it, and only the web-core crate compiles web.rs.
#[allow(unused_imports)]
pub(crate) use sync::WikiLocal;

/// Which foreign-app-compatible on-disk layout (if any) a wiki root uses.
/// Detection is structural (a marker directory), never content-sniffed, so
/// it's deterministic and can't misfire on an arbitrary markdown folder.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) enum WikiFormat {
    #[default]
    Native,
    ObsidianVault,
    LogseqGraph,
}

fn detect_format(root_dir: &Path) -> WikiFormat {
    if obsidian::is_vault(root_dir) {
        WikiFormat::ObsidianVault
    } else if logseq::is_graph(root_dir) {
        WikiFormat::LogseqGraph
    } else {
        WikiFormat::Native
    }
}

pub(crate) const TIDDLERS_DIR: &str = "tiddlers";
pub(crate) const DEFAULT_BAG: &str = "default";
pub(crate) const DEFAULT_RECIPE: &str = "default";
const MOBILE_WIKIS_DIR: &str = "wikis";
const DB_FILENAME: &str = "tiddly.db";
const DESKTOP_LAST_WIKI_KEY: &str = "last_desktop_wiki_id";
const MOBILE_LAST_WIKI_KEY: &str = "last_mobile_wiki_id";
const DESKTOP_RECENTS_LIMIT: usize = 10;
pub(crate) const DEFAULT_DESKTOP_WINDOW_LABEL: &str = "main";
const MOBILE_SESSION_WINDOW_LABEL: &str = "__mobile_session__";

pub(crate) type AppResult<T> = Result<T, String>;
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

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WikiSummary {
    pub id: String,
    pub display_name: String,
    pub root_path: String,
    pub platform: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SharedAppState {
    pub theme_enabled: bool,
    pub data_root: String,
    pub platform: String,
    pub onboarding: bool,
    pub current_wiki: Option<WikiSummary>,
    pub recent_wikis: Vec<WikiSummary>,
    pub mobile_wikis: Vec<WikiSummary>,
    pub startup_error: Option<String>,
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
pub(crate) struct StoredTiddler {
    pub(crate) fields: TwFields,
    path: PathBuf,
}

/// Where TW-internal `$:/`-prefixed state tiddlers live for an Obsidian vault
/// or Logseq graph: Tiddly's own hidden `.tiddly/` folder, kept out of the
/// visible note tree and out of the other app's config folder.
fn hidden_state_dir(root_dir: &Path) -> PathBuf {
    root_dir.join(".tiddly").join("tiddlers")
}

pub(crate) struct WikiStore {
    fs: Arc<dyn Fs>,
    root_dir: PathBuf,
    /// `Native`: `root_dir/tiddlers`, holds every `.tid` file.
    /// `ObsidianVault`: the hidden `.tiddly/tiddlers` state dir, holds only
    /// `$:/`-prefixed TW-internal `.tid` tiddlers; notes/attachments live
    /// directly under `root_dir` as `.md`/binary files instead.
    /// `LogseqGraph`: the same `.tiddly/tiddlers` state dir; pages live in
    /// `pages/`, journal entries in `journals/`, attachments in `assets/`.
    tiddlers_dir: PathBuf,
    tiddlers: BTreeMap<String, StoredTiddler>,
    format: WikiFormat,
    /// Native `.org` files as last read or written, to notice edits made in Emacs.
    org_stamps: BTreeMap<PathBuf, org::FileStamp>,
    /// The front matter or property lines last split off, or written to, each note and page.
    heads: HashMap<PathBuf, String>,
    /// What the window last sent for each `.org` note that was saved differently.
    org_sent: BTreeMap<PathBuf, (TwFields, bool)>,
    /// Every file as last read or written, for `window_revision`.
    file_stamps: HashMap<OsString, DiskStamp>,
    /// Every file as of the last reload, so the next one reads only the changed ones.
    disk_stamps: HashMap<OsString, DiskStamp>,
    /// What an import left out, to tell the user.
    pub(crate) import_notices: Vec<String>,
    /// The flashcards that an Anki import made.
    pub(crate) import_cards: usize,
    /// The notes that an Anki import's card count or kept notice speaks for.
    pub(crate) import_counted: Vec<String>,
    /// Files the last load could not read, with why. Never written without a copy; sync waits.
    unreadable: BTreeMap<PathBuf, String>,
    /// Set by such a file: the next round pulls before it pushes.
    pull_first: bool,
    /// What loads did about files that share a title, for `file_warnings`.
    moved_files: Vec<String>,
    hidden_files: Vec<String>,
    held: outside_copies::Held,
    trash_versions: late_trash::Versions,
}

/// Size and modification time of a file and of its `.meta` sidecar.
#[derive(Clone, Copy, PartialEq, Eq)]
struct DiskStamp {
    file: (u64, std::time::SystemTime),
    meta: Option<(u64, std::time::SystemTime)>,
}

impl DiskStamp {
    fn of(fs: &dyn Fs, path: &Path) -> Option<Self> {
        let stamp = |path: &Path| fs.metadata(path).ok().map(|meta| (meta.len, meta.modified));
        Some(Self {
            file: stamp(path)?,
            meta: stamp(&meta_path(path)),
        })
    }
}

/// A reload in progress: the file of each title before it, and the stamps
/// of the files seen so far. Paths are keyed by their bytes, which hash
/// much faster than `Path`'s components.
struct ReloadPlan {
    fs: Arc<dyn Fs>,
    /// The tiddlers of the last load that no file seen so far carried over.
    previous: BTreeMap<String, StoredTiddler>,
    known_stamps: HashMap<OsString, DiskStamp>,
    title_by_path: HashMap<OsString, String>,
    stamps: HashMap<OsString, DiskStamp>,
    /// Files read again rather than carried over.
    fresh: HashSet<OsString>,
}

impl ReloadPlan {
    fn new(store: &mut WikiStore) -> Self {
        let previous = std::mem::take(&mut store.tiddlers);
        Self {
            fs: store.fs.clone(),
            title_by_path: previous
                .iter()
                .map(|(title, stored)| (stored.path.as_os_str().to_owned(), title.clone()))
                .collect(),
            previous,
            known_stamps: std::mem::take(&mut store.disk_stamps),
            stamps: HashMap::new(),
            fresh: HashSet::new(),
        }
    }

    /// Pairs each path with its fields, moved out of `previous`, when
    /// neither it nor its sidecar changed since the last reload; `None`
    /// means read it again. Lazy, so a reload that stops at a broken file
    /// leaves the rest in `previous`.
    fn pair(
        &mut self,
        paths: Vec<PathBuf>,
    ) -> impl Iterator<Item = (PathBuf, Option<TwFields>)> + '_ {
        paths.into_iter().map(|path| {
            let key = path.as_os_str();
            let stamp = DiskStamp::of(self.fs.as_ref(), &path);
            let cached = stamp
                .filter(|stamp| self.known_stamps.get(key) == Some(stamp))
                .and_then(|_| self.title_by_path.get(key))
                .and_then(|title| self.previous.remove(title))
                .map(|stored| stored.fields);
            if let Some(stamp) = stamp {
                self.stamps.insert(key.to_owned(), stamp);
            }
            if cached.is_none() {
                self.fresh.insert(key.to_owned());
            }
            (path, cached)
        })
    }
}

/// The tiddlers a reload did not carry over unchanged, as they were before
/// it, and every title whose fields may have changed.
pub(crate) struct Reloaded {
    pub(crate) previous: BTreeMap<String, StoredTiddler>,
    pub(crate) reread: BTreeSet<String>,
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
    /// Why the app started at onboarding, until a wiki opens.
    startup_error: Option<String>,
    /// Opened wikis whose search index and graph are not built yet.
    unindexed: BTreeSet<String>,
    /// Folders a window had open, last time the windows changed.
    open_roots: BTreeSet<PathBuf>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TwPutTiddlerResult {
    bag: String,
    revision: String,
    saved_path: String,
    /// The note as saved, when its file differs from what the window sent.
    #[serde(skip_serializing_if = "Option::is_none")]
    fields: Option<TwFields>,
    /// The `modified` date stored, for the window to show.
    modified: String,
    /// Set when a `.org` file changed on disk and what the window sent went to a copy.
    #[serde(skip_serializing_if = "Option::is_none")]
    conflict: Option<org::OrgConflict>,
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
            startup_error: None,
            unindexed: BTreeSet::new(),
            open_roots: BTreeSet::new(),
        };
        if let Err(error) = core.initialize() {
            // Mobile has no onboarding to say what happened.
            if platform != PlatformMode::Desktop || !database_is_damaged(&core.db_path, &error) {
                return Err(error);
            }
            let aside = set_database_aside(&core.db_path)?;
            core.initialize()?;
            core.startup_error = Some(format!(
                "The app database was damaged and was moved to {}. Your wiki folders are not changed: open one again.",
                aside.display()
            ));
        }
        Ok(core)
    }

    /// Directory holding `tiddly.db`, `wikis/`, etc. (parent of the SQLite registry path).
    pub fn data_root_path(&self) -> PathBuf {
        self.db_path
            .parent()
            .expect("db_path always has a parent (app data root)")
            .to_path_buf()
    }

    pub(in crate::app_core) fn wiki_window_key<'a>(&self, webview_label: &'a str) -> &'a str {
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

    pub fn shared_app_state_for_window(
        &self,
        webview_label: &str,
        theme_enabled: bool,
    ) -> AppResult<SharedAppState> {
        let window = self.wiki_window_key(webview_label);
        let onboarding =
            self.platform == PlatformMode::Desktop && !self.window_wiki.contains_key(window);
        let current_wiki = if let Some(id) = self.window_wiki.get(window) {
            self.find_record_by_id(id)?.map(|r| r.into_summary())
        } else {
            None
        };
        Ok(SharedAppState {
            theme_enabled,
            data_root: self.data_root_path().display().to_string(),
            platform: self.platform.as_str().to_string(),
            onboarding,
            current_wiki,
            recent_wikis: self.recent_desktop_wikis()?,
            mobile_wikis: self.mobile_wiki_summaries()?,
            startup_error: self.startup_error.clone(),
        })
    }

    pub fn shared_app_state(&self, theme_enabled: bool) -> AppResult<SharedAppState> {
        self.shared_app_state_for_window(self.default_session_window(), theme_enabled)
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

    pub fn open_desktop_path(&mut self, path: PathBuf) -> AppResult<()> {
        self.open_desktop_path_for_window(path, DEFAULT_DESKTOP_WINDOW_LABEL)
    }

    pub fn open_desktop_path_for_window(
        &mut self,
        path: PathBuf,
        webview_label: &str,
    ) -> AppResult<()> {
        let wiki_id = self.prepare_desktop_wiki_at_path(path)?;
        self.open_wiki_by_id_and_platform_for_window(
            &wiki_id,
            PlatformMode::Desktop,
            webview_label,
        )?;
        Ok(())
    }

    pub fn open_recent_wiki(&mut self, id: &str) -> AppResult<()> {
        self.open_recent_wiki_for_window(id, DEFAULT_DESKTOP_WINDOW_LABEL)
    }

    pub fn open_recent_wiki_for_window(&mut self, id: &str, webview_label: &str) -> AppResult<()> {
        self.open_wiki_by_id_and_platform_for_window(id, PlatformMode::Desktop, webview_label)?;
        Ok(())
    }

    pub fn list_mobile_wikis(&self) -> AppResult<Vec<WikiSummary>> {
        self.mobile_wiki_summaries()
    }

    pub fn create_mobile_wiki(&mut self, name: &str) -> AppResult<()> {
        self.create_mobile_wiki_for_window(name, DEFAULT_DESKTOP_WINDOW_LABEL)
    }

    pub fn create_mobile_wiki_for_window(
        &mut self,
        name: &str,
        webview_label: &str,
    ) -> AppResult<()> {
        if self.platform != PlatformMode::Mobile {
            return Err("Mobile wiki creation is only available on mobile".to_string());
        }

        let record = self.create_mobile_wiki_record(name)?;
        self.open_record_for_window(record, webview_label)?;
        Ok(())
    }

    pub fn switch_wiki(&mut self, id: &str) -> AppResult<()> {
        self.switch_wiki_for_window(id, self.default_session_window())
    }

    pub fn switch_wiki_for_window(&mut self, id: &str, webview_label: &str) -> AppResult<()> {
        let record = self
            .find_record_by_id(id)?
            .ok_or_else(|| format!("Wiki not found: {id}"))?;
        if record.platform != self.platform {
            return Err("Wiki does not match the current platform".to_string());
        }
        self.open_record_for_window(record, webview_label)?;
        Ok(())
    }

    pub fn detach_window_binding(&mut self, webview_label: &str) {
        if self.platform != PlatformMode::Desktop {
            return;
        }
        let key = self.wiki_window_key(webview_label);
        self.window_wiki.remove(key);
        self.window_main_root.remove(key);
        self.window_active_subwiki.remove(key);
        self.track_open_wikis();
    }

    /// Call after each change of what a window shows, so that only the open wikis
    /// keep their search data in memory. A main wiki is open while a window shows
    /// one of its subwikis.
    pub(in crate::app_core) fn track_open_wikis(&mut self) {
        let open: BTreeSet<PathBuf> = self
            .window_wiki
            .values()
            .filter_map(|id| Some(self.wiki_stores.get(id)?.wiki_root().to_path_buf()))
            .chain(self.window_main_root.values().cloned())
            .collect();
        for root in self.open_roots.difference(&open) {
            rag::set_open(root, false);
        }
        for root in &open {
            rag::set_open(root, true);
        }
        self.open_roots = open;
    }

    pub fn get_tiddler(&self, title: &str) -> AppResult<TwFields> {
        self.store_for_window_label(self.wiki_window_key(self.default_session_window()))?
            .get_tiddler(title)
    }

    pub fn get_skinny_tiddlers(&self) -> AppResult<Vec<TwFields>> {
        Ok(self
            .store_for_window_label(self.wiki_window_key(self.default_session_window()))?
            .get_skinny_tiddlers())
    }

    pub fn put_tiddler(&mut self, title: &str, fields: TwFields) -> AppResult<()> {
        let window = self
            .wiki_window_key(self.default_session_window())
            .to_string();
        self.store_for_window_label_mut(&window)?
            .save_tiddler(title, fields)
            .map(|_| ())
    }

    pub fn reload_active_wiki_from_disk(&mut self) -> AppResult<()> {
        let window = self
            .wiki_window_key(self.default_session_window())
            .to_string();
        self.reload_and_record_external_edits(&window).map(|_| ())
    }

    pub fn subwiki_list(&self) -> AppResult<SubwikiListResponse> {
        self.subwiki_list_for_window(self.default_session_window())
    }

    pub fn subwiki_add(&mut self, path: PathBuf, name: &str) -> AppResult<SubwikiRecord> {
        self.subwiki_add_for_window(self.default_session_window(), path, name)
    }

    pub fn subwiki_rename(&mut self, id: &str, name: &str) -> AppResult<SubwikiRecord> {
        self.subwiki_rename_for_window(self.default_session_window(), id, name)
    }

    pub fn subwiki_configure(
        &mut self,
        id: &str,
        name: &str,
        path: PathBuf,
    ) -> AppResult<SubwikiRecord> {
        self.subwiki_configure_for_window(self.default_session_window(), id, name, path)
    }

    pub fn subwiki_switch(&mut self, id: Option<String>) -> AppResult<()> {
        self.subwiki_switch_for_window(self.default_session_window(), id)
    }

    pub fn subwiki_delete(&mut self, id: &str) -> AppResult<()> {
        self.subwiki_delete_for_window(self.default_session_window(), id)
    }

    fn initialize(&mut self) -> AppResult<()> {
        self.init_schema()?;
        match self.platform {
            PlatformMode::Desktop => {
                if let Some(record) = self.last_selected_record(PlatformMode::Desktop)? {
                    if record.root_path.exists() {
                        // A wiki that cannot be read in full stays closed; the app still starts.
                        let root = record.root_path.display().to_string();
                        if let Err(error) =
                            self.open_record_for_window(record, DEFAULT_DESKTOP_WINDOW_LABEL)
                        {
                            if database_is_damaged(&self.db_path, &error) {
                                return Err(error);
                            }
                            self.startup_error =
                                Some(format!("Could not open the wiki at {root}: {error}"));
                        }
                    }
                }
            }
            PlatformMode::Mobile => {
                fs::create_dir_all(&self.mobile_wikis_dir).map_err(|error| error.to_string())?;
                let record =
                    if let Some(record) = self.last_selected_record(PlatformMode::Mobile)? {
                        record
                    } else if let Some(record) =
                        self.list_records(PlatformMode::Mobile)?.into_iter().next()
                    {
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
        let database = self.connection()?;
        // One transaction: each one waits for the disk, which is slow on a phone.
        let connection = database
            .unchecked_transaction()
            .map_err(|error| error.to_string())?;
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
            .map_err(|error| error.to_string())?;
        graph::init_schema(&connection)?;
        history::init_schema(&connection)?;
        crate::cite_sources::init_schema(&connection)?;
        crate::sync::local::init_schema(&connection)?;
        workflows::init_schema(&connection)?;
        crate::babel_trust::init_schema(&connection)?;
        connection.commit().map_err(|error| error.to_string())
    }

    pub(crate) fn has_unindexed_wikis(&self) -> bool {
        !self.unindexed.is_empty()
    }

    /// The database, once the search index and graph of each opened wiki are in place.
    /// Every command that reads the graph takes its connection from here.
    pub fn indexed_connection(&mut self) -> AppResult<Connection> {
        let connection = self.connection()?;
        for wiki_id in std::mem::take(&mut self.unindexed) {
            let Ok(store) = self.wiki_store_by_id(&wiki_id) else {
                continue;
            };
            let now = tw_timestamp_now();
            let _ = rag::ensure_index(store.wiki_root(), &store.search_snapshot(), &now);
            let _ = graph::full_reindex(
                &connection,
                &store.wiki_root().display().to_string(),
                &store.note_snapshot(),
                &now,
                "startup",
            );
        }
        Ok(connection)
    }

    pub(crate) fn connection(&self) -> AppResult<Connection> {
        Connection::open(&self.db_path).map_err(|error| error.to_string())
    }

    pub(in crate::app_core) fn open_record_for_window(
        &mut self,
        mut record: WikiRecord,
        webview_label: &str,
    ) -> AppResult<()> {
        let window = self.wiki_window_key(webview_label).to_string();
        let now = tw_timestamp_now();
        record.last_opened_at = now;
        self.persist_record(&record)?;
        self.set_setting(record.platform.last_wiki_key(), &record.id)?;

        if self.wiki_stores.contains_key(&record.id) {
            self.reload_wiki_and_record_external_edits(&record.id)?;
        } else {
            let store = WikiStore::new(record.root_path.clone())?;
            self.wiki_stores.insert(record.id.clone(), store);
        }
        self.unindexed.insert(record.id.clone());
        self.window_wiki.insert(window, record.id);
        self.startup_error = None;
        self.window_main_root.insert(
            self.wiki_window_key(webview_label).to_string(),
            record.root_path.clone(),
        );
        self.window_active_subwiki
            .remove(self.wiki_window_key(webview_label));
        self.track_open_wikis();
        Ok(())
    }

    pub(crate) fn open_wiki_by_id_and_platform_for_window(
        &mut self,
        id: &str,
        platform: PlatformMode,
        webview_label: &str,
    ) -> AppResult<()> {
        let record = self
            .find_record_by_id(id)?
            .ok_or_else(|| format!("Wiki not found: {id}"))?;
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

    /// Id of the wiki open in the invoking window.
    pub(crate) fn wiki_id_for_invocation(&self, webview_label: &str) -> AppResult<String> {
        self.window_wiki
            .get(self.wiki_window_key(webview_label))
            .cloned()
            .ok_or_else(|| "No wiki is currently open".to_string())
    }

    pub(crate) fn wiki_store_for_invocation(&self, webview_label: &str) -> AppResult<&WikiStore> {
        self.store_for_window_label(self.wiki_window_key(webview_label))
    }

    pub(crate) fn wiki_store_for_invocation_mut(
        &mut self,
        webview_label: &str,
    ) -> AppResult<&mut WikiStore> {
        let window = self.wiki_window_key(webview_label).to_string();
        self.store_for_window_label_mut(&window)
    }

    pub fn reload_wiki_from_disk_for_window(&mut self, webview_label: &str) -> AppResult<()> {
        let window = self.wiki_window_key(webview_label).to_string();
        self.reload_and_record_external_edits(&window).map(|_| ())
    }

    /// Distinct wiki ids currently bound to at least one open window — used by the
    /// background workflow scheduler to tick only wikis actually open, not every
    /// store ever cached in `wiki_stores`.
    pub(crate) fn active_wiki_ids(&self) -> Vec<String> {
        let mut ids: Vec<String> = self.window_wiki.values().cloned().collect();
        ids.sort();
        ids.dedup();
        ids
    }

    pub(crate) fn wiki_store_by_id(&self, id: &str) -> AppResult<&WikiStore> {
        self.wiki_stores
            .get(id)
            .ok_or_else(|| "Wiki store missing".to_string())
    }

    pub(crate) fn wiki_store_by_id_mut(&mut self, id: &str) -> AppResult<&mut WikiStore> {
        self.wiki_stores
            .get_mut(id)
            .ok_or_else(|| "Wiki store missing".to_string())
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

    pub(crate) fn set_setting(&self, key: &str, value: &str) -> AppResult<()> {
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

    pub(crate) fn get_setting(&self, key: &str) -> AppResult<Option<String>> {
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

    pub(in crate::app_core) fn find_record_by_path(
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

    pub(crate) fn recent_desktop_wikis(&self) -> AppResult<Vec<WikiSummary>> {
        let mut seen = HashSet::new();
        let mut records = Vec::new();

        for record in self.list_records(PlatformMode::Desktop)? {
            if !record.root_path.exists() {
                continue;
            }
            let key = record.root_path.display().to_string();
            if seen.insert(key) {
                records.push(record.into_summary());
            }
            if records.len() == DESKTOP_RECENTS_LIMIT {
                break;
            }
        }

        Ok(records)
    }

    fn mobile_wiki_summaries(&self) -> AppResult<Vec<WikiSummary>> {
        self.list_records(PlatformMode::Mobile)
            .map(|records| records.into_iter().map(WikiRecord::into_summary).collect())
    }
}
/// Whether `error`, or reading the registry, says the file is no sound database. A fault
/// elsewhere in it, or a locked or unwritable one, is not a reason to set it aside.
fn database_is_damaged(path: &Path, error: &str) -> bool {
    // What SQLite calls `NotADatabase` and `DatabaseCorrupt`; the errors arrive here as text.
    let reported = [
        "file is not a database",
        "database disk image is malformed",
        "malformed database schema",
    ];
    if reported.iter().any(|message| error.contains(message)) {
        return true;
    }
    let registry = Connection::open(path).and_then(|connection| {
        for table in ["wikis", "app_settings"] {
            let mut statement = connection.prepare(&format!("SELECT * FROM {table}"))?;
            let mut rows = statement.query([])?;
            while rows.next()?.is_some() {}
        }
        Ok(())
    });
    matches!(
        registry,
        Err(rusqlite::Error::SqliteFailure(failure, _)) if matches!(
            failure.code,
            rusqlite::ErrorCode::NotADatabase | rusqlite::ErrorCode::DatabaseCorrupt
        )
    )
}

/// Renames the database and its journals, keeping them together. Returns the new path.
fn set_database_aside(path: &Path) -> AppResult<PathBuf> {
    let suffixed = |path: &Path, suffix: &str| {
        let mut name = path.as_os_str().to_owned();
        name.push(suffix);
        PathBuf::from(name)
    };
    let aside = suffixed(path, &format!(".damaged-{}", tw_timestamp_now()));
    for suffix in ["", "-journal", "-wal", "-shm"] {
        let from = suffixed(path, suffix);
        if from.exists() {
            fs::rename(&from, suffixed(&aside, suffix)).map_err(|error| error.to_string())?;
        }
    }
    Ok(aside)
}

impl WikiRecord {
    fn into_summary(self) -> WikiSummary {
        WikiSummary {
            id: self.id,
            display_name: self.display_name,
            root_path: self.root_path.display().to_string(),
            platform: self.platform.as_str().to_string(),
        }
    }
}

impl WikiStore {
    pub(crate) fn wiki_root(&self) -> &Path {
        self.root_dir.as_path()
    }

    /// Notes a file that could not be read.
    fn listed<T>(&mut self, path: &Path, read: AppResult<T>) -> AppResult<T> {
        read.inspect_err(|error| {
            self.unreadable.insert(path.to_path_buf(), error.clone());
            self.pull_first = true;
        })
    }

    /// The first file the last load could not read, from the wiki folder.
    pub(crate) fn unreadable_file(&self) -> Option<String> {
        let file = self.unreadable.keys().next()?;
        let file = file.strip_prefix(&self.root_dir).unwrap_or(file);
        Some(file.display().to_string())
    }

    pub(crate) fn new(root_dir: PathBuf) -> AppResult<Self> {
        Self::with_fs(root_dir, Arc::new(StdFs))
    }

    pub(crate) fn with_fs(root_dir: PathBuf, fs: Arc<dyn Fs>) -> AppResult<Self> {
        let format = detect_format(&root_dir);
        let tiddlers_dir = match format {
            WikiFormat::Native => {
                let dir = root_dir.join(TIDDLERS_DIR);
                fs.create_dir_all(&dir).map_err(|error| error.to_string())?;
                ensure_wiki_info(fs.as_ref(), &root_dir)?;
                dir
            }
            WikiFormat::ObsidianVault => {
                let dir = hidden_state_dir(&root_dir);
                fs.create_dir_all(&dir).map_err(|error| error.to_string())?;
                dir
            }
            WikiFormat::LogseqGraph => {
                let dir = hidden_state_dir(&root_dir);
                fs.create_dir_all(&dir).map_err(|error| error.to_string())?;
                dir
            }
        };

        let mut store = Self {
            fs,
            root_dir,
            tiddlers_dir,
            tiddlers: BTreeMap::new(),
            format,
            org_stamps: BTreeMap::new(),
            heads: HashMap::new(),
            org_sent: BTreeMap::new(),
            file_stamps: HashMap::new(),
            import_notices: Vec::new(),
            import_cards: 0,
            import_counted: Vec::new(),
            disk_stamps: HashMap::new(),
            unreadable: BTreeMap::new(),
            pull_first: false,
            moved_files: Vec::new(),
            hidden_files: Vec::new(),
            held: Default::default(),
            trash_versions: Default::default(),
        };
        store.reload()?;
        // A file that cannot be read may hold one of the defaults.
        if store.unreadable.is_empty() {
            if store.tiddlers.is_empty() {
                store.seed_defaults()?;
            } else {
                store.ensure_required_system_tiddlers()?;
            }
        }
        Ok(store)
    }

    /// Reads the files that changed since the last reload and carries the
    /// rest over from memory. On an error, keeps the tiddlers as they were,
    /// so the next reload reads every file and reports what changed.
    fn reload(&mut self) -> AppResult<Reloaded> {
        self.check_folder()?;
        self.remember_trash();
        let mut plan = ReloadPlan::new(self);
        let mut loaded = BTreeMap::new();
        self.unreadable.clear();
        self.hidden_files.clear();
        let result = match self.format {
            WikiFormat::Native => self.reload_native(&mut loaded, &mut plan),
            WikiFormat::ObsidianVault => self.reload_vault(&mut loaded, &mut plan),
            WikiFormat::LogseqGraph => self.reload_graph(&mut loaded, &mut plan),
        };
        let ReloadPlan {
            mut previous,
            mut stamps,
            mut fresh,
            title_by_path,
            ..
        } = plan;
        if let Err(error) = result {
            loaded.retain(|_, stored| !fresh.contains(stored.path.as_os_str()));
            previous.append(&mut loaded);
            self.tiddlers = previous;
            return Err(error);
        }
        let mut file_stamps = stamps.clone();
        // A note whose file can no longer be read keeps its title and its last read text.
        for path in self.unreadable.keys() {
            let key = path.as_os_str();
            stamps.remove(key); // read it again next time
            let Some(title) = title_by_path.get(key) else {
                continue;
            };
            if let Some(stored) = previous.remove(title) {
                fresh.remove(key); // unchanged, so not an edit
                if let Some(stamp) = self.file_stamps.get(key) {
                    file_stamps.insert(key.to_owned(), *stamp);
                }
                let Some(mut other) = loaded.insert(title.clone(), stored) else {
                    continue;
                };
                // A vault or graph note that took the title gets its own one back.
                let own = title_by_path.get(other.path.as_os_str());
                if let Some(own) = own.filter(|own| !loaded.contains_key(*own)) {
                    other.fields.insert("title".to_string(), own.clone());
                    loaded.insert(own.clone(), other);
                } else {
                    let left = other.path.display();
                    self.hidden_files.push(format!(
                        "Two files are titled \"{title}\". Tiddly leaves {left} as it is."
                    ));
                }
            }
        }
        let is_fresh = |stored: &StoredTiddler| fresh.contains(stored.path.as_os_str());
        // A file that was not read again can still get another title, from its folder or config.
        let is_retitled = |title: &String, stored: &StoredTiddler| {
            title_by_path.get(stored.path.as_os_str()) != Some(title)
        };
        let reread = loaded
            .iter()
            .filter(|(title, stored)| is_fresh(stored) || is_retitled(title, stored))
            .map(|(title, _)| title)
            .chain(previous.keys())
            .cloned()
            .collect();
        self.file_stamps = file_stamps;
        self.disk_stamps = stamps;
        self.tiddlers = loaded;
        Ok(Reloaded { previous, reread })
    }

    /// The head to keep on a write of `title` to `path`: none unless the title is in that file.
    fn head_of(&mut self, title: &str, path: &Path) -> &mut String {
        if self.tiddlers.get(title).is_none_or(|s| s.path != path) {
            self.heads.remove(path);
        }
        self.heads.entry(path.to_path_buf()).or_default()
    }

    /// Fails when the folder was renamed, removed or unmounted. Read as it is, it would
    /// hold no notes, which sync would take for a delete of every one; and a write would
    /// create it again.
    fn check_folder(&self) -> AppResult<()> {
        let folder = match self.format {
            WikiFormat::Native => &self.tiddlers_dir,
            _ => &self.root_dir,
        };
        if self.fs.is_dir(folder) {
            return Ok(());
        }
        Err(format!(
            "Cannot find the wiki folder {}. Nothing was deleted. Put the folder back to save changes.",
            folder.display()
        ))
    }

    fn stamp(&mut self, path: &Path) {
        if let Some(stamp) = DiskStamp::of(self.fs.as_ref(), path) {
            self.file_stamps.insert(path.as_os_str().to_owned(), stamp);
        }
    }

    /// What a window compares to tell whether a note changed: the revision its file stores, and the
    /// size and time of the file and its `.meta`. Obsidian, Logseq, Org and plain files store no
    /// revision, and other programs leave a stored one as it is.
    fn window_revision(&self, stored: &StoredTiddler) -> String {
        let stamp = self.file_stamps.get(stored.path.as_os_str());
        let has_meta = stamp.is_some_and(|stamp| stamp.meta.is_some());
        let is_tid = stored.path.extension().is_some_and(|ext| ext == "tid");
        let own = stored
            .fields
            .get("revision")
            .filter(|_| is_tid || has_meta)
            .map_or("", String::as_str);
        let id = |(len, modified): (u64, std::time::SystemTime)| {
            let time = modified
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default();
            format!("{len:x}.{:x}", time.as_nanos())
        };
        let file = stamp.map(|stamp| id(stamp.file)).unwrap_or_default();
        let meta = stamp
            .and_then(|stamp| stamp.meta)
            .map(id)
            .unwrap_or_default();
        format!("{own}-{file}-{meta}")
    }

    fn reload_native(
        &mut self,
        loaded: &mut BTreeMap<String, StoredTiddler>,
        plan: &mut ReloadPlan,
    ) -> AppResult<()> {
        let mut others = Vec::new();
        let (paths, walked) = self.fs.walk_files(&self.tiddlers_dir, &|_| true);
        walked.map_err(|error| format!("Cannot read the wiki folder: {error}"))?;
        for (path, cached) in plan.pair(paths) {
            if org::is_side_file(&path) {
                continue;
            }
            let carried = cached.is_some();
            let read = if let Some(fields) = cached {
                Ok(fields)
            } else if is_pdf_path(&path) {
                read_pdf_with_meta(self.fs.as_ref(), &path)
            } else if excalidraw::is_excalidraw_path(&path) {
                excalidraw::read_file(&path)
            } else if path.extension().and_then(|ext| ext.to_str()) == Some("tid") {
                read_tid_file(self.fs.as_ref(), &path)
            } else if markdown::is_markdown_path(&path) {
                markdown::read_file(&path)
            } else if org::is_org_path(&path) {
                let read = self.read_org_file(&path);
                let Ok(fields) = self.listed(&path, read) else {
                    continue;
                };
                Ok(fields)
            } else {
                continue;
            };
            let Ok(fields) = self.listed(&path, read) else {
                continue;
            };
            let Some(title) = fields.get("title").cloned() else {
                continue;
            };
            let stored = StoredTiddler { fields, path };
            match loaded.get_mut(&title) {
                // A file carried over from memory stays in `loaded`, for a load that fails below.
                Some(first) if carried => others.push(std::mem::replace(first, stored)),
                Some(_) => others.push(stored),
                None => drop(loaded.insert(title, stored)),
            }
        }
        self.keep_one_per_title(others, loaded);
        Ok(())
    }

    /// Vault-mode reload: `$:/`-prefixed TW state lives under the hidden
    /// `.tiddly/tiddlers` dir as `.tid` files (read the same way as Native);
    /// everything else the user sees is read directly from the vault's own
    /// `.md` notes and image/PDF attachments. Any dotfile/dot-directory
    /// (`.obsidian/`, `.git/`, `.trash/`, …) and any other file type is
    /// skipped entirely — never read, never modified. So is `<vault>/exports`,
    /// where the app writes documents: read back, they would be new notes
    /// without the original's tags, and a private one would be published.
    fn reload_vault(
        &mut self,
        loaded: &mut BTreeMap<String, StoredTiddler>,
        plan: &mut ReloadPlan,
    ) -> AppResult<()> {
        let mut titles: HashSet<String> = HashSet::new();

        let paths = self.fs.walk_files(&self.tiddlers_dir, &|_| true).0;
        for (path, cached) in plan.pair(paths) {
            if path.extension().and_then(|ext| ext.to_str()) != Some("tid") {
                continue;
            }
            let read = cached.map_or_else(|| read_tid_file(self.fs.as_ref(), &path), Ok);
            let Ok(fields) = self.listed(&path, read) else {
                continue;
            };
            let Some(title) = fields.get("title").cloned() else {
                continue;
            };
            titles.insert(title.clone());
            loaded.insert(title, StoredTiddler { fields, path });
        }

        let not_hidden = |path: &Path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| !name.starts_with('.'))
        };
        let is_exports = |path: &Path| {
            path.parent() == Some(self.root_dir.as_path())
                && path
                    .file_name()
                    .is_some_and(|name| name.eq_ignore_ascii_case("exports"))
        };
        let keep = |path: &Path| not_hidden(path) && !is_exports(path);
        let paths = vfs::shallow_first(self.fs.walk_files(&self.root_dir, &keep).0);
        for (path, cached) in plan.pair(paths) {
            let Some(ext) = path.extension().and_then(|ext| ext.to_str()) else {
                continue;
            };
            if excalidraw::is_excalidraw_path(&path) {
                let read = cached.map_or_else(|| excalidraw::read_file(&path), Ok);
                let Ok(fields) = self.listed(&path, read) else {
                    continue;
                };
                let title = fields["title"].clone();
                titles.insert(title.clone());
                loaded.insert(title, StoredTiddler { fields, path });
            } else if ext.eq_ignore_ascii_case("md") {
                let read =
                    cached.map_or_else(|| obsidian::read_md_file(&path, &mut self.heads), Ok);
                let Ok(mut fields) = self.listed(&path, read) else {
                    continue;
                };
                // A front matter `title` is cosmetic in Obsidian. It names the tiddler only
                // when the file name is the one the app gave that title.
                let title = fields
                    .get("title")
                    .filter(|title| {
                        !titles.contains(*title)
                            && !obsidian::is_state_title(title)
                            && obsidian::is_file_name_of(&path, title)
                    })
                    .cloned()
                    .unwrap_or_else(|| obsidian::title_from_path(&self.root_dir, &path, &titles));
                // TW's wiki store indexes every tiddler by this field, so it must
                // always be present, same as the header-parsed `title` in
                // `read_tid_file`. Likewise, a note
                // authored purely in Obsidian has no `type:` frontmatter key,
                // so default it here (mirrors `save_tiddler`'s default for
                // notes that *do* go through the app first).
                fields.insert("title".to_string(), title.clone());
                fields
                    .entry("type".to_string())
                    .or_insert_with(|| "text/x-markdown".to_string());
                titles.insert(title.clone());
                loaded.insert(title, StoredTiddler { fields, path });
            } else if let Some(mime) = obsidian::is_attachment_extension(ext) {
                let read = cached.map_or_else(|| obsidian::read_attachment_file(&path, mime), Ok);
                let Ok(mut fields) = self.listed(&path, read) else {
                    continue;
                };
                let title = obsidian::stated_title(&fields, &path, &titles)
                    .unwrap_or_else(|| obsidian::title_from_path(&self.root_dir, &path, &titles));
                fields.insert("title".to_string(), title.clone());
                titles.insert(title.clone());
                loaded.insert(title, StoredTiddler { fields, path });
            }
        }

        Ok(())
    }

    /// Graph-mode reload: `$:/`-prefixed TW state lives under the hidden
    /// `.tiddly/tiddlers` dir as `.tid` files (read the same way as Native);
    /// pages come from `pages/*.md`, journal entries from `journals/*.md`
    /// (title derived from the filename via the graph's configured journal
    /// date formats, falling back to basename handling for anything that
    /// doesn't parse as a date), and attachments from `assets/*`. Nothing
    /// else in the graph — `logseq/` itself, `.git/`, stray root files — is
    /// ever read or modified.
    fn reload_graph(
        &mut self,
        loaded: &mut BTreeMap<String, StoredTiddler>,
        plan: &mut ReloadPlan,
    ) -> AppResult<()> {
        let mut titles: HashSet<String> = HashSet::new();

        let paths = self.fs.walk_files(&self.tiddlers_dir, &|_| true).0;
        for (path, cached) in plan.pair(paths) {
            if path.extension().and_then(|ext| ext.to_str()) != Some("tid") {
                continue;
            }
            let read = cached.map_or_else(|| read_tid_file(self.fs.as_ref(), &path), Ok);
            let Ok(fields) = self.listed(&path, read) else {
                continue;
            };
            let Some(title) = fields.get("title").cloned() else {
                continue;
            };
            titles.insert(title.clone());
            loaded.insert(title, StoredTiddler { fields, path });
        }

        let pages_dir = self.root_dir.join(logseq::PAGES_DIR);
        let paths = vfs::shallow_first(self.fs.walk_files(&pages_dir, &|_| true).0);
        let triple_lowbar = logseq::uses_triple_lowbar(&self.root_dir);
        for (path, cached) in plan.pair(paths) {
            if excalidraw::is_excalidraw_path(&path) {
                let read = cached.map_or_else(|| excalidraw::read_file(&path), Ok);
                let Ok(fields) = self.listed(&path, read) else {
                    continue;
                };
                let title = fields["title"].clone();
                titles.insert(title.clone());
                loaded.insert(title, StoredTiddler { fields, path });
                continue;
            }
            if path
                .extension()
                .and_then(|ext| ext.to_str())
                .map(|ext| ext.eq_ignore_ascii_case("md"))
                != Some(true)
            {
                continue;
            }
            let read = cached.map_or_else(|| logseq::read_page_file(&path, &mut self.heads), Ok);
            let Ok(mut fields) = self.listed(&path, read) else {
                continue;
            };
            let title = logseq::title_from_page_path(&pages_dir, &path, &titles, triple_lowbar);
            fields.insert("title".to_string(), title.clone());
            fields
                .entry("type".to_string())
                .or_insert_with(|| "text/x-markdown".to_string());
            titles.insert(title.clone());
            loaded.insert(title, StoredTiddler { fields, path });
        }

        let journals_dir = self.root_dir.join(logseq::JOURNALS_DIR);
        let journal_formats = logseq::read_journal_formats(&self.root_dir);
        let paths = vfs::shallow_first(self.fs.walk_files(&journals_dir, &|_| true).0);
        for (path, cached) in plan.pair(paths) {
            if path
                .extension()
                .and_then(|ext| ext.to_str())
                .map(|ext| ext.eq_ignore_ascii_case("md"))
                != Some(true)
            {
                continue;
            }
            let read = cached.map_or_else(|| logseq::read_page_file(&path, &mut self.heads), Ok);
            let Ok(mut fields) = self.listed(&path, read) else {
                continue;
            };
            let stem = path
                .file_stem()
                .and_then(|stem| stem.to_str())
                .unwrap_or_default();
            let title =
                logseq::journal_title_from_stem(stem, &journal_formats).unwrap_or_else(|| {
                    logseq::title_from_page_path(&journals_dir, &path, &titles, false)
                });
            fields.insert("title".to_string(), title.clone());
            fields
                .entry("type".to_string())
                .or_insert_with(|| "text/x-markdown".to_string());
            titles.insert(title.clone());
            loaded.insert(title, StoredTiddler { fields, path });
        }

        let assets_dir = self.root_dir.join(logseq::ASSETS_DIR);
        let paths = vfs::shallow_first(self.fs.walk_files(&assets_dir, &|_| true).0);
        for (path, cached) in plan.pair(paths) {
            let Some(ext) = path.extension().and_then(|ext| ext.to_str()) else {
                continue;
            };
            let Some(mime) = logseq::is_attachment_extension(ext) else {
                continue;
            };
            let read = cached.map_or_else(|| logseq::read_attachment_file(&path, mime), Ok);
            let Ok(mut fields) = self.listed(&path, read) else {
                continue;
            };
            let title = obsidian::stated_title(&fields, &path, &titles)
                .unwrap_or_else(|| logseq::title_from_asset_path(&assets_dir, &path, &titles));
            fields.insert("title".to_string(), title.clone());
            titles.insert(title.clone());
            loaded.insert(title, StoredTiddler { fields, path });
        }

        Ok(())
    }

    /// Rescans the folder. Edits made outside the app are then no longer new, so for an open
    /// wiki use [`AppCore::reload_and_record_external_edits`], which queues them for sync.
    pub(crate) fn reload_from_disk(&mut self) -> AppResult<()> {
        self.reload().map(|_| ())
    }

    fn seed_defaults(&mut self) -> AppResult<()> {
        let (text, type_) = match self.format {
            WikiFormat::ObsidianVault => (
                "Welcome to your vault.\n\nTiddly reads and writes this vault's notes directly, so it stays fully compatible with Obsidian.",
                "text/x-markdown",
            ),
            WikiFormat::LogseqGraph => (
                "Welcome to your graph.\n\nTiddly reads and writes this graph's pages directly, so it stays fully compatible with Logseq.",
                "text/x-markdown",
            ),
            WikiFormat::Native => (
                "Welcome to your local TiddlyWiki.\n\nChanges are persisted in the selected wiki folder.",
                "text/vnd.tiddlywiki",
            ),
        };
        self.save_tiddler(
            "GettingStarted",
            btree_map([
                ("title", "GettingStarted"),
                ("text", text),
                ("tags", ""),
                ("type", type_),
            ]),
        )?;
        self.ensure_required_system_tiddlers()
    }

    fn ensure_required_system_tiddlers(&mut self) -> AppResult<()> {
        if !self.tiddlers.contains_key("$:/DefaultTiddlers") {
            self.save_tiddler(
                "$:/DefaultTiddlers",
                btree_map([
                    ("title", "$:/DefaultTiddlers"),
                    ("text", "[[GettingStarted]]"),
                ]),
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

    pub(crate) fn get_skinny_tiddlers(&self) -> Vec<TwFields> {
        self.tiddlers
            .values()
            .map(|stored| {
                let mut fields: TwFields = stored
                    .fields
                    .iter()
                    .filter(|(name, _)| name.as_str() != "text")
                    .map(|(name, value)| (name.clone(), value.clone()))
                    .collect();
                fields.insert("bag".to_string(), DEFAULT_BAG.to_string());
                fields.insert("revision".to_string(), self.window_revision(stored));
                fields
            })
            .collect()
    }

    /// A tiddler as a window loads it, with the revision `get_skinny_tiddlers` reports.
    pub(crate) fn window_tiddler(&self, title: &str) -> AppResult<TwFields> {
        let mut fields = self.get_tiddler(title)?;
        fields.insert(
            "revision".to_string(),
            self.window_revision(&self.tiddlers[title]),
        );
        Ok(fields)
    }

    pub(crate) fn get_tiddler(&self, title: &str) -> AppResult<TwFields> {
        let Some(stored) = self.tiddlers.get(title) else {
            return Err(format!("Tiddler not found: {title}"));
        };
        let mut fields = stored.fields.clone();
        fields.insert("bag".to_string(), DEFAULT_BAG.to_string());
        Ok(fields)
    }

    pub(crate) fn save_tiddler(
        &mut self,
        title: &str,
        mut incoming_fields: TwFields,
    ) -> AppResult<TwPutTiddlerResult> {
        self.check_folder()?;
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
        let window_revision = incoming_fields.get("revision").cloned();
        // The Trash as the window sent it, when it lacks changes that the store has.
        let mut sent_trash = None;
        if title == trash::TITLE {
            self.remember_trash();
            let sent = incoming_fields.get("text").cloned().unwrap_or_default();
            if let Some(merged) = self.late_trash(window_revision.as_deref(), &sent) {
                incoming_fields.insert("text".to_string(), merged);
                sent_trash = Some(sent);
            }
        }
        incoming_fields.insert("revision".to_string(), next_revision.to_string());
        let default_type = match self.format {
            WikiFormat::ObsidianVault if !obsidian::is_state_title(title) => "text/x-markdown",
            WikiFormat::LogseqGraph if !logseq::is_state_title(title) => "text/x-markdown",
            _ => "text/vnd.tiddlywiki",
        };
        let sent_type = incoming_fields.get("type").cloned();
        incoming_fields
            .entry("type".to_string())
            .or_insert_with(|| default_type.to_string());
        incoming_fields.insert("modified".to_string(), now.clone());
        incoming_fields
            .entry("created".to_string())
            .or_insert_with(|| {
                existing
                    .as_ref()
                    .and_then(|stored| stored.fields.get("created").cloned())
                    .unwrap_or_else(|| now.clone())
            });

        // A note whose `.org`/`.md`/`.tid` format changed (its type, or the Markdown setting) moves
        // to a new file; the old one is removed only after the new one is written.
        let claimed = self.claim_org_path(title, &mut incoming_fields)?;
        let (path, replaced_path) = match &claimed {
            Some((path, _)) => (path.clone(), None),
            None => self.path_for_write(title, &incoming_fields),
        };
        for file in replaced_path.iter().chain([&path]) {
            self.keep_unreadable(file)?;
        }
        let saved_path = path
            .canonicalize()
            .map(|canonical| canonical.display().to_string())
            .unwrap_or_else(|_| path.display().to_string());
        // Whether the file holds what the window sent, and so what the window goes on showing.
        let kept_as_sent;
        let mut saved_fields = None;
        let mut conflict = None;
        if self.format == WikiFormat::Native && org::is_org_path(&path) {
            let previous = existing
                .as_ref()
                .filter(|stored| stored.path == path)
                .map(|stored| &stored.fields)
                .or(claimed.as_ref().map(|(_, before)| before));
            let disk = fs::read_to_string(&path).ok();
            let asked = incoming_fields.clone();
            let mut sent = asked.clone();
            match window_revision {
                Some(revision) => sent.insert("revision".into(), revision),
                None => sent.remove("revision"),
            };
            if let Some(previous) = previous {
                self.drop_unedited(&path, &sent, &mut incoming_fields, previous);
            }
            if let Some(outside) = disk.as_ref().filter(|text| {
                previous.and_then(|fields| fields.get("text")) == Some(*text)
                    && self.replaces_unseen(&path, &sent)
            }) {
                org::keep_copy(&path, outside)?;
            }
            let (stored, copy) = self.write_org_tiddler(&path, &incoming_fields, previous, true)?;
            conflict = copy;
            kept_as_sent = stored == asked;
            if kept_as_sent {
                self.org_sent.remove(&path);
            } else {
                // False when the file won over the text, as in a conflict with an outside edit.
                // The same send again keeps the first answer: its text is by now the file's.
                let took_text = match self.org_sent.get(&path) {
                    Some((last, took_text))
                        if ["text", "revision"]
                            .iter()
                            .all(|name| last.get(*name) == sent.get(*name)) =>
                    {
                        *took_text
                    }
                    _ => {
                        stored.get("text") == sent.get("text")
                            || stored.get("text") != disk.as_ref()
                    }
                };
                self.org_sent.insert(path.clone(), (sent, took_text));
                saved_fields = Some(stored.clone());
            }
            incoming_fields = stored;
        } else {
            self.write_tiddler_file(title, &path, &incoming_fields)?;
            // The `.md` notes of a vault or graph read back as Markdown, whatever type was sent.
            kept_as_sent = sent_trash.is_none()
                && (self.format == WikiFormat::Native
                    || !markdown::is_markdown_path(&path)
                    || sent_type.as_deref() == Some(default_type));
        }
        if let Some(old) = replaced_path {
            remove_note_files(self.fs.as_ref(), &old)?;
        }

        // Always visible in `tauri dev` / terminal stderr (independent of log plugin filters).
        eprintln!("[tiddly] saved tiddler {:?} -> {}", title, saved_path);
        info!("saved tiddler {:?} -> {}", title, saved_path);

        self.stamp(&path);
        let modified = incoming_fields.get("modified").cloned().unwrap_or(now);
        // The window goes on showing what it sent, so a reload must not split this file anew.
        let written = self.file_stamps.get(path.as_os_str()).copied();
        if let Some(stamp) = written.filter(|_| kept_as_sent && self.format != WikiFormat::Native) {
            self.disk_stamps.insert(path.as_os_str().to_owned(), stamp);
        }
        let stored = StoredTiddler {
            fields: incoming_fields,
            path,
        };
        // A bare number matches no `window_revision`, so the next sync loads the note.
        let revision = if kept_as_sent {
            self.window_revision(&stored)
        } else {
            next_revision.to_string()
        };
        self.tiddlers.insert(title.to_string(), stored);
        if let Some(sent) = sent_trash {
            self.remember_sent_trash(&revision, &sent);
        }

        Ok(TwPutTiddlerResult {
            bag: DEFAULT_BAG.to_string(),
            revision,
            saved_path,
            fields: saved_fields,
            modified,
            conflict,
        })
    }

    /// Imports a dropped `.tid` or `.json` (TiddlyWiki export) file, saving each parsed
    /// tiddler to disk via `save_tiddler`. Returns the titles that were imported. A tiddler
    /// missing a `title` field falls back to the file's stem (suffixed for later entries in a
    /// multi-tiddler JSON file).
    pub(crate) fn import_file(&mut self, path: &Path) -> AppResult<Vec<String>> {
        let extension = path
            .extension()
            .and_then(|ext| ext.to_str())
            .map(|ext| ext.to_ascii_lowercase());
        if extension.as_deref() == Some("apkg") {
            return self.import_apkg(path);
        }
        if extension.as_deref() == Some("pdf") {
            return self.import_pdf(path);
        }
        if extension.as_deref() == Some(org::EXTENSION) {
            return self.import_org(path);
        }
        let contents = self
            .fs
            .read_to_string(path)
            .map_err(|error| error.to_string())?;
        let fallback_title = path
            .file_stem()
            .and_then(|stem| stem.to_str())
            .unwrap_or("Imported Tiddler")
            .to_string();

        let tiddlers: Vec<TwFields> = match extension.as_deref() {
            Some("tid") => vec![parse_tid_content(&contents)],
            Some(markdown::EXTENSION) => vec![btree_map([
                ("title", fallback_title.as_str()),
                ("type", markdown::MARKDOWN_TYPE),
                ("text", contents.as_str()),
            ])],
            Some("json") => parse_json_tiddlers(&contents)?,
            Some("ics") => self.import_ics_events(&contents)?,
            _ => {
                return Err(format!(
                "Unsupported file type for import (expected .tid, .json, .ics, .apkg, or .pdf): {}",
                path.display()
            ))
            }
        };

        let mut titles = Vec::with_capacity(tiddlers.len());
        for (index, mut fields) in tiddlers.into_iter().enumerate() {
            // An imported file must not move a note's file.
            fields.remove(org::RENAMED_FROM);
            let title = fields
                .get("title")
                .cloned()
                .filter(|title| !title.is_empty())
                .unwrap_or_else(|| {
                    if index == 0 {
                        fallback_title.clone()
                    } else {
                        format!("{fallback_title} ({})", index + 1)
                    }
                });
            self.save_tiddler(&title, fields)?;
            titles.push(title);
        }
        Ok(titles)
    }

    /// Imports a PDF as one binary tiddler (`type: application/pdf`, base64 `text`), titled
    /// after the file name. A clash gets ` (2)`, ` (3)`, … before the extension, so a second
    /// copy never overwrites the first (and its annotations).
    fn import_pdf(&mut self, path: &Path) -> AppResult<Vec<String>> {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let bytes = self.fs.read(path).map_err(|error| error.to_string())?;
        let stem = path
            .file_stem()
            .and_then(|stem| stem.to_str())
            .unwrap_or("Imported PDF");
        let mut title = format!("{stem}.pdf");
        let mut n = 2;
        while self.tiddlers.contains_key(&title) {
            title = format!("{stem} ({n}).pdf");
            n += 1;
        }
        let mut fields = TwFields::new();
        fields.insert("title".to_string(), title.clone());
        fields.insert("type".to_string(), "application/pdf".to_string());
        fields.insert("text".to_string(), STANDARD.encode(bytes));
        self.save_tiddler(&title, fields)?;
        Ok(vec![title])
    }

    /// Imports every note in an Anki package as a tiddler. A note imported before (same
    /// `anki-note-id`) updates its tiddler in place and keeps the user's edits (see
    /// `apkg::merge_stored`); a new note gets a title from its first field, deduped against the
    /// wiki.
    fn import_apkg(&mut self, path: &Path) -> AppResult<Vec<String>> {
        let notes = apkg::read_notes(path)?;
        let media = apkg::media_count(path)?;
        let mut existing: std::collections::HashMap<String, String> = self
            .tiddlers
            .iter()
            // An earlier import could make a system tiddler: never write to one again.
            .filter(|(title, _)| !title.starts_with("$:/"))
            // A draft holds its note's id too.
            .filter(|(_, stored)| !stored.fields.contains_key("draft.of"))
            .filter_map(|(title, stored)| {
                Some((
                    stored.fields.get(apkg::NOTE_ID_FIELD)?.clone(),
                    title.clone(),
                ))
            })
            .collect();
        let mut titles = Vec::with_capacity(notes.len());
        let (mut cards, mut skipped, mut kept) = (0, 0, 0);
        let mut tags_read = std::collections::HashMap::new();
        for note in &notes {
            let mut fields = apkg::note_fields(note);
            let tags = fields["tags"].clone();
            if !tags_read.contains_key(&tags) {
                tags_read.insert(tags.clone(), self.imported_tags(&tags)?);
            }
            fields.insert("tags".to_string(), tags_read[&tags].clone());
            let mut edited = false;
            let title = match existing.get(&note.id.to_string()) {
                Some(title) => {
                    if let Some(stored) = self.tiddlers.get(title) {
                        edited = apkg::merge_stored(&mut fields, note.id, &stored.fields);
                    }
                    title.clone()
                }
                None => {
                    let mut base = apkg::note_title(note);
                    // A title that the next load reads differently could be a system title,
                    // or the title of another note.
                    loop {
                        let read = self.title_read_back(&base);
                        if read == base {
                            break;
                        }
                        base = apkg::clean_title(&read, note.id);
                    }
                    let mut title = base.clone();
                    let mut n = 2;
                    while self.tiddlers.contains_key(&title) {
                        title = format!("{base} ({n})");
                        n += 1;
                    }
                    existing.insert(note.id.to_string(), title.clone());
                    title
                }
            };
            fields.insert("title".to_string(), title.clone());
            self.save_tiddler(&title, fields)?;
            let left_out = apkg::skipped_cards(note);
            skipped += left_out;
            let written = if edited {
                0
            } else {
                note.ords.len() - left_out
            };
            kept += usize::from(edited);
            cards += written;
            if edited || written > 0 {
                self.import_counted.push(title.clone());
            }
            titles.push(title);
        }
        let file = path.file_name().unwrap_or_default().to_string_lossy();
        self.import_cards += cards;
        for (count, one, many) in [
            (
                skipped,
                "Anki card was not imported",
                "Anki cards were not imported",
            ),
            (
                media,
                "picture or sound file was not imported",
                "picture or sound files were not imported",
            ),
            (
                kept,
                "edited note was kept as it is",
                "edited notes were kept as they are",
            ),
        ] {
            if count > 0 {
                let what = if count == 1 { one } else { many };
                self.import_notices.push(format!("{file}: {count} {what}."));
            }
        }
        Ok(titles)
    }

    /// The title that the next load gives a new note saved as `title`. A Logseq graph takes it
    /// from the file name and decodes `%XX`; the other formats keep it in the file.
    fn title_read_back(&self, title: &str) -> String {
        if self.format != WikiFormat::LogseqGraph {
            return title.to_string();
        }
        // No name counts as taken, so no file adds a suffix to it.
        let path = logseq::allocate_page_path(&self.root_dir, title, &|_| false);
        let pages_dir = self.root_dir.join(logseq::PAGES_DIR);
        let triple_lowbar = logseq::uses_triple_lowbar(&self.root_dir);
        logseq::title_from_page_path(&pages_dir, &path, &HashSet::new(), triple_lowbar)
    }

    /// `tags` as this wiki's format reads them back after a save, without system tags. A format
    /// can split a tag (a Logseq graph does at a comma), and a part can then be a system tag.
    fn imported_tags(&mut self, tags: &str) -> AppResult<String> {
        let dir = std::env::temp_dir().join(format!("tiddly-probe-{}", uuid::Uuid::new_v4()));
        let native = self.format == WikiFormat::Native;
        let path = dir.join(if native { "probe.tid" } else { "probe.md" });
        self.fs
            .create_dir_all(&dir)
            .map_err(|error| error.to_string())?;
        let mut tags = tags.to_string();
        let read = loop {
            let fields = btree_map([("title", "probe"), ("tags", &tags), ("text", "")]);
            let read = self
                .write_tiddler_file("probe", &path, &fields)
                .and_then(|()| match self.format {
                    WikiFormat::Native => read_tid_file(self.fs.as_ref(), &path),
                    WikiFormat::ObsidianVault => obsidian::read_md_file(&path, &mut HashMap::new()),
                    WikiFormat::LogseqGraph => logseq::read_page_file(&path, &mut HashMap::new()),
                });
            let read = match read {
                Ok(fields) => apkg::without_system_tags(
                    fields.get("tags").map(String::as_str).unwrap_or_default(),
                ),
                Err(error) => break Err(error),
            };
            if read == tags {
                break Ok(tags);
            }
            tags = read;
        };
        self.heads.remove(&path);
        let _ = self.fs.remove_file(&path);
        let _ = self.fs.remove_dir(&dir);
        read
    }

    /// Parses every `VEVENT` in an `.ics` file into tiddler field maps, each with
    /// a `title` already assigned: an event whose `calendar-uid` matches an
    /// existing `CalendarEvent` tiddler reuses that tiddler's title (so
    /// re-importing the same calendar updates events in place instead of
    /// duplicating them); otherwise a fresh title is allocated from the event's
    /// summary, deduped against both existing tiddlers and the rest of this batch.
    fn import_ics_events(&mut self, contents: &str) -> AppResult<Vec<TwFields>> {
        let events = ics::parse_events(contents);
        if events.is_empty() {
            return Err("No calendar events found in .ics file".to_string());
        }
        let mut used_titles: HashSet<String> = HashSet::new();
        let mut result = Vec::with_capacity(events.len());
        for event in events {
            let title = self.title_for_calendar_event(&event, &mut used_titles);
            let mut fields = event.to_fields();
            fields.insert("title".to_string(), title);
            result.push(fields);
        }
        Ok(result)
    }

    fn title_for_calendar_event(
        &self,
        event: &ics::IcsEvent,
        used_titles: &mut HashSet<String>,
    ) -> String {
        if let Some(uid) = &event.uid {
            let existing_title = self.tiddlers.iter().find_map(|(title, stored)| {
                (stored.fields.get("calendar-uid") == Some(uid)).then(|| title.clone())
            });
            if let Some(title) = existing_title {
                used_titles.insert(title.clone());
                return title;
            }
        }

        let base = event.display_title();
        let mut candidate = base.clone();
        let mut counter = 2;
        while self.tiddlers.contains_key(&candidate) || used_titles.contains(&candidate) {
            candidate = format!("{base} ({counter})");
            counter += 1;
        }
        used_titles.insert(candidate.clone());
        candidate
    }

    /// Resolves the on-disk path for a brand-new tiddler (title not already
    /// in `self.tiddlers`), per format: `$:/`-prefixed state always goes to
    /// the `.tid` state dir; vault-mode notes get a fresh `.md` path at the
    /// vault root, graph-mode pages one under `pages/`. See also
    /// `allocate_attachment_path`.
    fn allocate_path_for_new_tiddler(&self, title: &str, fields: &TwFields) -> PathBuf {
        // Drawings are `.excalidraw` files in every format, next to the wiki's notes.
        if excalidraw::is_excalidraw_type(fields) && !title.starts_with("$:/") {
            let dir = match self.format {
                WikiFormat::Native => self.tiddlers_dir.clone(),
                WikiFormat::ObsidianVault => self.root_dir.clone(),
                WikiFormat::LogseqGraph => self.root_dir.join(logseq::PAGES_DIR),
            };
            return self.allocate_path_in(&dir, title, excalidraw::EXTENSION);
        }
        if let Some(path) = self.allocate_attachment_path(title, fields) {
            return path;
        }
        match self.format {
            WikiFormat::Native if is_pdf_fields(fields) => self.allocate_pdf_path(title),
            WikiFormat::Native if org::wants_org_file(title, fields) => {
                self.allocate_tid_path_with_extension(title, org::EXTENSION)
            }
            WikiFormat::Native if self.wants_markdown_file(title, fields) => {
                self.allocate_tid_path_with_extension(title, markdown::EXTENSION)
            }
            WikiFormat::Native => self.allocate_tid_path(title),
            WikiFormat::ObsidianVault => {
                if obsidian::is_state_title(title) {
                    self.allocate_tid_path(title)
                } else {
                    obsidian::allocate_md_path(&self.root_dir, title, &|path| self.taken(path))
                }
            }
            WikiFormat::LogseqGraph => {
                if logseq::is_state_title(title) {
                    self.allocate_tid_path(title)
                } else {
                    self.unreadable_journal(title).unwrap_or_else(|| {
                        logseq::allocate_page_path(&self.root_dir, title, &|path| self.taken(path))
                    })
                }
            }
        }
    }

    /// Where a vault or graph keeps a new image or PDF: its own file, at the vault root or in
    /// `assets/`. One that has no such file, as a web image or a `.bmp`, goes to the `.tid` state
    /// dir, because a `.md` file cannot hold it.
    fn allocate_attachment_path(&self, title: &str, fields: &TwFields) -> Option<PathBuf> {
        let type_ = fields.get("type").filter(|type_| is_binary_type(type_))?;
        let dir = match self.format {
            WikiFormat::Native => return None,
            _ if title.starts_with("$:/") => return None,
            WikiFormat::ObsidianVault => self.root_dir.clone(),
            WikiFormat::LogseqGraph => self.root_dir.join(logseq::ASSETS_DIR),
        };
        let has_bytes = fields.get("text").is_some_and(|text| !text.is_empty());
        let name = obsidian::attachment_name(title, type_).filter(|_| has_bytes);
        Some(match name {
            Some((name, extension)) => self.allocate_path_in(&dir, name, extension),
            None => self.allocate_tid_path(title),
        })
    }

    /// Serializes `fields` to `path`, per format: `.tid` for Native and for
    /// `$:/`-prefixed vault/graph-mode state, `.md` frontmatter/properties
    /// for vault notes and graph pages, base64 for vault/graph image/PDF
    /// attachments.
    fn write_tiddler_file(&mut self, title: &str, path: &Path, fields: &TwFields) -> AppResult<()> {
        if excalidraw::is_excalidraw_path(path) {
            return excalidraw::write_file(path, fields);
        }
        match self.format {
            WikiFormat::Native if is_pdf_path(path) => {
                write_pdf_with_meta(self.fs.as_ref(), path, fields)
            }
            WikiFormat::Native if markdown::is_markdown_path(path) => {
                markdown::write_file(path, fields)
            }
            WikiFormat::Native => write_tid_file(self.fs.as_ref(), path, fields),
            WikiFormat::ObsidianVault => {
                if is_tid_path(path) {
                    write_tid_file(self.fs.as_ref(), path, fields)
                } else if fields
                    .get("type")
                    .map(|type_| obsidian::is_binary_type(type_))
                    .unwrap_or(false)
                {
                    obsidian::write_attachment_file(path, fields)
                } else {
                    obsidian::write_md_file(path, fields, self.head_of(title, path))
                }
            }
            WikiFormat::LogseqGraph => {
                if is_tid_path(path) {
                    write_tid_file(self.fs.as_ref(), path, fields)
                } else if fields
                    .get("type")
                    .map(|type_| logseq::is_binary_type(type_))
                    .unwrap_or(false)
                {
                    logseq::write_attachment_file(path, fields)
                } else {
                    logseq::write_page_file(path, fields, self.head_of(title, path))
                }
            }
        }
    }

    pub(crate) fn delete_tiddler(&mut self, title: &str) -> AppResult<()> {
        self.check_folder()?;
        let Some(path) = self.tiddlers.get(title).map(|stored| stored.path.clone()) else {
            return Ok(());
        };
        self.keep_unreadable(&path)?;
        let Some(stored) = self.tiddlers.remove(title) else {
            return Ok(());
        };
        if self.fs.exists(&stored.path) {
            self.fs
                .remove_file(&stored.path)
                .map_err(|error| error.to_string())?;
        }
        let meta = meta_path(&stored.path);
        let extension = stored.path.extension().and_then(|ext| ext.to_str());
        let is_attachment = extension.and_then(obsidian::is_attachment_extension);
        let has_sidecar = (self.format != WikiFormat::Native && is_attachment.is_some())
            || is_pdf_path(&stored.path)
            || excalidraw::is_excalidraw_path(&stored.path)
            || (self.format == WikiFormat::Native && markdown::is_markdown_path(&stored.path));
        if has_sidecar && self.fs.exists(&meta) {
            self.fs
                .remove_file(&meta)
                .map_err(|error| error.to_string())?;
        }
        // Never prune folders inside a user-curated Obsidian vault or Logseq
        // graph; only prune inside the app-owned `.tid` state dir (Native
        // tiddlers/, or the hidden .tiddly/tiddlers state dir).
        if self.format == WikiFormat::Native || obsidian::is_state_title(title) {
            remove_empty_dirs_up_to(self.fs.as_ref(), stored.path.parent(), &self.tiddlers_dir)?;
        }
        Ok(())
    }

    /// A raw `<title>.pdf` path (plus `.meta` sidecar) for a native-mode PDF tiddler.
    fn allocate_pdf_path(&self, title: &str) -> PathBuf {
        let sanitized = sanitize_title_for_path(title);
        let base_name = sanitized
            .strip_suffix(".pdf")
            .or_else(|| sanitized.strip_suffix(".PDF"))
            .unwrap_or(&sanitized);
        (0_u32..)
            .map(|n| match n {
                0 => self.tiddlers_dir.join(format!("{base_name}.pdf")),
                n => self.tiddlers_dir.join(format!("{base_name}_{n}.pdf")),
            })
            .find(|pdf| !self.taken(pdf) && !self.taken(&meta_path(pdf)))
            .expect("an unused path")
    }

    fn unreadable_journal(&self, title: &str) -> Option<PathBuf> {
        let formats = logseq::read_journal_formats(&self.root_dir);
        let journals = self.root_dir.join(logseq::JOURNALS_DIR);
        let mut paths = self
            .unreadable
            .keys()
            .filter(|path| path.starts_with(&journals));
        let named = |path: &&PathBuf| {
            let stem = path.file_stem().and_then(|stem| stem.to_str());
            stem.and_then(|stem| logseq::journal_title_from_stem(stem, &formats))
                .is_some_and(|journal| journal == title)
        };
        paths.find(named).cloned()
    }

    /// Whether `path` is in use. An unreadable file is free: a save copies it away first.
    fn taken(&self, path: &Path) -> bool {
        self.tiddlers.values().any(|stored| stored.path == path)
            || (self.fs.exists(path) && !self.unreadable.contains_key(path))
    }

    /// Where to write `title`, and the file it replaces. A note whose `.md`/`.tid` format
    /// changed (its type, or the Markdown setting) moves to a new file; the caller removes the
    /// old one only after the new one is written.
    pub(in crate::app_core) fn path_for_write(
        &self,
        title: &str,
        fields: &TwFields,
    ) -> (PathBuf, Option<PathBuf>) {
        match self.tiddlers.get(title).map(|stored| stored.path.clone()) {
            Some(old)
                if self.format == WikiFormat::Native
                    && is_note_file(&old)
                    && note_extension(&old) != self.wanted_note_extension(title, fields) =>
            {
                (self.allocate_path_for_new_tiddler(title, fields), Some(old))
            }
            Some(old) => (old, None),
            None => (self.allocate_path_for_new_tiddler(title, fields), None),
        }
    }

    fn wants_markdown_file(&self, title: &str, fields: &TwFields) -> bool {
        let setting = self
            .tiddlers
            .get(markdown::SETTING_TITLE)
            .map(|stored| &stored.fields);
        markdown::wants_markdown_file(title, fields, markdown::is_enabled(setting))
    }

    /// The note file extension a tiddler belongs in: `org`, `md` or `tid`.
    fn wanted_note_extension(&self, title: &str, fields: &TwFields) -> &'static str {
        if org::wants_org_file(title, fields) {
            org::EXTENSION
        } else if self.wants_markdown_file(title, fields) {
            markdown::EXTENSION
        } else {
            "tid"
        }
    }

    fn allocate_tid_path(&self, title: &str) -> PathBuf {
        self.allocate_tid_path_with_extension(title, "tid")
    }

    fn allocate_tid_path_with_extension(&self, title: &str, extension: &str) -> PathBuf {
        self.allocate_path_in(&self.tiddlers_dir, title, extension)
    }

    fn allocate_path_in(&self, dir: &Path, title: &str, extension: &str) -> PathBuf {
        let base_name = sanitize_title_for_path(title);
        let mut counter = 0_u32;

        loop {
            let suffix = if counter == 0 {
                String::new()
            } else {
                format!("_{counter}")
            };
            let candidate = dir.join(format!("{base_name}{suffix}.{extension}"));
            // A note must not get the name of a conflict copy, which is not loaded.
            let is_copy = extension == org::EXTENSION && !org::is_org_path(&candidate);
            if !is_copy && !self.taken(&candidate) {
                return candidate;
            }
            counter += 1;
        }
    }

    /// Notes for RAG/graph indexing. Binary attachments (base64 `text`) are
    /// excluded — there's no prose to embed and no `[[links]]` to scan.
    pub(crate) fn note_snapshot(&self) -> Vec<(String, TwFields)> {
        self.tiddlers
            .iter()
            .filter(|(_, stored)| {
                !stored
                    .fields
                    .get("type")
                    .map(|type_| obsidian::is_binary_type(type_))
                    .unwrap_or(false)
            })
            .map(|(title, stored)| (title.clone(), stored.fields.clone()))
            .collect()
    }

    /// Every tiddler for the search index, a file such as an image or PDF without its base64 text.
    pub(crate) fn search_snapshot(&self) -> Vec<(String, TwFields)> {
        self.tiddlers
            .iter()
            .map(|(title, stored)| {
                let binary = crate::sync::change::has_binary_text(&stored.fields);
                let fields = stored
                    .fields
                    .iter()
                    .filter(|(name, _)| !(binary && name.as_str() == "text"))
                    .map(|(name, value)| (name.clone(), value.clone()))
                    .collect();
                (title.clone(), fields)
            })
            .collect()
    }

    /// Image tiddlers for publishing, with their file size as `_size` in place of the bytes.
    pub(crate) fn image_snapshot(&self) -> Vec<(String, TwFields)> {
        self.tiddlers
            .iter()
            .filter(|(_, stored)| {
                let type_ = stored.fields.get("type");
                type_.is_some_and(|type_| type_.starts_with("image/"))
            })
            .map(|(title, stored)| {
                let mut fields = stored.fields.clone();
                let text = fields.remove("text").unwrap_or_default();
                let size = image_bytes(&text).len();
                fields.insert("_size".to_string(), size.to_string());
                (title.clone(), fields)
            })
            .collect()
    }
}

/// The file an image tiddler holds. SVG is plain text in a wiki and base64 in a
/// vault. Text that is neither goes up as it is: a broken image must not stop a publish.
pub(crate) fn image_bytes(text: &str) -> Vec<u8> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    if text.trim_start().starts_with('<') {
        return text.as_bytes().to_vec();
    }
    STANDARD
        .decode(text.split_whitespace().collect::<String>())
        .unwrap_or_else(|_| text.as_bytes().to_vec())
}

fn ensure_wiki_info(fs: &dyn Fs, root_dir: &Path) -> AppResult<()> {
    let wiki_info_path = root_dir.join("tiddlywiki.info");
    if fs.exists(&wiki_info_path) {
        return Ok(());
    }
    let contents = serde_json::to_string_pretty(&serde_json::json!({
        "description": "Local wiki data",
        "plugins": [],
        "themes": ["tiddlywiki/vanilla", "tiddlywiki/snowwhite"]
    }))
    .map_err(|error| error.to_string())?;
    fs.create_dir_all(root_dir)
        .map_err(|error| error.to_string())?;
    fs.write(&wiki_info_path, format!("{contents}\n").as_bytes())
        .map_err(|error| error.to_string())
}

fn read_wiki_info_value(fs: &dyn Fs, root_dir: &Path) -> AppResult<Value> {
    ensure_wiki_info(fs, root_dir)?;
    let wiki_info_path = root_dir.join("tiddlywiki.info");
    let raw = fs
        .read_to_string(&wiki_info_path)
        .map_err(|error| error.to_string())?;
    serde_json::from_str::<Value>(&raw).map_err(|error| error.to_string())
}

fn write_wiki_info_value(fs: &dyn Fs, root_dir: &Path, value: &Value) -> AppResult<()> {
    let wiki_info_path = root_dir.join("tiddlywiki.info");
    let contents = serde_json::to_string_pretty(value).map_err(|error| error.to_string())?;
    fs.write(&wiki_info_path, format!("{contents}\n").as_bytes())
        .map_err(|error| error.to_string())
}

fn read_tid_file(fs: &dyn Fs, path: &Path) -> AppResult<TwFields> {
    let contents = fs.read_to_string(path).map_err(|error| error.to_string())?;
    Ok(parse_tid_content(&contents))
}

pub(in crate::app_core) fn parse_tid_content(contents: &str) -> TwFields {
    // Windows editors add a byte order mark, which would hide the `title` line.
    let contents = contents.strip_prefix('\u{feff}').unwrap_or(contents);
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
    line_breaks::unfold(&mut fields);
    fields
}

/// Parses a dropped `.json` export into one or more tiddler field maps. TiddlyWiki's JSON
/// export format is either a single tiddler object or an array of tiddler objects; non-string
/// field values (arrays, numbers) are dropped since `.tid` fields are always plain strings.
fn parse_json_tiddlers(contents: &str) -> AppResult<Vec<TwFields>> {
    let value: Value = serde_json::from_str(contents).map_err(|error| error.to_string())?;
    let objects: Vec<Value> = match value {
        Value::Array(items) => items,
        object @ Value::Object(_) => vec![object],
        _ => return Err("Expected a JSON tiddler object or an array of tiddlers".to_string()),
    };

    objects
        .into_iter()
        .map(|object| {
            let Value::Object(map) = object else {
                return Err("Expected a JSON tiddler object".to_string());
            };
            Ok(map
                .into_iter()
                .filter_map(|(key, value)| match value {
                    Value::String(text) => Some((key, text)),
                    _ => None,
                })
                .collect())
        })
        .collect()
}

fn is_pdf_fields(fields: &TwFields) -> bool {
    fields
        .get("type")
        .is_some_and(|type_| type_.trim().eq_ignore_ascii_case("application/pdf"))
}

fn is_tid_path(path: &Path) -> bool {
    path.extension().is_some_and(|ext| ext == "tid")
}

fn is_pdf_path(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("pdf"))
}

/// TiddlyWiki's sidecar for a binary tiddler: `Paper.pdf` → `Paper.pdf.meta`.
fn meta_path(path: &Path) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(".meta");
    path.with_file_name(name)
}

/// Native-mode PDFs: the decoded bytes as a real `.pdf` (openable in any reader, no base64 bloat)
/// and every other field in a `.meta` sidecar, as TiddlyWiki's own file system adaptor does.
fn write_pdf_with_meta(fs: &dyn Fs, path: &Path, fields: &TwFields) -> AppResult<()> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    if let Some(parent) = path.parent() {
        fs.create_dir_all(parent)
            .map_err(|error| error.to_string())?;
    }
    let text = fields.get("text").map(String::as_str).unwrap_or_default();
    let bytes = STANDARD
        .decode(text.split_whitespace().collect::<String>())
        .map_err(|error| format!("PDF text is not base64: {error}"))?;
    fs.write(path, &bytes).map_err(|error| error.to_string())?;
    let mut meta_fields = line_breaks::fold(fields, &[]).into_owned();
    meta_fields.remove("text");
    let mut header = Vec::new();
    if let Some(title) = meta_fields.remove("title") {
        header.push(format!("title: {title}"));
    }
    header.extend(
        meta_fields
            .iter()
            .filter(|(name, _)| *name != "bag")
            .map(|(name, value)| format!("{name}: {value}")),
    );
    fs.write(
        &meta_path(path),
        format!("{}\n", header.join("\n")).as_bytes(),
    )
    .map_err(|error| error.to_string())
}

/// Reads a `.pdf` and its `.meta`; without a sidecar the file name is the title.
fn read_pdf_with_meta(fs: &dyn Fs, path: &Path) -> AppResult<TwFields> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let bytes = fs.read(path).map_err(|error| error.to_string())?;
    let mut fields = match fs.read_to_string(&meta_path(path)) {
        Ok(meta) => parse_tid_content(&meta),
        Err(error) if error.kind() == ErrorKind::NotFound => TwFields::new(),
        Err(error) => return Err(format!("{}: {error}", meta_path(path).display())),
    };
    fields.entry("title".to_string()).or_insert_with(|| {
        path.file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("Untitled.pdf")
            .to_string()
    });
    fields.insert("type".to_string(), "application/pdf".to_string());
    fields.insert("text".to_string(), STANDARD.encode(bytes));
    Ok(fields)
}

/// A plain note file whose format can switch between `.tid`, `.md` and `.org`.
fn is_note_file(path: &Path) -> bool {
    markdown::is_markdown_path(path)
        || org::is_org_path(path)
        || path.extension().and_then(|ext| ext.to_str()) == Some("tid")
}

fn note_extension(path: &Path) -> &'static str {
    if org::is_org_path(path) {
        org::EXTENSION
    } else if markdown::is_markdown_path(path) {
        markdown::EXTENSION
    } else {
        "tid"
    }
}

pub(in crate::app_core) fn remove_note_files(fs: &dyn Fs, path: &Path) -> AppResult<()> {
    if markdown::is_markdown_path(path) {
        markdown::remove_files(path)
    } else if fs.exists(path) {
        fs.remove_file(path).map_err(|error| error.to_string())
    } else {
        Ok(())
    }
}

fn write_tid_file(fs: &dyn Fs, path: &Path, fields: &TwFields) -> AppResult<()> {
    if let Some(parent) = path.parent() {
        fs.create_dir_all(parent)
            .map_err(|error| error.to_string())?;
    }

    let fields = line_breaks::fold(fields, &[]);
    let mut lines = Vec::new();
    if let Some(title) = fields.get("title") {
        lines.push(format!("title: {title}"));
    }
    for (name, value) in fields.iter() {
        if name == "title" || name == "text" || name == "bag" {
            continue;
        }
        lines.push(format!("{name}: {value}"));
    }
    let text = fields.get("text").cloned().unwrap_or_default();
    let mut output = lines.join("\n");
    output.push_str("\n\n");
    output.push_str(&text);

    fs.write(path, output.as_bytes())
        .map_err(|error| error.to_string())
}

fn remove_empty_dirs_up_to(fs: &dyn Fs, start: Option<&Path>, stop_at: &Path) -> AppResult<()> {
    let mut current = start.map(Path::to_path_buf);
    while let Some(dir) = current {
        if dir == stop_at || dir == stop_at.parent().unwrap_or(stop_at) {
            break;
        }
        let is_empty = fs
            .read_dir(&dir)
            .map_err(|error| error.to_string())?
            .is_empty();
        if !is_empty {
            break;
        }
        fs.remove_dir(&dir).map_err(|error| error.to_string())?;
        current = dir.parent().map(Path::to_path_buf);
    }
    Ok(())
}

pub(crate) fn sanitize_title_for_path(title: &str) -> String {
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

    let leading_spaces = sanitized
        .chars()
        .take_while(|character| *character == ' ')
        .count();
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

    if sanitized.is_empty() || sanitized.chars().all(|character| character == '_') {
        sanitized = title
            .chars()
            .map(|character| character as u32)
            .map(|code| code.to_string())
            .collect::<Vec<_>>()
            .join("-");
    }

    // Last, so that the codes above are cut too. `truncate` panics inside a character.
    sanitized.truncate(sanitized.floor_char_boundary(200));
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

/// The timestamp keeps ids readable and roughly ordered; the random suffix keeps
/// two records made in the same millisecond apart.
fn make_record_id(prefix: &str) -> String {
    let suffix = uuid::Uuid::new_v4().simple().to_string();
    format!("{prefix}-{}-{}", tw_timestamp_now(), &suffix[..8])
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

pub(crate) fn tw_timestamp_now() -> String {
    Utc::now().format("%Y%m%d%H%M%S%3f").to_string()
}

pub(crate) fn btree_map<const N: usize>(pairs: [(&str, &str); N]) -> TwFields {
    pairs
        .into_iter()
        .map(|(name, value)| (name.to_string(), value.to_string()))
        .collect()
}

#[cfg(test)]
mod image_bytes_tests {
    use super::image_bytes;

    #[test]
    fn image_bytes_reads_svg_text_and_base64() {
        assert_eq!(image_bytes("<svg/>"), b"<svg/>");
        assert_eq!(image_bytes("PHN2\nZy8+"), b"<svg/>");
        assert_eq!(image_bytes("not an image"), b"not an image");
    }
}

#[cfg(test)]
mod record_id_tests {
    use super::make_record_id;

    #[test]
    fn ids_made_in_the_same_millisecond_differ() {
        let ids: std::collections::HashSet<String> =
            (0..100).map(|_| make_record_id("subwiki")).collect();
        assert_eq!(ids.len(), 100);
    }

    #[test]
    fn ids_keep_their_prefix() {
        assert!(make_record_id("desktop").starts_with("desktop-"));
    }
}

#[cfg(test)]
mod import_file_tests {
    use super::*;
    use tempfile::tempdir;

    fn store_in(temp: &tempfile::TempDir) -> WikiStore {
        WikiStore::new(temp.path().join("wiki")).expect("create wiki store")
    }

    /// Gives the second deck of a legacy package the name `deck`.
    fn rename_deck(pkg: &Path, deck: &str) {
        let db = pkg.with_extension("sqlite");
        let mut zip = zip::ZipArchive::new(fs::File::open(pkg).unwrap()).unwrap();
        let mut entry = zip.by_name("collection.anki2").unwrap();
        std::io::copy(&mut entry, &mut fs::File::create(&db).unwrap()).unwrap();
        drop(entry);
        rusqlite::Connection::open(&db)
            .unwrap()
            .execute(
                "UPDATE col SET decks = ?1",
                [serde_json::json!({"2": {"name": deck}}).to_string()],
            )
            .unwrap();
        let mut zip = zip::ZipWriter::new(fs::File::create(pkg).unwrap());
        zip.start_file("collection.anki2", zip::write::SimpleFileOptions::default())
            .unwrap();
        std::io::copy(&mut fs::File::open(&db).unwrap(), &mut zip).unwrap();
        zip.finish().unwrap();
    }

    #[test]
    fn an_anki_import_makes_no_system_tag_or_title_in_any_wiki_format() {
        for (marker, config) in [
            (None, ""),
            (Some(".obsidian"), ""),
            (Some("logseq"), ""),
            (Some("logseq"), "{:file/name-format :triple-lowbar}"),
        ] {
            let temp = tempdir().expect("temp dir");
            if let Some(marker) = marker {
                let marker = temp.path().join("wiki").join(marker);
                fs::create_dir_all(&marker).unwrap();
                fs::write(marker.join("config.edn"), config).unwrap();
            }
            let mut store = store_in(&temp);
            for title in ["GettingStarted", "core"] {
                let note = btree_map([("title", title), ("text", "mine")]);
                store.save_tiddler(title, note).unwrap();
            }
            store.reload_from_disk().unwrap();
            let before = store.tiddlers.clone();
            let pkg = temp.path().join("deck.apkg");
            apkg::tests::write_apkg(
                &pkg,
                false,
                &[
                    (
                        10,
                        2,
                        &["%24:/core/ui/PageTemplate", "a"],
                        "x,$:/tags/Stylesheet",
                    ),
                    (11, 2, &["%2524:/core/ui/ViewTemplate", "b"], ""),
                    (12, 2, &["%47ettingStarted", "c"], ""),
                    (13, 2, &["50% of 100%", "d"], ""),
                ],
            );
            rename_deck(&pkg, "a,$:/tags/Stylesheet");

            let titles = store.import_file(&pkg).expect("import succeeds");
            store.reload_from_disk().unwrap();

            for (title, stored) in &before {
                let after = &store.tiddlers[title];
                assert_eq!(
                    after.fields.get("text"),
                    stored.fields.get("text"),
                    "{marker:?} {title}"
                );
            }
            assert_eq!(store.tiddlers.len(), before.len() + 4, "{marker:?}");
            for title in &titles {
                assert!(!title.starts_with("$:/"), "{marker:?} {title}");
                assert!(!before.contains_key(title), "{marker:?} {title}");
                let fields = &store.tiddlers.get(title).expect(title).fields;
                let tags = obsidian::parse_tw_tags_field(&fields["tags"]);
                assert!(
                    !tags.iter().any(|tag| tag.starts_with("$:/")),
                    "{marker:?} {tags:?}"
                );
            }
            assert_eq!(titles[3], "50% of 100%");
        }
    }

    #[test]
    fn an_anki_deck_with_a_comma_stays_usable_in_any_wiki_format() {
        for (marker, expected) in [
            (None, "Anki [[Anki/Spanish, basic]]"),
            (Some(".obsidian"), "Anki [[Anki/Spanish, basic]]"),
            // A comma separates tags in a Logseq page.
            (Some("logseq"), "Anki Anki/Spanish basic"),
        ] {
            let temp = tempdir().expect("temp dir");
            if let Some(marker) = marker {
                fs::create_dir_all(temp.path().join("wiki").join(marker)).unwrap();
            }
            let mut store = store_in(&temp);
            let pkg = temp.path().join("deck.apkg");
            apkg::tests::write_apkg(&pkg, false, &[(10, 2, &["perro", "dog"], "")]);
            rename_deck(&pkg, "Spanish, basic");
            store.import_file(&pkg).expect("import succeeds");
            assert_eq!(store.tiddlers["perro"].fields["tags"], expected);
            store.reload_from_disk().unwrap();
            assert_eq!(store.tiddlers["perro"].fields["tags"], expected);
        }
    }

    #[test]
    fn imports_an_anki_package_and_updates_it_on_reimport() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        let pkg = temp.path().join("Spanish.apkg");
        apkg::tests::write_apkg(
            &pkg,
            true,
            &[
                (10, 2, &["perro", "dog"], ""),
                (11, 2, &["{{c1::gato}} means cat"], ""),
            ],
        );

        let titles = store.import_file(&pkg).expect("import succeeds");
        assert_eq!(
            titles,
            vec!["perro".to_string(), "gato means cat".to_string()]
        );
        let fields = store.get_tiddler("perro").expect("tiddler saved");
        assert_eq!(
            fields.get("text").map(String::as_str),
            Some("perro :: dog <!--srs:aa-->")
        );
        assert_eq!(
            fields.get("tags").map(String::as_str),
            Some("Anki Anki/Lang/Spanish")
        );

        apkg::tests::write_apkg(&pkg, false, &[(10, 2, &["perro", "dog (animal)"], "")]);
        assert_eq!(
            store.import_file(&pkg).expect("reimport"),
            vec!["perro".to_string()]
        );
        let fields = store.get_tiddler("perro").expect("tiddler updated");
        assert_eq!(
            fields.get("text").map(String::as_str),
            Some("perro :: dog (animal) <!--srs:aa-->")
        );
    }

    #[test]
    fn anki_import_adds_reverse_cards_and_names_what_it_left_out() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        let pkg = temp.path().join("deck.apkg");
        apkg::tests::write_package(
            &pkg,
            false,
            &[
                (10, 2, &["el perro [sound:perro.mp3]", "the dog"], ""),
                (11, 2, &["Capital of France", "Paris", "y"], ""),
                (12, 2, &["hello", "hola"], ""),
                (13, 2, &["{{c1::a}} {{c2::b}}"], ""),
            ],
            &[(10, 1), (11, 1), (12, 1), (12, 2), (13, 1)],
            2,
        );

        store.import_file(&pkg).expect("import succeeds");
        let text =
            |store: &WikiStore, title: &str| store.get_tiddler(title).unwrap()["text"].clone();
        assert_eq!(
            text(&store, "el perro"),
            "el perro (sound left out) :: the dog <!--srs:aa-->\n\nthe dog :: el perro (sound left out) <!--srs:ra-->"
        );
        // The reverse card asks the second field alone, not the "add reverse" one.
        assert_eq!(
            text(&store, "Capital of France"),
            "; Capital of France <!--srs:ab-->\n: Paris\n: y\n\nParis :: Capital of France <!--srs:rb-->"
        );
        assert_eq!(text(&store, "a b"), "{{c1::a}} {{c2::b}} <!--srs:ad-->");
        // Two each: the reverse cards and the two deletions count.
        assert_eq!(store.import_cards, 8);
        // Only the third card type of "hello" has no card.
        assert_eq!(
            store.import_notices,
            [
                "deck.apkg: 1 Anki card was not imported.",
                "deck.apkg: 2 picture or sound files were not imported."
            ]
        );
    }

    #[test]
    fn anki_reimport_counts_only_the_notes_it_wrote() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        let pkg = temp.path().join("deck.apkg");
        apkg::tests::write_apkg(
            &pkg,
            false,
            &[
                (10, 1, &["perro", "dog"], ""),
                (11, 1, &["gato", "cat"], ""),
            ],
        );
        let import = |store: &mut WikiStore| {
            store.import_file(&pkg).expect("import succeeds");
            (
                std::mem::take(&mut store.import_cards),
                std::mem::take(&mut store.import_counted),
                std::mem::take(&mut store.import_notices),
            )
        };
        let edit = |store: &mut WikiStore, title: &str| {
            let mut fields = store.get_tiddler(title).unwrap();
            fields.insert("text".into(), "mine".into());
            store.save_tiddler(title, fields).unwrap();
        };
        import(&mut store);
        let both = vec!["perro".to_string(), "gato".to_string()];
        assert_eq!(import(&mut store), (2, both.clone(), vec![]));

        edit(&mut store, "perro");
        let notice = "deck.apkg: 1 edited note was kept as it is.";
        assert_eq!(import(&mut store), (1, both, vec![notice.to_string()]));

        edit(&mut store, "gato");
        let notice = "deck.apkg: 2 edited notes were kept as they are.";
        let (cards, counted, notices) = import(&mut store);
        assert_eq!((cards, counted.len()), (0, 2));
        assert_eq!(notices, [notice]);
    }

    #[test]
    fn anki_reimport_adds_the_reverse_card_and_keeps_the_reviewed_id() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        let pkg = temp.path().join("deck.apkg");
        let notes: &[(i64, i64, &[&str], &str)] = &[(10, 1, &["perro", "dog"], "")];
        apkg::tests::write_apkg(&pkg, false, notes);
        store.import_file(&pkg).unwrap();
        let mut fields = store.get_tiddler("perro").unwrap();
        fields.insert("text".into(), "perro :: dog <!--srs:reviewed-->".into());
        store.save_tiddler("perro", fields).unwrap();

        apkg::tests::write_package(&pkg, false, notes, &[(10, 1)], 0);
        store.import_file(&pkg).unwrap();
        assert_eq!(
            store.get_tiddler("perro").unwrap()["text"],
            "perro :: dog <!--srs:reviewed-->\n\ndog :: perro <!--srs:ra-->"
        );
    }

    #[test]
    fn anki_reimport_keeps_edits_tags_and_the_reviewed_marker() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        let pkg = temp.path().join("deck.apkg");
        let import = |store: &mut WikiStore, answer: &str| {
            let notes: &[(i64, i64, &[&str], &str)] = &[(10, 2, &["colours", answer], "new")];
            apkg::tests::write_apkg(&pkg, false, notes);
            store.import_file(&pkg).expect("import");
            store.get_tiddler("colours").expect("note")
        };
        let edit = |store: &mut WikiStore, name: &str, value: String| {
            let mut fields = store.get_tiddler("colours").expect("note");
            fields.insert(name.to_string(), value);
            store.save_tiddler("colours", fields).expect("save");
        };

        let fields = import(&mut store, "red<br>blue");
        assert_eq!(fields["text"], "; colours <!--srs:aa-->\n: red\n: blue");

        // A review under an older parser left the card's schedule under a question line marker.
        edit(
            &mut store,
            "text",
            "; colours <!--srs:k1-->\r\n: red\r\n: blue <!--srs:aa-->\n".into(),
        );
        edit(&mut store, "tags", "Anki mine [[two words]]".into());
        let fields = import(&mut store, "red<br>green");
        assert_eq!(fields["text"], "; colours <!--srs:k1-->\n: red\n: green");
        assert_eq!(
            fields["tags"],
            "Anki mine [[two words]] Anki/Lang/Spanish new"
        );

        let mine = format!("{}\n\nMy note", fields["text"]);
        edit(&mut store, "text", mine.clone());
        assert_eq!(import(&mut store, "red<br>pink")["text"], mine);
        assert_eq!(import(&mut store, "red<br>grey")["text"], mine);
    }

    #[test]
    fn anki_reimport_of_a_note_without_a_text_hash_keeps_changed_text() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        let pkg = temp.path().join("deck.apkg");
        let old = "; q\n: a\n: b <!--srs:aa-->";
        let note = btree_map([("title", "q"), ("text", old), ("anki-note-id", "10")]);
        store.save_tiddler("q", note).expect("save");
        let import = |store: &mut WikiStore, answer: &str| {
            apkg::tests::write_apkg(&pkg, false, &[(10, 1, &["q", answer], "")]);
            store.import_file(&pkg).expect("import");
            store.get_tiddler("q").expect("note")["text"].clone()
        };

        assert_eq!(import(&mut store, "a<br>c"), old);
        // The same text as the deck adopts the note, so later changes arrive.
        assert_eq!(import(&mut store, "a<br>b"), "; q <!--srs:aa-->\n: a\n: b");
        assert_eq!(import(&mut store, "a<br>c"), "; q <!--srs:aa-->\n: a\n: c");
    }

    #[test]
    fn anki_reimport_of_an_unchanged_deck_counts_no_note_as_edited() {
        for marker in [None, Some(".obsidian"), Some("logseq")] {
            let temp = tempdir().expect("temp dir");
            let root = temp.path().join("vault");
            fs::create_dir_all(root.join("pages")).expect("pages");
            if let Some(marker) = marker {
                fs::create_dir_all(root.join(marker)).expect("vault");
            }
            let pkg = temp.path().join("deck.apkg");
            let notes: &[(i64, i64, &[&str], &str)] = &[
                (10, 1, &["{{c1::a (b)}}<br>- c", "1. d<br>`e` &amp; f"], ""),
                (11, 1, &["g: [h]", "<ul><li>i_j</li></ul><br>  k &lt;"], ""),
            ];
            apkg::tests::write_apkg(&pkg, false, notes);
            for _ in 0..3 {
                let mut store = WikiStore::new(root.clone()).expect("open");
                for title in store.import_file(&pkg).expect("import") {
                    let fields = store.get_tiddler(&title).expect("note");
                    assert!(fields.contains_key("anki-text-hash"), "{marker:?} {title}");
                }
            }
        }
    }

    #[test]
    fn anki_reimport_updates_untouched_notes_in_vaults_after_a_reopen() {
        for marker in [".obsidian", "logseq"] {
            let temp = tempdir().expect("temp dir");
            let root = temp.path().join("vault");
            fs::create_dir_all(root.join(marker)).expect("vault");
            fs::create_dir_all(root.join("pages")).expect("pages");
            let pkg = temp.path().join("deck.apkg");
            for answer in ["red<br>blue", "red<br>green"] {
                apkg::tests::write_apkg(&pkg, false, &[(10, 1, &["colours", answer], "")]);
                let mut store = WikiStore::new(root.clone()).expect("open");
                store.import_file(&pkg).expect("import");
            }
            let store = WikiStore::new(root.clone()).expect("open");
            let text = store.get_tiddler("colours").expect("note")["text"].clone();
            assert!(text.contains(": green"), "{marker}: {text}");
        }
    }

    #[test]
    fn anki_reimport_leaves_a_draft_of_the_note_alone() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        let pkg = temp.path().join("deck.apkg");
        apkg::tests::write_apkg(&pkg, false, &[(10, 1, &["Alpha", "one"], "")]);
        store.import_file(&pkg).unwrap();
        let mut draft = store.get_tiddler("Alpha").unwrap();
        draft.insert("draft.of".into(), "Alpha".into());
        store.save_tiddler("Draft of 'Alpha'", draft).unwrap();
        let draft = store.get_tiddler("Draft of 'Alpha'").unwrap();

        apkg::tests::write_apkg(&pkg, false, &[(10, 1, &["Alpha", "two"], "")]);
        assert_eq!(store.import_file(&pkg).unwrap(), ["Alpha"]);
        assert_eq!(store.get_tiddler("Draft of 'Alpha'").unwrap(), draft);
    }

    #[test]
    fn anki_reimport_never_writes_to_a_system_tiddler() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        let title = "$:/core/ui/PageTemplate";
        let old = btree_map([("title", title), ("text", "old"), ("anki-note-id", "10")]);
        store.save_tiddler(title, old).expect("save");
        let pkg = temp.path().join("deck.apkg");
        apkg::tests::write_apkg(&pkg, false, &[(10, 1, &[title, "new"], "")]);
        assert_eq!(
            store.import_file(&pkg).expect("import"),
            vec!["core/ui/PageTemplate".to_string()]
        );
    }

    fn pdf_fields(title: &str, bytes: &[u8]) -> TwFields {
        use base64::{engine::general_purpose::STANDARD, Engine};
        btree_map([
            ("title", title),
            ("type", "application/pdf"),
            ("text", &STANDARD.encode(bytes)),
            ("tags", "Reading"),
        ])
    }

    #[test]
    fn native_pdfs_are_saved_as_a_raw_file_with_a_meta_sidecar() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        store
            .save_tiddler("Paper.pdf", pdf_fields("Paper.pdf", b"%PDF-1.4 raw"))
            .expect("save");

        let dir = temp.path().join("wiki").join("tiddlers");
        assert_eq!(
            fs::read(dir.join("Paper.pdf")).expect("raw pdf"),
            b"%PDF-1.4 raw"
        );
        let meta = fs::read_to_string(dir.join("Paper.pdf.meta")).expect("meta");
        assert!(meta.contains("title: Paper.pdf\n"));
        assert!(meta.contains("type: application/pdf\n"));
        assert!(meta.contains("tags: Reading\n"));
        assert!(!meta.contains("text:"));
        assert!(!dir.join("Paper.pdf.tid").exists());
    }

    #[test]
    fn native_pdf_files_load_back_as_binary_tiddlers() {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        store
            .save_tiddler("Notes on X", pdf_fields("Notes on X", b"%PDF-1.7 x"))
            .expect("save");
        let dir = temp.path().join("wiki").join("tiddlers");
        assert!(dir.join("Notes on X.pdf").exists());

        let reopened = store_in(&temp);
        let fields = reopened.get_tiddler("Notes on X").expect("loaded");
        assert_eq!(
            fields.get("type").map(String::as_str),
            Some("application/pdf")
        );
        assert_eq!(fields.get("tags").map(String::as_str), Some("Reading"));
        assert_eq!(
            STANDARD
                .decode(fields.get("text").expect("text"))
                .expect("base64"),
            b"%PDF-1.7 x"
        );
    }

    #[test]
    fn a_bare_pdf_in_the_tiddlers_folder_loads_under_its_file_name() {
        let temp = tempdir().expect("temp dir");
        let _ = store_in(&temp);
        let dir = temp.path().join("wiki").join("tiddlers");
        fs::write(dir.join("Copied In.pdf"), b"%PDF-1.4").expect("copy pdf in");

        let reopened = store_in(&temp);
        let fields = reopened.get_tiddler("Copied In.pdf").expect("loaded");
        assert_eq!(
            fields.get("type").map(String::as_str),
            Some("application/pdf")
        );
    }

    #[test]
    fn deleting_a_native_pdf_removes_its_meta_too() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        store
            .save_tiddler("Paper.pdf", pdf_fields("Paper.pdf", b"%PDF"))
            .expect("save");
        store.delete_tiddler("Paper.pdf").expect("delete");

        let dir = temp.path().join("wiki").join("tiddlers");
        assert!(!dir.join("Paper.pdf").exists());
        assert!(!dir.join("Paper.pdf.meta").exists());
    }

    #[test]
    fn imports_a_dropped_tid_file() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        let dropped = temp.path().join("Dropped Note.tid");
        fs::write(
            &dropped,
            "title: Dropped Note\ntags: alpha beta\n\nHello from a browser tab.",
        )
        .expect("write dropped .tid");

        let titles = store.import_file(&dropped).expect("import succeeds");

        assert_eq!(titles, vec!["Dropped Note".to_string()]);
        let fields = store.get_tiddler("Dropped Note").expect("tiddler saved");
        assert_eq!(
            fields.get("text").map(String::as_str),
            Some("Hello from a browser tab.")
        );
        assert_eq!(fields.get("tags").map(String::as_str), Some("alpha beta"));
    }

    #[test]
    fn tid_without_a_title_field_falls_back_to_the_file_stem() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        let dropped = temp.path().join("Untitled Export.tid");
        fs::write(&dropped, "type: text/vnd.tiddlywiki\n\nNo title header.")
            .expect("write dropped .tid");

        let titles = store.import_file(&dropped).expect("import succeeds");

        assert_eq!(titles, vec!["Untitled Export".to_string()]);
        assert!(store.get_tiddler("Untitled Export").is_ok());
    }

    #[test]
    fn imports_every_tiddler_from_a_json_array_export() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        let dropped = temp.path().join("export.json");
        fs::write(
            &dropped,
            r#"[{"title":"One","text":"first"},{"title":"Two","text":"second","tags":"x"}]"#,
        )
        .expect("write dropped .json");

        let mut titles = store.import_file(&dropped).expect("import succeeds");
        titles.sort();

        assert_eq!(titles, vec!["One".to_string(), "Two".to_string()]);
        assert_eq!(
            store
                .get_tiddler("One")
                .unwrap()
                .get("text")
                .map(String::as_str),
            Some("first")
        );
        assert_eq!(
            store
                .get_tiddler("Two")
                .unwrap()
                .get("tags")
                .map(String::as_str),
            Some("x")
        );
    }

    #[test]
    fn imports_a_single_json_tiddler_object() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        let dropped = temp.path().join("single.json");
        fs::write(&dropped, r#"{"title":"Solo","text":"only one"}"#).expect("write dropped .json");

        let titles = store.import_file(&dropped).expect("import succeeds");

        assert_eq!(titles, vec!["Solo".to_string()]);
    }

    #[test]
    fn json_tiddlers_missing_a_title_are_numbered_from_the_file_stem() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        let dropped = temp.path().join("Batch.json");
        fs::write(&dropped, r#"[{"text":"a"},{"text":"b"}]"#).expect("write dropped .json");

        let titles = store.import_file(&dropped).expect("import succeeds");

        assert_eq!(titles, vec!["Batch".to_string(), "Batch (2)".to_string()]);
    }

    #[test]
    fn imports_a_dropped_pdf_as_a_binary_tiddler() {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        let dropped = temp.path().join("Paper.pdf");
        let bytes = b"%PDF-1.4\n%\xe2\xe3\n".to_vec();
        fs::write(&dropped, &bytes).expect("write dropped .pdf");

        let titles = store.import_file(&dropped).expect("import succeeds");

        assert_eq!(titles, vec!["Paper.pdf".to_string()]);
        let fields = store.get_tiddler("Paper.pdf").expect("tiddler saved");
        assert_eq!(
            fields.get("type").map(String::as_str),
            Some("application/pdf")
        );
        assert_eq!(
            STANDARD
                .decode(fields.get("text").expect("text"))
                .expect("base64"),
            bytes
        );
    }

    #[test]
    fn the_search_snapshot_lists_an_image_without_its_base64() {
        let temp = tempdir().expect("create temp dir");
        let mut store = WikiStore::new(temp.path().to_path_buf()).expect("open store");
        let image = btree_map([("type", "image/png"), ("text", "iVBORw0KGgo=")]);
        store.save_tiddler("Scan", image).expect("save image");
        let listed = |notes: Vec<(String, TwFields)>| notes.into_iter().find(|(t, _)| t == "Scan");
        assert!(listed(store.note_snapshot()).is_none());
        let (_, fields) = listed(store.search_snapshot()).expect("listed for search");
        assert!(!fields.contains_key("text"));
    }

    #[test]
    fn importing_a_pdf_twice_keeps_both() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        let dropped = temp.path().join("Paper.pdf");
        fs::write(&dropped, b"%PDF-1.4").expect("write dropped .pdf");

        store.import_file(&dropped).expect("first import");
        let titles = store.import_file(&dropped).expect("second import");

        assert_eq!(titles, vec!["Paper (2).pdf".to_string()]);
    }

    #[test]
    fn unsupported_extensions_are_rejected() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        let dropped = temp.path().join("notes.txt");
        fs::write(&dropped, "plain text").expect("write dropped .txt");

        let error = store
            .import_file(&dropped)
            .expect_err("unsupported extension rejected");
        assert!(error.contains("Unsupported file type"));
    }

    #[test]
    fn importing_a_tiddler_with_an_existing_title_overwrites_it() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        store
            .save_tiddler("Existing", btree_map([("text", "old body")]))
            .expect("seed existing tiddler");
        let dropped = temp.path().join("Existing.tid");
        fs::write(&dropped, "title: Existing\n\nnew body from drop").expect("write dropped .tid");

        store.import_file(&dropped).expect("import succeeds");

        let fields = store
            .get_tiddler("Existing")
            .expect("tiddler still present");
        assert_eq!(
            fields.get("text").map(String::as_str),
            Some("new body from drop")
        );
    }
}
