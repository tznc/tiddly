use std::{
    collections::{BTreeMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};

use chrono::Utc;
use serde::Serialize;
use tauri::{Manager, State};
use walkdir::WalkDir;

const WIKI_DATA_DIR: &str = "wiki";
const TIDDLERS_DIR: &str = "tiddlers";
const DEFAULT_BAG: &str = "default";
const DEFAULT_RECIPE: &str = "default";

type TwFields = BTreeMap<String, String>;

struct WikiState {
    store: Mutex<WikiStore>,
}

#[derive(Clone)]
struct StoredTiddler {
    fields: TwFields,
    path: PathBuf,
}

struct WikiStore {
    tiddlers_dir: PathBuf,
    tiddlers: BTreeMap<String, StoredTiddler>,
}

#[derive(Serialize)]
struct TwSpace {
    recipe: String,
}

#[derive(Serialize)]
struct TwStatus {
    username: String,
    anonymous: bool,
    read_only: bool,
    space: TwSpace,
}

#[derive(Serialize)]
struct TwPutTiddlerResult {
    bag: String,
    revision: String,
}

impl WikiStore {
    fn new(root_dir: PathBuf) -> Result<Self, String> {
        let tiddlers_dir = root_dir.join(TIDDLERS_DIR);
        fs::create_dir_all(&tiddlers_dir).map_err(|error| error.to_string())?;
        ensure_wiki_info(&root_dir)?;

        let mut store = Self {
            tiddlers_dir,
            tiddlers: BTreeMap::new(),
        };
        store.reload()?;
        if store.tiddlers.is_empty() {
            store.seed_defaults()?;
        }
        Ok(store)
    }

    fn reload(&mut self) -> Result<(), String> {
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

    fn seed_defaults(&mut self) -> Result<(), String> {
        self.save_tiddler(
            "GettingStarted",
            btree_map([
                ("title", "GettingStarted"),
                (
                    "text",
                    "Welcome to your local TiddlyWiki.\n\nChanges are persisted in the app data directory managed by Tauri.",
                ),
                ("tags", ""),
                ("type", "text/vnd.tiddlywiki"),
            ]),
        )?;
        self.save_tiddler(
            "$:/DefaultTiddlers",
            btree_map([("title", "$:/DefaultTiddlers"), ("text", "[[GettingStarted]]")]),
        )?;
        self.save_tiddler(
            "$:/StoryList",
            btree_map([("title", "$:/StoryList"), ("list", "[[GettingStarted]]")]),
        )?;
        self.save_tiddler(
            "$:/HistoryList",
            btree_map([("title", "$:/HistoryList"), ("text", "")]),
        )?;
        self.save_tiddler(
            "$:/SiteTitle",
            btree_map([("title", "$:/SiteTitle"), ("text", "Local TiddlyWiki")]),
        )?;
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

    fn get_tiddler(&self, title: &str) -> Result<TwFields, String> {
        let Some(stored) = self.tiddlers.get(title) else {
            return Err(format!("Tiddler not found: {title}"));
        };
        let mut fields = stored.fields.clone();
        fields.insert("bag".to_string(), DEFAULT_BAG.to_string());
        Ok(fields)
    }

    fn save_tiddler(
        &mut self,
        title: &str,
        mut incoming_fields: TwFields,
    ) -> Result<TwPutTiddlerResult, String> {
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
        write_tid_file(&path, &incoming_fields)?;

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
        })
    }

    fn delete_tiddler(&mut self, title: &str) -> Result<(), String> {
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
fn tw_get_status() -> TwStatus {
    TwStatus {
        username: "local".to_string(),
        anonymous: false,
        read_only: false,
        space: TwSpace {
            recipe: DEFAULT_RECIPE.to_string(),
        },
    }
}

#[tauri::command]
fn tw_get_skinny_tiddlers(state: State<'_, WikiState>) -> Result<Vec<TwFields>, String> {
    let store = state.store.lock().map_err(|error| error.to_string())?;
    Ok(store.get_skinny_tiddlers())
}

#[tauri::command]
fn tw_get_tiddler(title: String, state: State<'_, WikiState>) -> Result<TwFields, String> {
    let store = state.store.lock().map_err(|error| error.to_string())?;
    store.get_tiddler(&title)
}

#[tauri::command]
fn tw_put_tiddler(
    title: String,
    fields: TwFields,
    state: State<'_, WikiState>,
) -> Result<TwPutTiddlerResult, String> {
    let mut store = state.store.lock().map_err(|error| error.to_string())?;
    store.save_tiddler(&title, fields)
}

#[tauri::command]
fn tw_delete_tiddler(title: String, state: State<'_, WikiState>) -> Result<(), String> {
    let mut store = state.store.lock().map_err(|error| error.to_string())?;
    store.delete_tiddler(&title)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_root = resolve_wiki_data_root(app)?;
            app.manage(WikiState {
                store: Mutex::new(WikiStore::new(data_root).map_err(std::io::Error::other)?),
            });
            Ok(())
        })
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            tw_get_status,
            tw_get_skinny_tiddlers,
            tw_get_tiddler,
            tw_put_tiddler,
            tw_delete_tiddler
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

fn resolve_wiki_data_root<R: tauri::Runtime, M: Manager<R>>(manager: &M) -> tauri::Result<PathBuf> {
    manager.path().app_data_dir().map(|dir| dir.join(WIKI_DATA_DIR))
}

fn ensure_wiki_info(root_dir: &Path) -> Result<(), String> {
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

fn read_tid_file(path: &Path) -> Result<TwFields, String> {
    let contents = fs::read_to_string(path).map_err(|error| error.to_string())?;
    let (header_text, body) = match contents.split_once("\n\n") {
        Some((headers, text)) => (headers, text),
        None => (contents.as_str(), ""),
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

fn write_tid_file(path: &Path, fields: &TwFields) -> Result<(), String> {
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

fn remove_empty_dirs_up_to(start: Option<&Path>, stop_at: &Path) -> Result<(), String> {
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

fn tw_timestamp_now() -> String {
    Utc::now().format("%Y%m%d%H%M%S%3f").to_string()
}

fn btree_map<const N: usize>(pairs: [(&str, &str); N]) -> TwFields {
    pairs
        .into_iter()
        .map(|(name, value)| (name.to_string(), value.to_string()))
        .collect()
}
