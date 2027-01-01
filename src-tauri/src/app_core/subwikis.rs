//! Subwikis stored as `tiddly.subwikis` in the main wiki's `tiddlywiki.info`.

use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{
    exports::{
        drawing_scenes, export_wiki_root, ExportMode, ExportSubwikiResponse, ExportTheme,
        ExportWikiSpec,
    },
    make_record_id, read_wiki_info_value, slugify, tw_timestamp_now, write_wiki_info_value,
    AppCore, AppResult, PlatformMode, StdFs, WikiStore,
};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubwikiRecord {
    pub id: String,
    pub name: String,
    pub path: String,
    pub created_at: String,
    pub last_opened_at: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubwikiListResponse {
    pub main_root_path: String,
    pub active_subwiki_id: Option<String>,
    pub subwikis: Vec<SubwikiRecord>,
}

struct ExportTarget {
    id: String,
    name: String,
    root: PathBuf,
    slug: String,
}

fn read_subwikis_for_main_root(main_root: &Path) -> AppResult<Vec<SubwikiRecord>> {
    let info = read_wiki_info_value(&StdFs, main_root)?;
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
    let mut info = read_wiki_info_value(&StdFs, main_root)?;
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
    write_wiki_info_value(&StdFs, main_root, &info)
}

impl AppCore {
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

    pub(crate) fn subwiki_list_for_window(
        &self,
        webview_label: &str,
    ) -> AppResult<SubwikiListResponse> {
        let main_root = self.current_main_root_for_window(webview_label)?;
        let subwikis = read_subwikis_for_main_root(&main_root)?;
        Ok(SubwikiListResponse {
            main_root_path: main_root.display().to_string(),
            active_subwiki_id: self.current_subwiki_id_for_window(webview_label),
            subwikis,
        })
    }

    pub(crate) fn subwiki_add_for_window(
        &mut self,
        webview_label: &str,
        path: PathBuf,
        name: &str,
    ) -> AppResult<SubwikiRecord> {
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
        let mut subwikis = read_subwikis_for_main_root(&main_root)?;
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
        write_subwikis_for_main_root(&main_root, &subwikis)?;
        let _ = WikiStore::new(canonical_sub)?;
        Ok(created)
    }

    pub(crate) fn subwiki_rename_for_window(
        &mut self,
        webview_label: &str,
        id: &str,
        name: &str,
    ) -> AppResult<SubwikiRecord> {
        let main_root = self.current_main_root_for_window(webview_label)?;
        let mut subwikis = read_subwikis_for_main_root(&main_root)?;
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("Subwiki name cannot be empty".to_string());
        }
        let Some(index) = subwikis.iter().position(|entry| entry.id == id) else {
            return Err(format!("Subwiki not found: {id}"));
        };
        subwikis[index].name = trimmed.to_string();
        write_subwikis_for_main_root(&main_root, &subwikis)?;
        Ok(subwikis[index].clone())
    }

    pub(crate) fn subwiki_configure_for_window(
        &mut self,
        webview_label: &str,
        id: &str,
        name: &str,
        path: PathBuf,
    ) -> AppResult<SubwikiRecord> {
        let window = self.wiki_window_key(webview_label).to_string();
        let main_root = self.current_main_root_for_window(webview_label)?;
        let canonical_main = fs::canonicalize(&main_root).map_err(|error| error.to_string())?;
        let mut subwikis = read_subwikis_for_main_root(&main_root)?;
        let trimmed_name = name.trim();
        if trimmed_name.is_empty() {
            return Err("Subwiki name cannot be empty".to_string());
        }
        let Some(index) = subwikis.iter().position(|entry| entry.id == id) else {
            return Err(format!("Subwiki not found: {id}"));
        };

        let requested_path = if path.is_absolute() {
            path
        } else {
            canonical_main.join(path)
        };
        let target_parent = requested_path
            .parent()
            .ok_or_else(|| "Invalid subwiki target path".to_string())?;
        fs::create_dir_all(target_parent).map_err(|error| error.to_string())?;
        let canonical_parent =
            fs::canonicalize(target_parent).map_err(|error| error.to_string())?;
        if !canonical_parent.starts_with(&canonical_main) {
            return Err("Subwiki folder must be under the current main wiki root".to_string());
        }
        let target_name = requested_path
            .file_name()
            .ok_or_else(|| "Invalid subwiki target path".to_string())?;
        let target_abs = canonical_parent.join(target_name);
        if !target_abs.starts_with(&canonical_main) {
            return Err("Subwiki folder must be under the current main wiki root".to_string());
        }
        let target_rel = target_abs
            .strip_prefix(&canonical_main)
            .map_err(|error| error.to_string())?
            .display()
            .to_string();

        if subwikis
            .iter()
            .any(|entry| entry.id != id && entry.path == target_rel)
        {
            return Err("This folder is already configured as a subwiki".to_string());
        }

        let previous_rel = subwikis[index].path.clone();
        let path_changed = previous_rel != target_rel;
        if path_changed {
            let previous_abs = canonical_main.join(&previous_rel);
            if target_abs.exists() {
                return Err("Subwiki target folder already exists".to_string());
            }
            if previous_abs.exists() {
                let canonical_previous =
                    fs::canonicalize(&previous_abs).map_err(|error| error.to_string())?;
                if !canonical_previous.starts_with(&canonical_main) {
                    return Err("Subwiki path escapes main wiki root".to_string());
                }
                if let Some(parent) = target_abs.parent() {
                    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
                }
                fs::rename(&canonical_previous, &target_abs).map_err(|error| error.to_string())?;
            } else {
                fs::create_dir_all(&target_abs).map_err(|error| error.to_string())?;
            }
        }

        subwikis[index].name = trimmed_name.to_string();
        subwikis[index].path = target_rel;
        write_subwikis_for_main_root(&main_root, &subwikis)?;

        if path_changed {
            let store_id = format!("subwiki:{}:{}", canonical_main.display(), id);
            let is_active = self
                .window_active_subwiki
                .get(&window)
                .map(|active| active == id)
                .unwrap_or(false);
            if is_active {
                self.wiki_stores.remove(&store_id);
                self.subwiki_switch_for_window(webview_label, Some(id.to_string()))?;
            } else {
                self.wiki_stores.remove(&store_id);
            }
        }

        Ok(subwikis[index].clone())
    }

    pub(crate) fn subwiki_delete_for_window(
        &mut self,
        webview_label: &str,
        id: &str,
    ) -> AppResult<()> {
        let window = self.wiki_window_key(webview_label).to_string();
        let main_root = self.current_main_root_for_window(webview_label)?;
        let canonical_main = fs::canonicalize(&main_root).map_err(|error| error.to_string())?;
        let mut subwikis = read_subwikis_for_main_root(&main_root)?;
        let Some(index) = subwikis.iter().position(|entry| entry.id == id) else {
            return Err(format!("Subwiki not found: {id}"));
        };
        let deleted = subwikis.remove(index);
        write_subwikis_for_main_root(&main_root, &subwikis)?;

        let sub_root = canonical_main.join(&deleted.path);
        if sub_root.exists() {
            let canonical_sub = fs::canonicalize(&sub_root).map_err(|error| error.to_string())?;
            if !canonical_sub.starts_with(&canonical_main) {
                return Err("Subwiki path escapes main wiki root".to_string());
            }
            fs::remove_dir_all(&canonical_sub).map_err(|error| error.to_string())?;
        }

        let active_id = self.window_active_subwiki.get(&window).cloned();
        if active_id.as_deref() == Some(id) {
            self.subwiki_switch_for_window(webview_label, None)?;
        } else {
            let store_id = format!("subwiki:{}:{}", canonical_main.display(), id);
            self.wiki_stores.remove(&store_id);
        }
        Ok(())
    }

    pub(crate) fn subwiki_switch_for_window(
        &mut self,
        webview_label: &str,
        id: Option<String>,
    ) -> AppResult<()> {
        let window = self.wiki_window_key(webview_label).to_string();
        let main_root = self.current_main_root_for_window(webview_label)?;
        let canonical_main = fs::canonicalize(&main_root).map_err(|error| error.to_string())?;

        if let Some(subwiki_id) = id {
            let mut subwikis = read_subwikis_for_main_root(&main_root)?;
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
            if self.wiki_stores.contains_key(&store_id) {
                self.reload_wiki_and_record_external_edits(&store_id)?;
            } else {
                self.wiki_stores
                    .insert(store_id.clone(), WikiStore::new(canonical_sub)?);
            }
            subwikis[index].last_opened_at = tw_timestamp_now();
            write_subwikis_for_main_root(&main_root, &subwikis)?;
            self.window_wiki.insert(window.clone(), store_id);
            self.window_active_subwiki.insert(window, entry_id);
            self.track_open_wikis();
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

    pub(crate) fn subwiki_move_tiddler_for_window(
        &mut self,
        webview_label: &str,
        from_id: Option<String>,
        to_id: Option<String>,
        title: &str,
        new_title: Option<String>,
    ) -> AppResult<()> {
        let main_root = self.current_main_root_for_window(webview_label)?;
        let canonical_main = fs::canonicalize(&main_root).map_err(|error| error.to_string())?;
        let subwikis = read_subwikis_for_main_root(&main_root)?;
        let resolve_root = |id: Option<String>| -> AppResult<PathBuf> {
            if let Some(id) = id {
                let Some(entry) = subwikis.iter().find(|s| s.id == id) else {
                    return Err("Subwiki id not found".to_string());
                };
                let root = fs::canonicalize(canonical_main.join(&entry.path))
                    .map_err(|error| error.to_string())?;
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
        // An open store of the source takes the move in here: a later rescan would take it
        // for an outside delete, and keep copies. Outside edits until now get theirs first.
        let open: Vec<String> = self
            .wiki_stores
            .iter()
            .filter(|(_, store)| store.wiki_root() == source_root)
            .map(|(id, _)| id.clone())
            .collect();
        for id in &open {
            self.reload_wiki_and_record_external_edits(id)?;
        }
        let mut source_store = WikiStore::new(source_root)?;
        source_store.reload_from_disk()?;
        let mut target_store = WikiStore::new(target_root)?;
        target_store.reload_from_disk()?;
        let fields = source_store.get_tiddler(title)?;
        let target_title = new_title
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(title);
        if target_store.get_tiddler(target_title).is_ok() {
            return Err(format!("Target tiddler already exists: {target_title}"));
        }
        let mut moved = fields;
        moved.remove("title");
        target_store.save_tiddler(target_title, moved)?;
        source_store.delete_tiddler(title)?;
        for id in open {
            let store = self.wiki_store_by_id_mut(&id)?;
            let edits = store.reload_with_external_edits()?;
            let wiki_root = store.wiki_root().display().to_string();
            self.record_edits(&wiki_root, edits)?;
        }
        Ok(())
    }

    /// Scene texts of every drawing in the wikis `subwiki_export_for_window` would export.
    pub(crate) fn export_drawing_scenes_for_window(
        &self,
        webview_label: &str,
        subwiki_ids: Vec<String>,
    ) -> AppResult<Vec<String>> {
        let mut scenes = Vec::new();
        for target in self.export_targets_for_window(webview_label, subwiki_ids)? {
            for scene in drawing_scenes(&target.root)? {
                if !scenes.contains(&scene) {
                    scenes.push(scene);
                }
            }
        }
        Ok(scenes)
    }

    pub(crate) fn subwiki_export_for_window(
        &mut self,
        webview_label: &str,
        output_dir: PathBuf,
        subwiki_ids: Vec<String>,
        mode: ExportMode,
        theme: ExportTheme,
        drawing_svgs: &HashMap<String, String>,
    ) -> AppResult<ExportSubwikiResponse> {
        fs::create_dir_all(&output_dir).map_err(|error| error.to_string())?;
        let mut exported = Vec::new();
        for target in self.export_targets_for_window(webview_label, subwiki_ids)? {
            let export_path = export_wiki_root(
                &target.root,
                &output_dir,
                &target.slug,
                mode,
                theme,
                drawing_svgs,
            )?;
            exported.push(ExportWikiSpec {
                id: target.id,
                name: target.name,
                path: export_path.display().to_string(),
            });
        }
        Ok(ExportSubwikiResponse {
            exported,
            output_dir: output_dir.display().to_string(),
        })
    }

    /// The active main wiki or subwiki, plus the selected subwikis.
    fn export_targets_for_window(
        &self,
        webview_label: &str,
        subwiki_ids: Vec<String>,
    ) -> AppResult<Vec<ExportTarget>> {
        let main_root = self.current_main_root_for_window(webview_label)?;
        let canonical_main = fs::canonicalize(&main_root).map_err(|error| error.to_string())?;
        let subwikis = read_subwikis_for_main_root(&main_root)?;
        let mut targets = Vec::new();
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
            targets.push(ExportTarget {
                id: "main".to_string(),
                name: main_name.clone(),
                root: canonical_main.clone(),
                slug: main_slug,
            });
        }
        for subwiki in subwikis {
            let is_active = active_subwiki_id.as_deref() == Some(subwiki.id.as_str());
            if !is_active && !selected.contains(&subwiki.id) {
                continue;
            }
            let sub_root = fs::canonicalize(canonical_main.join(&subwiki.path))
                .map_err(|error| error.to_string())?;
            if !sub_root.starts_with(&canonical_main) {
                continue;
            }
            targets.push(ExportTarget {
                slug: slugify(&subwiki.name),
                id: subwiki.id,
                name: subwiki.name,
                root: sub_root,
            });
        }
        Ok(targets)
    }
}
