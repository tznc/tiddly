//! Native-format storage for Markdown tiddlers.
//!
//! When the wiki's [`SETTING_TITLE`] tiddler is `yes`, a non-system
//! `text/x-markdown` tiddler is stored as `<title>.md` (the raw Markdown)
//! plus a `<title>.md.meta` sidecar holding the other fields, which is the
//! layout stock TiddlyWiki's file system adaptor reads and writes. Every
//! other tiddler stays a `.tid` file.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::app_core::{parse_tid_content, AppResult, WikiFormat, WikiStore};
use crate::TwFields;

pub(crate) const SETTING_TITLE: &str = "$:/config/tiddly/MarkdownStorage";
pub(crate) const MARKDOWN_TYPE: &str = "text/x-markdown";
pub(crate) const EXTENSION: &str = "md";

pub(crate) fn is_markdown_path(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case(EXTENSION))
}

/// True when the setting tiddler's text is `yes`. Off when it is missing.
pub(crate) fn is_enabled(setting: Option<&TwFields>) -> bool {
    setting
        .and_then(|fields| fields.get("text"))
        .is_some_and(|text| text.trim() == "yes")
}

/// Whether a tiddler belongs in a `.md` file. System and plugin tiddlers and
/// every type other than Markdown stay `.tid`.
pub(crate) fn wants_markdown_file(title: &str, fields: &TwFields, enabled: bool) -> bool {
    enabled
        && !title.starts_with("$:/")
        && !fields.contains_key("plugin-type")
        && fields.get("type").map(String::as_str) == Some(MARKDOWN_TYPE)
}

pub(crate) fn meta_path(path: &Path) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(".meta");
    PathBuf::from(name)
}

/// Reads a `.md` file and its optional `.meta` sidecar. Without a sidecar (a
/// file written by another editor), the title is the file stem.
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
        let stem = path
            .file_stem()
            .and_then(|stem| stem.to_str())
            .unwrap_or_default();
        fields.insert("title".to_string(), stem.to_string());
    }
    fields
        .entry("type".to_string())
        .or_insert_with(|| MARKDOWN_TYPE.to_string());
    fields.insert("text".to_string(), text.replace("\r\n", "\n"));
    Ok(fields)
}

/// Writes the Markdown to `path` and every other field to the sidecar. Each
/// file is written to a temporary name first and renamed into place.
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
    write_atomic(&meta_path(path), &format!("{}\n", lines.join("\n")))?;
    write_atomic(
        path,
        fields.get("text").map(String::as_str).unwrap_or_default(),
    )
}

/// Removes a `.md` file and its sidecar.
pub(crate) fn remove_files(path: &Path) -> AppResult<()> {
    for file in [path.to_path_buf(), meta_path(path)] {
        if file.exists() {
            fs::remove_file(&file).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

/// The Markdown storage setting as the Settings dialog shows it. Obsidian vaults and Logseq
/// graphs always store notes as Markdown, so the setting does not apply to them.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub(crate) struct MarkdownStorageState {
    pub(crate) enabled: bool,
    pub(crate) supported: bool,
}

impl WikiStore {
    pub(crate) fn markdown_storage(&self) -> MarkdownStorageState {
        let supported = self.format == WikiFormat::Native;
        let setting = self
            .tiddlers
            .get(SETTING_TITLE)
            .map(|stored| &stored.fields);
        MarkdownStorageState {
            enabled: supported && is_enabled(setting),
            supported,
        }
    }

    /// Turns the setting on or off. Existing notes keep their format until they are next saved.
    pub(crate) fn set_markdown_storage(&mut self, enabled: bool) -> AppResult<()> {
        if self.format != WikiFormat::Native {
            return Err("Obsidian and Logseq folders always store notes as Markdown".to_string());
        }
        let mut fields = TwFields::new();
        fields.insert(
            "text".to_string(),
            if enabled { "yes" } else { "no" }.to_string(),
        );
        self.save_tiddler(SETTING_TITLE, fields).map(|_| ())
    }
}

pub(super) fn write_atomic(path: &Path, contents: &str) -> AppResult<()> {
    let mut temp_name = path.as_os_str().to_owned();
    temp_name.push(".tmp");
    let temp = PathBuf::from(temp_name);
    fs::write(&temp, contents).map_err(|error| error.to_string())?;
    fs::rename(&temp, path).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_core::{btree_map, WikiStore};
    use std::time::{Duration, SystemTime};
    use tempfile::{tempdir, TempDir};

    fn open(temp: &TempDir) -> WikiStore {
        WikiStore::new(temp.path().join("wiki")).unwrap()
    }

    fn dir(temp: &TempDir) -> PathBuf {
        temp.path().join("wiki/tiddlers")
    }

    fn enable(store: &mut WikiStore, on: bool) {
        let text = if on { "yes" } else { "no" };
        store
            .save_tiddler(SETTING_TITLE, btree_map([("text", text)]))
            .unwrap();
    }

    fn markdown_note(text: &str) -> TwFields {
        btree_map([
            ("type", MARKDOWN_TYPE),
            ("tags", "Ideas [[Big Plans]]"),
            ("text", text),
        ])
    }

    #[test]
    fn the_setting_is_off_when_its_tiddler_is_missing() {
        assert!(!is_enabled(None));
        assert!(!is_enabled(Some(&btree_map([("text", "no")]))));
        assert!(is_enabled(Some(&btree_map([("text", "yes\n")]))));
    }

    #[test]
    fn only_non_system_markdown_tiddlers_want_a_markdown_file() {
        let md = btree_map([("type", MARKDOWN_TYPE)]);
        assert!(wants_markdown_file("Note", &md, true));
        assert!(!wants_markdown_file("Note", &md, false));
        assert!(!wants_markdown_file("$:/Note", &md, true));
        assert!(!wants_markdown_file(
            "Note",
            &btree_map([("type", MARKDOWN_TYPE), ("plugin-type", "plugin")]),
            true
        ));
        assert!(!wants_markdown_file(
            "Note",
            &btree_map([("type", "text/vnd.tiddlywiki")]),
            true
        ));
        assert!(!wants_markdown_file(
            "Note",
            &btree_map([("type", "application/json")]),
            true
        ));
        assert!(!wants_markdown_file("Note", &TwFields::new(), true));
    }

    #[test]
    fn markdown_tiddlers_stay_tid_files_while_the_setting_is_off() {
        let temp = tempdir().unwrap();
        let mut store = open(&temp);
        store.save_tiddler("Note", markdown_note("# Hi")).unwrap();
        assert!(dir(&temp).join("Note.tid").exists());
        assert!(!dir(&temp).join("Note.md").exists());
    }

    #[test]
    fn saves_a_markdown_tiddler_as_md_with_a_meta_sidecar() {
        let temp = tempdir().unwrap();
        let mut store = open(&temp);
        enable(&mut store, true);
        store
            .save_tiddler("Note", markdown_note("# Hi\n\n- one"))
            .unwrap();

        assert_eq!(
            fs::read_to_string(dir(&temp).join("Note.md")).unwrap(),
            "# Hi\n\n- one"
        );
        let meta = fs::read_to_string(dir(&temp).join("Note.md.meta")).unwrap();
        assert!(meta.starts_with("title: Note\n"));
        assert!(meta.contains("tags: Ideas [[Big Plans]]\n"));
        assert!(meta.contains("type: text/x-markdown\n"));
        assert!(!meta.contains("# Hi"));
        assert!(!dir(&temp).join("Note.tid").exists());
        assert!(!dir(&temp).join("Note.md.tmp").exists());
    }

    #[test]
    fn system_and_wikitext_tiddlers_stay_tid_files_while_the_setting_is_on() {
        let temp = tempdir().unwrap();
        let mut store = open(&temp);
        enable(&mut store, true);
        store
            .save_tiddler("$:/my/style", markdown_note("x"))
            .unwrap();
        store
            .save_tiddler("Wiki", btree_map([("text", "''bold''")]))
            .unwrap();

        assert!(dir(&temp).join("$__my_style.tid").exists());
        assert!(dir(&temp).join("Wiki.tid").exists());
        assert!(dir(&temp)
            .join("$__config_tiddly_MarkdownStorage.tid")
            .exists());
    }

    #[test]
    fn file_names_for_awkward_titles_match_the_tid_naming() {
        let temp = tempdir().unwrap();
        let mut store = open(&temp);
        enable(&mut store, true);
        store
            .save_tiddler("a/b: Über?", markdown_note("x"))
            .unwrap();
        assert!(dir(&temp).join("a_b_ Über_.md").exists());

        let reopened = open(&temp);
        assert_eq!(
            reopened
                .get_tiddler("a/b: Über?")
                .unwrap()
                .get("text")
                .map(String::as_str),
            Some("x")
        );
    }

    #[test]
    fn reloads_a_saved_markdown_tiddler_with_all_fields() {
        let temp = tempdir().unwrap();
        let mut store = open(&temp);
        enable(&mut store, true);
        store.save_tiddler("Note", markdown_note("body")).unwrap();

        let fields = open(&temp).get_tiddler("Note").unwrap();
        assert_eq!(fields.get("text").map(String::as_str), Some("body"));
        assert_eq!(
            fields.get("tags").map(String::as_str),
            Some("Ideas [[Big Plans]]")
        );
        assert_eq!(fields.get("type").map(String::as_str), Some(MARKDOWN_TYPE));
    }

    #[test]
    fn a_bare_md_file_loads_under_its_file_stem() {
        let temp = tempdir().unwrap();
        let _ = open(&temp);
        fs::write(dir(&temp).join("From Editor.md"), "*hi*\r\n").unwrap();

        let fields = open(&temp).get_tiddler("From Editor").unwrap();
        assert_eq!(fields.get("text").map(String::as_str), Some("*hi*\n"));
        assert_eq!(fields.get("type").map(String::as_str), Some(MARKDOWN_TYPE));
    }

    #[test]
    fn external_edits_to_md_files_are_picked_up_on_reload() {
        let temp = tempdir().unwrap();
        let mut store = open(&temp);
        enable(&mut store, true);
        store.save_tiddler("Note", markdown_note("old")).unwrap();
        fs::write(dir(&temp).join("Note.md"), "new").unwrap();

        store.reload_from_disk().unwrap();
        assert_eq!(
            store
                .get_tiddler("Note")
                .unwrap()
                .get("text")
                .map(String::as_str),
            Some("new")
        );
    }

    #[test]
    fn changing_the_type_moves_the_file_without_leaving_a_duplicate() {
        let temp = tempdir().unwrap();
        let mut store = open(&temp);
        enable(&mut store, true);
        store
            .save_tiddler("Note", btree_map([("text", "''old''")]))
            .unwrap();
        assert!(dir(&temp).join("Note.tid").exists());

        store
            .save_tiddler("Note", markdown_note("**old**"))
            .unwrap();
        assert!(dir(&temp).join("Note.md").exists());
        assert!(!dir(&temp).join("Note.tid").exists());

        store
            .save_tiddler(
                "Note",
                btree_map([("type", "text/vnd.tiddlywiki"), ("text", "''x''")]),
            )
            .unwrap();
        assert!(dir(&temp).join("Note.tid").exists());
        assert!(!dir(&temp).join("Note.md").exists());
        assert!(!dir(&temp).join("Note.md.meta").exists());
        assert_eq!(
            open(&temp)
                .get_tiddler("Note")
                .unwrap()
                .get("text")
                .map(String::as_str),
            Some("''x''")
        );
    }

    #[test]
    fn turning_the_setting_off_moves_a_note_back_to_tid_on_its_next_save() {
        let temp = tempdir().unwrap();
        let mut store = open(&temp);
        enable(&mut store, true);
        store.save_tiddler("Note", markdown_note("a")).unwrap();
        store.save_tiddler("Other", markdown_note("b")).unwrap();
        enable(&mut store, false);

        assert!(
            dir(&temp).join("Other.md").exists(),
            "no rewrite until the next save"
        );
        store.save_tiddler("Note", markdown_note("a2")).unwrap();
        assert!(dir(&temp).join("Note.tid").exists());
        assert!(!dir(&temp).join("Note.md").exists());
        assert!(!dir(&temp).join("Note.md.meta").exists());
    }

    #[test]
    fn deleting_a_markdown_tiddler_removes_the_sidecar() {
        let temp = tempdir().unwrap();
        let mut store = open(&temp);
        enable(&mut store, true);
        store.save_tiddler("Note", markdown_note("a")).unwrap();
        store.delete_tiddler("Note").unwrap();
        assert!(!dir(&temp).join("Note.md").exists());
        assert!(!dir(&temp).join("Note.md.meta").exists());
    }

    #[test]
    fn a_leftover_duplicate_from_an_interrupted_switch_is_removed_on_reload() {
        let temp = tempdir().unwrap();
        let _ = open(&temp);
        let tid = dir(&temp).join("Note.tid");
        let md = dir(&temp).join("Note.md");
        fs::write(&tid, "title: Note\n\nsame text").unwrap();
        fs::write(&md, "same text").unwrap();
        fs::write(meta_path(&md), "title: Note\ntype: text/x-markdown\n").unwrap();
        let past = SystemTime::now() - Duration::from_secs(60);
        fs::File::options()
            .write(true)
            .open(&tid)
            .unwrap()
            .set_modified(past)
            .unwrap();

        let store = open(&temp);
        assert_eq!(
            store
                .get_tiddler("Note")
                .unwrap()
                .get("text")
                .map(String::as_str),
            Some("same text")
        );
        assert!(!tid.exists());
        assert!(md.exists());
    }

    #[test]
    fn the_setting_is_read_and_written_through_its_config_tiddler() {
        let temp = tempdir().unwrap();
        let mut store = open(&temp);
        assert_eq!(
            store.markdown_storage(),
            MarkdownStorageState {
                enabled: false,
                supported: true
            }
        );

        store.set_markdown_storage(true).unwrap();
        assert_eq!(
            store
                .get_tiddler(SETTING_TITLE)
                .unwrap()
                .get("text")
                .map(String::as_str),
            Some("yes")
        );
        assert!(store.markdown_storage().enabled);

        store.set_markdown_storage(false).unwrap();
        assert!(!store.markdown_storage().enabled);
    }

    #[test]
    fn obsidian_vaults_do_not_support_the_setting() {
        let temp = tempdir().unwrap();
        fs::create_dir_all(temp.path().join("wiki/.obsidian")).unwrap();
        let mut store = open(&temp);
        assert_eq!(
            store.markdown_storage(),
            MarkdownStorageState {
                enabled: false,
                supported: false
            }
        );
        assert!(store.set_markdown_storage(true).is_err());
    }

    #[test]
    fn imports_a_dropped_md_file() {
        let temp = tempdir().unwrap();
        let mut store = open(&temp);
        let dropped = temp.path().join("Dropped.md");
        fs::write(&dropped, "# From outside").unwrap();

        assert_eq!(
            store.import_file(&dropped).unwrap(),
            vec!["Dropped".to_string()]
        );
        let fields = store.get_tiddler("Dropped").unwrap();
        assert_eq!(
            fields.get("text").map(String::as_str),
            Some("# From outside")
        );
        assert_eq!(fields.get("type").map(String::as_str), Some(MARKDOWN_TYPE));
    }
}
