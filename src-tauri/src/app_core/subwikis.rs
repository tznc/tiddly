//! Subwikis stored as `tiddly.subwikis` in the main wiki's `tiddlywiki.info`.

use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Component, Path, PathBuf},
};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{
    detect_format,
    exports::{
        drawing_scenes, export_wiki_root, ExportMode, ExportSubwikiResponse, ExportTheme,
        ExportWikiSpec,
    },
    make_record_id, read_wiki_info_value, slugify, tw_timestamp_now, write_wiki_info_value,
    AppCore, AppResult, Fs, PlatformMode, StdFs, WikiFormat, WikiStore, TIDDLERS_DIR,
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

/// Whether both paths name one folder, also through a link or on a case-insensitive disk.
fn same_folder(a: &Path, b: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let id = |path: &Path| fs::metadata(path).map(|meta| (meta.dev(), meta.ino()));
        matches!((id(a), id(b)), (Ok(a), Ok(b)) if a == b)
    }
    #[cfg(not(unix))]
    {
        matches!((fs::canonicalize(a), fs::canonicalize(b)), (Ok(a), Ok(b)) if a == b)
    }
}

/// Whether `path` is `dir` or lies inside it. Names that differ only in case count as equal.
fn within(path: &Path, dir: &Path) -> bool {
    let lower = |path: &Path| PathBuf::from(path.to_string_lossy().to_lowercase());
    lower(path).starts_with(lower(dir)) || path.ancestors().any(|a| same_folder(a, dir))
}

/// Why the path `rel` alone rules it out as a subwiki folder, whatever the folder holds.
fn path_problem(main: &Path, rel: &str) -> Option<String> {
    let parts: Vec<Component> = Path::new(rel).components().collect();
    if parts.is_empty() {
        return Some("The main wiki folder itself cannot be a subwiki".to_string());
    }
    if !parts
        .iter()
        .all(|part| matches!(part, Component::Normal(_)))
    {
        return Some("Subwiki folder must be under the current main wiki root".to_string());
    }
    let mut dir = main.to_path_buf();
    for part in &parts {
        dir.push(part);
        if fs::symlink_metadata(&dir).is_ok_and(|meta| meta.is_symlink()) {
            return Some("A subwiki folder cannot be a symbolic link or be inside one".to_string());
        }
    }
    let mut reserved = vec![
        TIDDLERS_DIR,
        "conflicts",
        "plugins",
        "themes",
        "languages",
        "files",
        "exports",
        ".tiddly/tiddlers",
    ];
    if detect_format(main) == WikiFormat::LogseqGraph {
        reserved.extend([
            "logseq",
            "pages",
            "journals",
            "assets",
            "whiteboards",
            "draws",
        ]);
    }
    if parts.iter().any(|part| hidden(part.as_os_str()))
        || reserved.iter().any(|name| {
            let reserved = main.join(name);
            // A link can put the notes deeper than their name says.
            let reserved = fs::canonicalize(&reserved).unwrap_or(reserved);
            within(&dir, &reserved) || within(&reserved, &dir)
        })
    {
        return Some(format!(
            "The folder \"{rel}\" holds the main wiki's own files. Choose another folder."
        ));
    }
    None
}

fn hidden(name: &std::ffi::OsStr) -> bool {
    name.to_string_lossy().starts_with('.')
}

/// Why what the folder `rel` holds rules it out as a subwiki folder.
fn content_problem(main: &Path, rel: &str) -> Option<String> {
    let dir = main.join(rel);
    // Every folder of a vault is a folder of notes. Only what a subwiki makes may be in it.
    if detect_format(main) == WikiFormat::ObsidianVault && dir.exists() {
        let info = dir.join("tiddlywiki.info");
        let is_wiki = info.is_file();
        let keep = |path: &Path| {
            // The system makes these files in any folder it shows.
            let system = ["Thumbs.db", "desktop.ini"]
                .iter()
                .any(|name| path.file_name() == Some(name.as_ref()));
            let own = is_wiki
                && (path == info
                    || path == dir.join(TIDDLERS_DIR)
                    || path == dir.join("conflicts")
                    || path == dir.join("exports")
                    || system);
            !own && !path.file_name().is_some_and(hidden)
        };
        let (files, walked) = StdFs.walk_files(&dir, &keep);
        if walked.is_err() || !files.is_empty() {
            return Some(format!(
                "The folder \"{rel}\" holds notes or files of the main wiki. Choose an empty folder."
            ));
        }
    }
    None
}

/// Why `rel` must not be the folder of the subwiki `id`. A subwiki with such a folder
/// is only taken off the list: its files stay.
fn folder_problem(main: &Path, rel: &str, id: &str, subwikis: &[SubwikiRecord]) -> Option<String> {
    if let Some(problem) = path_problem(main, rel).or_else(|| content_problem(main, rel)) {
        return Some(problem);
    }
    let dir = main.join(rel);
    let other = subwikis.iter().find(|entry| {
        let other = main.join(&entry.path);
        entry.id != id
            // An entry with a bad path is ignored: it must not block the good ones.
            && path_problem(main, &entry.path).is_none()
            && (within(&dir, &other) || within(&other, &dir))
    })?;
    Some(format!(
        "The folder \"{rel}\" overlaps the folder of the subwiki \"{}\"",
        other.name
    ))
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
        if let Some(problem) = folder_problem(&canonical_main, &rel_string, "", &subwikis) {
            return Err(problem);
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
            if let Some(problem) = folder_problem(&canonical_main, &target_rel, id, &subwikis) {
                return Err(problem);
            }
            if let Some(problem) = folder_problem(&canonical_main, &previous_rel, id, &subwikis) {
                return Err(format!(
                    "Cannot move this subwiki: delete it to take it off the list, and its files stay. {problem}"
                ));
            }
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
        // Checked again: a wiki can hold an entry that `add` now refuses.
        let problem = folder_problem(&canonical_main, &subwikis[index].path, id, &subwikis);
        let deleted = subwikis.remove(index);
        write_subwikis_for_main_root(&main_root, &subwikis)?;

        let sub_root = canonical_main.join(&deleted.path);
        if let Some(problem) = problem {
            eprintln!("[tiddly] subwiki removed from the list, files kept: {problem}");
        } else if sub_root.exists() {
            fs::remove_dir_all(&sub_root).map_err(|error| error.to_string())?;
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_core::DEFAULT_DESKTOP_WINDOW_LABEL as LABEL;

    fn open(files: &[&str]) -> (tempfile::TempDir, AppCore, PathBuf) {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("main");
        for file in files {
            let file = root.join(file);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, "text").unwrap();
        }
        let data = temp.path().join("data");
        let mut core = AppCore::new(data, PlatformMode::Desktop).unwrap();
        core.open_desktop_path(root.clone()).unwrap();
        (temp, core, root)
    }

    fn add(core: &mut AppCore, root: &Path, rel: &str) -> AppResult<SubwikiRecord> {
        core.subwiki_add_for_window(LABEL, root.join(rel), "Sub")
    }

    fn entry(id: &str, path: &str) -> SubwikiRecord {
        SubwikiRecord {
            id: id.to_string(),
            name: id.to_string(),
            path: path.to_string(),
            created_at: String::new(),
            last_opened_at: String::new(),
        }
    }

    const VAULT: &[&str] = &[".obsidian/app.json", "Projects/Plan.md", "Art/a.png"];
    const GRAPH: &[&str] = &["logseq/config.edn", "pages/Plan.md"];

    #[test]
    fn add_refuses_the_main_wikis_folders() {
        let native: &[&str] = &[
            "",
            "tiddlers",
            "Tiddlers",
            "tiddlers/a",
            ".tiddly",
            "x/.git",
            "conflicts",
            "plugins/a",
            "exports",
        ];
        let cases = [
            (&[][..], native),
            (VAULT, &["Projects", "Art", "exports"][..]),
            (
                GRAPH,
                &[
                    "pages",
                    "journals/a",
                    "assets",
                    "logseq",
                    "whiteboards",
                    "draws",
                    "exports",
                ][..],
            ),
        ];
        for (files, refused) in cases {
            let (_temp, mut core, root) = open(files);
            for rel in refused {
                assert!(add(&mut core, &root, rel).is_err(), "accepted {rel:?}");
            }
            add(&mut core, &root, "Fresh").unwrap();
        }
    }

    #[test]
    fn add_refuses_overlapping_subwikis() {
        let (_temp, mut core, root) = open(&[]);
        add(&mut core, &root, "a/b").unwrap();
        for rel in ["a", "a/b/c", "a/B"] {
            let error = add(&mut core, &root, rel).unwrap_err();
            assert!(error.contains("overlaps"), "{rel}: {error}");
        }
        add(&mut core, &root, "a/d").unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn add_refuses_a_folder_the_notes_link_into() {
        let (_temp, mut core, root) = open(&[]);
        fs::rename(root.join("tiddlers"), root.join("store")).unwrap();
        std::os::unix::fs::symlink(root.join("store"), root.join("tiddlers")).unwrap();
        assert!(add(&mut core, &root, "store").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_that_holds_the_linked_notes_is_kept() {
        for (files, notes) in [(&[][..], "tiddlers"), (GRAPH, ".tiddly/tiddlers")] {
            let (_temp, mut core, root) = open(files);
            fs::create_dir(root.join("store")).unwrap();
            fs::rename(root.join(notes), root.join("store/tiddlers")).unwrap();
            std::os::unix::fs::symlink(root.join("store/tiddlers"), root.join(notes)).unwrap();
            assert!(add(&mut core, &root, "store").is_err(), "{notes}");
            write_subwikis_for_main_root(&root, &[entry("bad", "store")]).unwrap();
            core.subwiki_delete_for_window(LABEL, "bad").unwrap();
            assert!(root.join(notes).exists(), "deleted {notes}");
        }
    }

    #[test]
    fn configure_refuses_bad_targets_and_moving_bad_entries() {
        let (_temp, mut core, root) = open(&[]);
        let good = add(&mut core, &root, "good").unwrap();
        for rel in ["tiddlers/a", "plugins"] {
            let moved = core.subwiki_configure_for_window(LABEL, &good.id, "Sub", rel.into());
            assert!(moved.is_err(), "accepted {rel}");
        }
        write_subwikis_for_main_root(&root, &[entry("bad", "tiddlers")]).unwrap();
        let moved = core.subwiki_configure_for_window(LABEL, "bad", "Sub", "away".into());
        assert!(moved.is_err());
        assert!(root.join("tiddlers/GettingStarted.tid").exists());
    }

    #[test]
    fn delete_of_a_bad_entry_keeps_the_files() {
        let cases: [(&[&str], &str, &str); 7] = [
            (&[], "", "tiddlers/GettingStarted.tid"),
            (&[], "tiddlers", "tiddlers/GettingStarted.tid"),
            (&[], "a/../tiddlers", "tiddlers/GettingStarted.tid"),
            (&[], "..", "tiddlywiki.info"),
            (VAULT, "", "Projects/Plan.md"),
            (VAULT, "Projects", "Projects/Plan.md"),
            (GRAPH, "pages", "pages/Plan.md"),
        ];
        for (files, path, kept) in cases {
            let (_temp, mut core, root) = open(files);
            fs::create_dir_all(root.join("a")).unwrap();
            write_subwikis_for_main_root(&root, &[entry("bad", path)]).unwrap();
            core.subwiki_delete_for_window(LABEL, "bad").unwrap();
            assert!(root.join(kept).exists(), "{path:?} deleted {kept}");
            assert!(read_subwikis_for_main_root(&root).unwrap().is_empty());
        }
    }

    #[test]
    fn delete_keeps_overlapping_files_but_a_bad_entry_blocks_nothing() {
        let (_temp, mut core, root) = open(&["a/b/Keep.txt", "c/Gone.txt"]);
        let entries = [
            entry("a", "a"),
            entry("b", "a/b"),
            entry("c", "c"),
            entry("root", ""),
        ];
        write_subwikis_for_main_root(&root, &entries).unwrap();
        core.subwiki_delete_for_window(LABEL, "a").unwrap();
        assert!(root.join("a/b/Keep.txt").exists());
        core.subwiki_delete_for_window(LABEL, "c").unwrap();
        assert!(!root.join("c").exists());
    }

    #[test]
    fn configure_renames_a_vault_subwiki_that_holds_files() {
        let (_temp, mut core, root) = open(VAULT);
        let sub = add(&mut core, &root, "Fresh").unwrap();
        fs::write(root.join("Fresh/a.png"), "text").unwrap();
        let path = root.join("Fresh");
        core.subwiki_configure_for_window(LABEL, &sub.id, "New", path)
            .unwrap();
    }

    #[test]
    fn a_vault_subwiki_with_exports_and_system_files_moves_and_deletes() {
        let (_temp, mut core, root) = open(VAULT);
        let sub = add(&mut core, &root, "Fresh").unwrap();
        fs::create_dir(root.join("Fresh/exports")).unwrap();
        for file in ["exports/Note.pdf", "Thumbs.db", "desktop.ini", ".DS_Store"] {
            fs::write(root.join("Fresh").join(file), "text").unwrap();
        }
        core.subwiki_configure_for_window(LABEL, &sub.id, "Sub", "Moved".into())
            .unwrap();
        core.subwiki_delete_for_window(LABEL, &sub.id).unwrap();
        assert!(!root.join("Moved").exists());
    }

    #[test]
    fn add_refuses_a_folder_in_a_vault_subwiki_that_holds_files() {
        let (_temp, mut core, root) = open(VAULT);
        add(&mut core, &root, "Fresh").unwrap();
        fs::write(root.join("Fresh/a.png"), "text").unwrap();
        let error = add(&mut core, &root, "Fresh/inner").unwrap_err();
        assert!(error.contains("overlaps"), "{error}");
    }

    #[test]
    fn delete_of_a_vault_subwiki_removes_its_own_folder() {
        let (_temp, mut core, root) = open(VAULT);
        let sub = add(&mut core, &root, "Fresh").unwrap();
        core.subwiki_delete_for_window(LABEL, &sub.id).unwrap();
        assert!(!root.join("Fresh").exists());
    }
}
