//! Native-format storage for Excalidraw drawing tiddlers.
//!
//! A tiddler whose `type` is [`EXCALIDRAW_TYPE`] is stored as
//! `<title>.excalidraw` (the raw scene JSON, so other Excalidraw tools can
//! open it) plus a `<title>.excalidraw.meta` sidecar that holds the other
//! TiddlyWiki fields, as TiddlyWiki does for binary files.

use std::fs;
use std::path::{Path, PathBuf};

use crate::app_core::{line_breaks, markdown::write_atomic, parse_tid_content, AppResult};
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
    let text = read_scene_text(path)?;
    let meta = meta_path(path);
    let mut fields = if meta.exists() {
        let contents = fs::read_to_string(&meta).map_err(|error| error.to_string())?;
        parse_tid_content(&contents)
    } else {
        TwFields::new()
    };
    if !fields.contains_key("title") {
        let stem = path
            .file_stem()
            .and_then(|stem| stem.to_str())
            .unwrap_or_default();
        fields.insert("title".to_string(), stem.to_string());
    }
    fields.insert("type".to_string(), EXCALIDRAW_TYPE.to_string());
    fields.insert("text".to_string(), text);
    Ok(fields)
}

/// A file that is not UTF-8 (cut inside a character, say) must not fail the whole sync. Its bytes
/// are kept beside it first, because a later save of the tiddler replaces them.
fn read_scene_text(path: &Path) -> AppResult<String> {
    let bytes = fs::read(path).map_err(|error| error.to_string())?;
    String::from_utf8(bytes).or_else(|error| {
        keep_bytes(path, error.as_bytes())?;
        Ok(String::from_utf8_lossy(error.as_bytes()).into_owned())
    })
}

/// Writes `bytes` to `<path>.bak`, or `.bak2` and so on, unless one of them holds these already.
fn keep_bytes(path: &Path, bytes: &[u8]) -> AppResult<()> {
    for n in 1.. {
        let mut name = path.as_os_str().to_owned();
        name.push(if n == 1 {
            ".bak".to_string()
        } else {
            format!(".bak{n}")
        });
        match fs::read(&name) {
            Ok(kept) if kept == bytes => break,
            Ok(_) => {}
            Err(_) => return fs::write(&name, bytes).map_err(|error| error.to_string()),
        }
    }
    Ok(())
}

/// Writes the scene JSON to `path` and every other field to the sidecar.
pub(crate) fn write_file(path: &Path, fields: &TwFields) -> AppResult<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let fields = line_breaks::fold(fields, &[]);
    let mut lines = Vec::new();
    if let Some(title) = fields.get("title") {
        lines.push(format!("title: {title}"));
    }
    for (name, value) in fields.iter() {
        if !matches!(name.as_str(), "title" | "text" | "bag") {
            lines.push(format!("{name}: {value}"));
        }
    }
    write_atomic(&meta_path(path), &lines.join("\n"))?;
    write_atomic(
        path,
        fields.get("text").map(String::as_str).unwrap_or_default(),
    )
}

/// The text search and the link graph see for a tiddler. A drawing's `text` is scene JSON,
/// so it is indexed as its visible words (text elements, frame names) plus a `[[Title]]` for
/// each element linking to a tiddler (`#Title`); invalid scene JSON indexes as nothing.
pub(crate) fn indexable_text(fields: &TwFields) -> String {
    let text = fields.get("text").map(String::as_str).unwrap_or_default();
    if !is_excalidraw_type(fields) {
        return text.to_string();
    }
    let text = text.trim_start_matches('\u{feff}');
    let Ok(scene) = serde_json::from_str::<serde_json::Value>(text) else {
        return String::new();
    };
    let elements = scene
        .get("elements")
        .and_then(|value| value.as_array())
        .cloned()
        .unwrap_or_default();
    let mut parts = Vec::new();
    for element in elements
        .iter()
        .filter(|element| element.get("isDeleted") != Some(&serde_json::Value::Bool(true)))
    {
        let field = |name: &str| {
            element
                .get(name)
                .and_then(|value| value.as_str())
                .filter(|value| !value.is_empty())
        };
        if let Some(title) = field("link")
            .and_then(|link| link.strip_prefix('#'))
            .filter(|title| !title.is_empty())
        {
            // Excalidraw stores a double quote in a link as `&quot;`.
            let title = percent_decode(&title.replace("&quot;", "\""));
            parts.push(format!("[[{title}]]"));
        }
        if let Some(words) = field("originalText")
            .or_else(|| field("text"))
            .or_else(|| field("name"))
        {
            parts.push(words.to_string());
        }
    }
    parts.join("\n")
}

/// Element links are `#` + the title with `encodeURIComponent` escapes (spaces kept).
fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = (bytes[i] == b'%' && i + 3 <= bytes.len())
            .then(|| {
                std::str::from_utf8(&bytes[i + 1..i + 3])
                    .ok()
                    .and_then(|hex| u8::from_str_radix(hex, 16).ok())
            })
            .flatten();
        match hex {
            Some(value) => {
                out.push(value);
                i += 3;
            }
            None => {
                out.push(bytes[i]);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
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
        assert_eq!(
            fs::read_to_string(dir.join("My Diagram.excalidraw")).unwrap(),
            SCENE
        );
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
        assert_eq!(
            fields.get("type").map(String::as_str),
            Some(EXCALIDRAW_TYPE)
        );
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
        assert_eq!(
            fields.get("type").map(String::as_str),
            Some(EXCALIDRAW_TYPE)
        );
    }

    #[test]
    fn a_file_that_is_not_utf8_loads_and_its_bytes_are_kept_beside_it() {
        let temp = tempdir().unwrap();
        let root = temp.path().join("wiki");
        WikiStore::new(root.clone()).unwrap();
        let dir = root.join("tiddlers");
        // Cut inside the two bytes of "é".
        let cut = b"{\"elements\":[{\"text\":\"h\xc3";
        fs::write(dir.join("Cut.excalidraw"), cut).unwrap();

        let mut store = WikiStore::new(root.clone()).unwrap();
        let fields = store.get_tiddler("Cut").unwrap();
        assert_eq!(fields["text"], "{\"elements\":[{\"text\":\"h\u{fffd}");
        store.save_tiddler("Cut", drawing_fields()).unwrap();
        assert_eq!(fs::read(dir.join("Cut.excalidraw.bak")).unwrap(), cut);

        // Other damaged bytes get their own copy, and the first one stays.
        fs::write(dir.join("Cut.excalidraw"), b"\xff").unwrap();
        WikiStore::new(root).unwrap();
        assert_eq!(fs::read(dir.join("Cut.excalidraw.bak")).unwrap(), cut);
        assert_eq!(fs::read(dir.join("Cut.excalidraw.bak2")).unwrap(), b"\xff");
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
        assert_eq!(
            fs::read_to_string(dir.join("My Diagram.excalidraw")).unwrap(),
            SCENE
        );
        assert!(dir.join("My Diagram.excalidraw.meta").exists());
        assert!(!dir.join("My Diagram.md").exists());

        let reloaded = WikiStore::new(root).unwrap();
        let fields = reloaded.get_tiddler("My Diagram").unwrap();
        assert_eq!(fields.get("text").map(String::as_str), Some(SCENE));
        assert_eq!(fields.get("tags").map(String::as_str), Some("Diagrams"));
        assert_eq!(
            fields.get("type").map(String::as_str),
            Some(EXCALIDRAW_TYPE)
        );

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

    const INDEX_SCENE: &str = r##"{"type":"excalidraw","elements":[
        {"id":"r","type":"rectangle","strokeColor":"#1971c2","link":"#Sleep notes"},
        {"id":"u","type":"rectangle","link":"#A%20%25%20B"},
        {"id":"w","type":"rectangle","link":"https://example.com"},
        {"id":"q","type":"rectangle","link":"#Say &quot;hi&quot; %26quot;"},
        {"id":"a","type":"arrow","points":[[0,0],[90,0]]},
        {"id":"t","type":"text","text":"Hippocampus →\nCortex","originalText":"Hippocampus → Cortex"},
        {"id":"f","type":"frame","name":"Memory"},
        {"id":"d","type":"text","text":"deleted words","isDeleted":true}
      ],"files":{"f1":{"dataURL":"data:image/png;base64,iVBORw0KGgo"}}}"##;

    #[test]
    fn a_drawing_indexes_as_its_visible_text_and_tiddler_links() {
        let mut fields = TwFields::new();
        fields.insert("type".into(), EXCALIDRAW_TYPE.into());
        fields.insert("text".into(), INDEX_SCENE.into());
        assert_eq!(
            indexable_text(&fields),
            "[[Sleep notes]]\n[[A % B]]\n[[Say \"hi\" &quot;]]\nHippocampus → Cortex\nMemory"
        );
    }

    #[test]
    fn other_tiddlers_index_their_text_unchanged() {
        let mut fields = TwFields::new();
        fields.insert("text".into(), "plain [[Link]] #tag".into());
        assert_eq!(indexable_text(&fields), "plain [[Link]] #tag");
        let mut broken = TwFields::new();
        broken.insert("type".into(), EXCALIDRAW_TYPE.into());
        broken.insert("text".into(), "not json".into());
        assert_eq!(indexable_text(&broken), "");
        let mut bom = TwFields::new();
        bom.insert("type".into(), EXCALIDRAW_TYPE.into());
        bom.insert("text".into(), format!("\u{feff}{INDEX_SCENE}"));
        assert!(indexable_text(&bom).starts_with("[[Sleep notes]]"));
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
