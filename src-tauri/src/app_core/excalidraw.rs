//! Native-format storage for Excalidraw drawing tiddlers.
//!
//! A tiddler whose `type` is [`EXCALIDRAW_TYPE`] is stored as
//! `<title>.excalidraw` (the raw scene JSON, so other Excalidraw tools can
//! open it) plus a `<title>.excalidraw.meta` sidecar that holds the other
//! TiddlyWiki fields, as TiddlyWiki does for binary files.

use std::fs;
use std::path::{Path, PathBuf};

use crate::app_core::{parse_tid_content, AppResult};
use crate::TwFields;

pub(crate) const EXCALIDRAW_TYPE: &str = "application/vnd.excalidraw+json";
pub(crate) const EXTENSION: &str = "excalidraw";

pub(crate) fn is_excalidraw_path(path: &Path) -> bool {
    path.extension().and_then(|ext| ext.to_str()) == Some(EXTENSION)
}

pub(crate) fn is_excalidraw_type(fields: &TwFields) -> bool {
    fields.get("type").map(String::as_str) == Some(EXCALIDRAW_TYPE)
}

pub(crate) fn meta_path(path: &Path) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(".meta");
    PathBuf::from(name)
}

/// Reads a `.excalidraw` file and its optional `.meta` sidecar. Without a
/// sidecar (a file dropped in by another tool), the title is the file stem.
pub(crate) fn read_file(path: &Path) -> AppResult<TwFields> {
    let text = fs::read_to_string(path).map_err(|error| error.to_string())?;
    let meta = meta_path(path);
    let mut fields = if meta.exists() {
        let contents = fs::read_to_string(&meta).map_err(|error| error.to_string())?;
        parse_tid_content(&contents)
    } else {
        TwFields::new()
    };
    if !fields.contains_key("title") {
        let stem = path.file_stem().and_then(|stem| stem.to_str()).unwrap_or_default();
        fields.insert("title".to_string(), stem.to_string());
    }
    fields.insert("type".to_string(), EXCALIDRAW_TYPE.to_string());
    fields.insert("text".to_string(), text);
    Ok(fields)
}

/// Writes the scene JSON to `path` and every other field to the sidecar.
pub(crate) fn write_file(path: &Path, fields: &TwFields) -> AppResult<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let mut lines = Vec::new();
    if let Some(title) = fields.get("title") {
        lines.push(format!("title: {title}"));
    }
    for (name, value) in fields {
        if !matches!(name.as_str(), "title" | "text" | "bag") {
            lines.push(format!("{name}: {value}"));
        }
    }
    fs::write(meta_path(path), lines.join("\n")).map_err(|error| error.to_string())?;
    fs::write(path, fields.get("text").map(String::as_str).unwrap_or_default())
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_core::WikiStore;
    use tempfile::tempdir;

    const SCENE: &str = r#"{"type":"excalidraw","version":2,"elements":[]}"#;

    fn drawing_fields() -> TwFields {
        let mut fields = TwFields::new();
        fields.insert("type".to_string(), EXCALIDRAW_TYPE.to_string());
        fields.insert("tags".to_string(), "Diagrams".to_string());
        fields.insert("text".to_string(), SCENE.to_string());
        fields
    }

    #[test]
    fn saves_a_drawing_as_raw_scene_json_with_a_meta_sidecar() {
        let temp = tempdir().unwrap();
        let mut store = WikiStore::new(temp.path().join("wiki")).unwrap();

        store.save_tiddler("My Diagram", drawing_fields()).unwrap();

        let dir = temp.path().join("wiki/tiddlers");
        assert_eq!(fs::read_to_string(dir.join("My Diagram.excalidraw")).unwrap(), SCENE);
        let meta = fs::read_to_string(dir.join("My Diagram.excalidraw.meta")).unwrap();
        assert!(meta.starts_with("title: My Diagram\n"));
        assert!(meta.contains("tags: Diagrams"));
        assert!(!meta.contains("excalidraw\",\"version"));
        assert!(!dir.join("My Diagram.tid").exists());
    }

    #[test]
    fn reloads_a_saved_drawing_with_all_fields() {
        let temp = tempdir().unwrap();
        let root = temp.path().join("wiki");
        let mut store = WikiStore::new(root.clone()).unwrap();
        store.save_tiddler("My Diagram", drawing_fields()).unwrap();

        let reloaded = WikiStore::new(root).unwrap();
        let fields = reloaded.get_tiddler("My Diagram").unwrap();
        assert_eq!(fields.get("text").map(String::as_str), Some(SCENE));
        assert_eq!(fields.get("tags").map(String::as_str), Some("Diagrams"));
        assert_eq!(fields.get("type").map(String::as_str), Some(EXCALIDRAW_TYPE));
    }

    #[test]
    fn a_bare_excalidraw_file_without_meta_loads_under_its_file_stem() {
        let temp = tempdir().unwrap();
        let root = temp.path().join("wiki");
        WikiStore::new(root.clone()).unwrap();
        fs::write(root.join("tiddlers/From Elsewhere.excalidraw"), SCENE).unwrap();

        let store = WikiStore::new(root).unwrap();
        let fields = store.get_tiddler("From Elsewhere").unwrap();
        assert_eq!(fields.get("text").map(String::as_str), Some(SCENE));
        assert_eq!(fields.get("type").map(String::as_str), Some(EXCALIDRAW_TYPE));
    }

    #[test]
    fn deleting_a_drawing_removes_the_file_and_its_sidecar() {
        let temp = tempdir().unwrap();
        let mut store = WikiStore::new(temp.path().join("wiki")).unwrap();
        store.save_tiddler("My Diagram", drawing_fields()).unwrap();

        store.delete_tiddler("My Diagram").unwrap();

        let dir = temp.path().join("wiki/tiddlers");
        assert!(!dir.join("My Diagram.excalidraw").exists());
        assert!(!dir.join("My Diagram.excalidraw.meta").exists());
    }

    /// Obsidian vaults and Logseq graphs store drawings the same way, next to their notes.
    fn round_trips_in(marker: &str, drawing_dir: &str) {
        let temp = tempdir().unwrap();
        let root = temp.path().join("wiki");
        fs::create_dir_all(root.join(marker)).unwrap();
        let mut store = WikiStore::new(root.clone()).unwrap();

        store.save_tiddler("My Diagram", drawing_fields()).unwrap();

        let dir = root.join(drawing_dir);
        assert_eq!(fs::read_to_string(dir.join("My Diagram.excalidraw")).unwrap(), SCENE);
        assert!(dir.join("My Diagram.excalidraw.meta").exists());
        assert!(!dir.join("My Diagram.md").exists());

        let reloaded = WikiStore::new(root).unwrap();
        let fields = reloaded.get_tiddler("My Diagram").unwrap();
        assert_eq!(fields.get("text").map(String::as_str), Some(SCENE));
        assert_eq!(fields.get("tags").map(String::as_str), Some("Diagrams"));
        assert_eq!(fields.get("type").map(String::as_str), Some(EXCALIDRAW_TYPE));

        let mut reloaded = reloaded;
        reloaded.delete_tiddler("My Diagram").unwrap();
        assert!(!dir.join("My Diagram.excalidraw").exists());
        assert!(!dir.join("My Diagram.excalidraw.meta").exists());
    }

    #[test]
    fn obsidian_vaults_store_drawings_as_excalidraw_files_at_the_vault_root() {
        round_trips_in(".obsidian", "");
    }

    #[test]
    fn logseq_graphs_store_drawings_as_excalidraw_files_in_pages() {
        round_trips_in("logseq", "pages");
    }

    #[test]
    fn non_drawing_tiddlers_still_save_as_tid() {
        let temp = tempdir().unwrap();
        let mut store = WikiStore::new(temp.path().join("wiki")).unwrap();
        let mut fields = TwFields::new();
        fields.insert("text".to_string(), "hello".to_string());

        store.save_tiddler("Plain", fields).unwrap();

        assert!(temp.path().join("wiki/tiddlers/Plain.tid").exists());
    }
}
