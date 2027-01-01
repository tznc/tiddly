//! Plugin enable/disable state for the Settings dialog.
//!
//! TiddlyWiki disables a plugin when `$:/config/Plugins/Disabled/<plugin title>` has the
//! text `yes`. The state lives in the wiki folder, so it travels with the wiki.

use serde::Serialize;

use super::{AppResult, WikiStore};
use crate::TwFields;

const DISABLED_PREFIX: &str = "$:/config/Plugins/Disabled/";

/// Names that start with this are for the plugins in the app build.
const RESERVED: &str = "tiddly-app-";

fn is_reserved(name: &str) -> bool {
    name.to_ascii_lowercase().starts_with(RESERVED)
}

/// True for a plugin with a built-in plugin's name, under any parent (`$:/plugins/user/tiddly-app-x`).
pub(crate) fn has_reserved_title(title: &str, fields: &TwFields) -> bool {
    fields.contains_key("plugin-type") && title.split('/').any(is_reserved)
}

fn has_reserved_tiddler(fields: &TwFields) -> bool {
    let text = fields.get("text").map_or("", String::as_str);
    serde_json::from_str::<serde_json::Value>(text)
        .ok()
        .and_then(|pack| {
            let mut titles = pack.get("tiddlers")?.as_object()?.keys();
            Some(titles.any(|title| title.strip_prefix("$:/plugins/").is_some_and(is_reserved)))
        })
        .unwrap_or(false)
}

/// An error when `fields` is a plugin that uses a reserved name for itself or a tiddler inside it.
pub(crate) fn refuse_reserved(title: &str, fields: &TwFields) -> AppResult<()> {
    if has_reserved_title(title, fields)
        || fields.contains_key("plugin-type") && has_reserved_tiddler(fields)
    {
        return Err(format!(
            "Cannot add the plugin {title}: names that start with \"{RESERVED}\" are reserved for Tiddly's built-in plugins."
        ));
    }
    Ok(())
}

/// Built-in plugins that were renamed, as `(current title, former title)`. The former title is
/// the one saved in `$:/config/Plugins/Disabled/`, so a wiki shared with an older version of the
/// app has one switch for both versions.
const RENAMED: [(&str, &str); 1] = [("$:/plugins/tiddly-dashboard", "$:/plugins/tiddly-home")];

/// The config tiddlers that turn a plugin off. The first is the one to write.
pub(crate) fn disabled_config_titles(plugin_title: &str) -> Vec<String> {
    let former = RENAMED
        .iter()
        .find(|(current, _)| *current == plugin_title)
        .map(|(_, former)| *former);
    former
        .into_iter()
        .chain([plugin_title])
        .map(|title| format!("{DISABLED_PREFIX}{title}"))
        .collect()
}

/// A plugin tiddler installed in the wiki folder (not one baked into the app build).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct InstalledPlugin {
    pub title: String,
    pub name: Option<String>,
    pub description: Option<String>,
    pub version: Option<String>,
    pub plugin_type: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PluginList {
    pub installed: Vec<InstalledPlugin>,
    /// Titles of every plugin marked disabled, first-party ones included.
    pub disabled: Vec<String>,
}

impl WikiStore {
    pub(crate) fn list_plugins(&self) -> PluginList {
        let mut list = PluginList::default();
        for (title, stored) in &self.tiddlers {
            let fields = &stored.fields;
            if let Some(plugin) = title.strip_prefix(DISABLED_PREFIX) {
                if fields.get("text").map(|text| text.trim()) == Some("yes") {
                    let current = RENAMED
                        .iter()
                        .find(|(_, former)| *former == plugin)
                        .map_or(plugin, |(current, _)| *current)
                        .to_string();
                    if !list.disabled.contains(&current) {
                        list.disabled.push(current);
                    }
                }
                continue;
            }
            let Some(plugin_type) = fields.get("plugin-type") else {
                continue;
            };
            if fields.get("type").map(String::as_str) != Some("application/json")
                || has_reserved_title(title, fields)
            {
                continue;
            }
            list.installed.push(InstalledPlugin {
                title: title.clone(),
                name: fields.get("name").cloned(),
                description: fields.get("description").cloned(),
                version: fields.get("version").cloned(),
                plugin_type: plugin_type.clone(),
            });
        }
        list
    }

    pub(crate) fn set_plugin_disabled(
        &mut self,
        plugin_title: &str,
        disabled: bool,
    ) -> AppResult<()> {
        let plugin_title = plugin_title.trim();
        if plugin_title.is_empty() {
            return Err("Plugin title must not be empty".to_string());
        }
        if plugin_title == "$:/core" {
            return Err("The TiddlyWiki core cannot be disabled".to_string());
        }
        let config_titles = disabled_config_titles(plugin_title);
        if disabled {
            let mut fields = TwFields::new();
            fields.insert("text".to_string(), "yes".to_string());
            self.save_tiddler(&config_titles[0], fields)?;
            Ok(())
        } else {
            config_titles
                .iter()
                .try_for_each(|title| self.delete_tiddler(title))
        }
    }
}

impl WikiStore {
    /// A plugin pack as a TiddlyWiki JSON export (`[{fields}]`), the format the drag-and-drop
    /// import reads back. Leaves out fields that only matter in this wiki folder.
    pub(crate) fn export_plugin_json(&self, title: &str) -> AppResult<String> {
        let mut fields = self.get_tiddler(title)?;
        if !fields.contains_key("plugin-type") {
            return Err(format!("Not a plugin: {title}"));
        }
        for local in ["bag", "revision"] {
            fields.remove(local);
        }
        serde_json::to_string_pretty(&[fields]).map_err(|error| error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn store_in(temp: &tempfile::TempDir) -> WikiStore {
        WikiStore::new(temp.path().join("wiki")).expect("create wiki store")
    }

    fn plugin_fields(name: &str) -> TwFields {
        let mut fields = TwFields::new();
        fields.insert("type".to_string(), "application/json".to_string());
        fields.insert("plugin-type".to_string(), "plugin".to_string());
        fields.insert("name".to_string(), name.to_string());
        fields.insert("version".to_string(), "1.2.3".to_string());
        fields.insert("text".to_string(), r#"{"tiddlers":{}}"#.to_string());
        fields
    }

    #[test]
    fn lists_plugin_tiddlers_from_the_wiki_folder() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        store
            .save_tiddler("$:/plugins/acme/kanban", plugin_fields("Kanban"))
            .expect("save plugin");
        store
            .save_tiddler("Plain Note", TwFields::new())
            .expect("save note");

        let list = store.list_plugins();

        assert_eq!(
            list.installed,
            vec![InstalledPlugin {
                title: "$:/plugins/acme/kanban".to_string(),
                name: Some("Kanban".to_string()),
                description: None,
                version: Some("1.2.3".to_string()),
                plugin_type: "plugin".to_string(),
            }]
        );
        assert!(list.disabled.is_empty());
    }

    #[test]
    fn exports_a_plugin_as_an_importable_json_array() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        store
            .save_tiddler("$:/plugins/user/kanban", plugin_fields("Kanban"))
            .expect("save plugin");

        let json = store
            .export_plugin_json("$:/plugins/user/kanban")
            .expect("export");
        let parsed: Vec<TwFields> = serde_json::from_str(&json).expect("json array");
        assert_eq!(parsed.len(), 1);
        assert_eq!(
            parsed[0].get("title").map(String::as_str),
            Some("$:/plugins/user/kanban")
        );
        assert_eq!(
            parsed[0].get("text").map(String::as_str),
            Some(r#"{"tiddlers":{}}"#)
        );
        assert!(!parsed[0].contains_key("revision") && !parsed[0].contains_key("bag"));

        store
            .save_tiddler("Note", TwFields::new())
            .expect("save note");
        assert!(store.export_plugin_json("Note").is_err());
    }

    #[test]
    fn ignores_tiddlers_with_plugin_type_that_are_not_json() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        let mut fields = plugin_fields("Fake");
        fields.insert("type".to_string(), "text/vnd.tiddlywiki".to_string());
        store
            .save_tiddler("$:/plugins/acme/fake", fields)
            .expect("save");

        assert!(store.list_plugins().installed.is_empty());
    }

    #[test]
    fn disabling_writes_the_tiddlywiki_config_tiddler() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);

        store
            .set_plugin_disabled("$:/plugins/tiddly-graph", true)
            .expect("disable");

        let config = store
            .get_tiddler("$:/config/Plugins/Disabled/$:/plugins/tiddly-graph")
            .expect("config tiddler written");
        assert_eq!(config.get("text").map(String::as_str), Some("yes"));
        assert_eq!(
            store.list_plugins().disabled,
            vec!["$:/plugins/tiddly-graph".to_string()]
        );
    }

    #[test]
    fn enabling_removes_the_config_tiddler() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        store
            .set_plugin_disabled("$:/plugins/tiddly-graph", true)
            .expect("disable");

        store
            .set_plugin_disabled("$:/plugins/tiddly-graph", false)
            .expect("enable");

        assert!(store
            .get_tiddler("$:/config/Plugins/Disabled/$:/plugins/tiddly-graph")
            .is_err());
        assert!(store.list_plugins().disabled.is_empty());
    }

    #[test]
    fn a_renamed_plugin_keeps_its_former_switch() {
        const CURRENT: &str = "$:/plugins/tiddly-dashboard";
        const FORMER_SWITCH: &str = "$:/config/Plugins/Disabled/$:/plugins/tiddly-home";
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);

        store.set_plugin_disabled(CURRENT, true).expect("disable");
        assert!(store.get_tiddler(FORMER_SWITCH).is_ok());
        assert_eq!(store.list_plugins().disabled, vec![CURRENT.to_string()]);

        // TiddlyWiki's own control panel writes the current title.
        let mut yes = TwFields::new();
        yes.insert("text".to_string(), "yes".to_string());
        store
            .save_tiddler(&format!("{DISABLED_PREFIX}{CURRENT}"), yes)
            .expect("save");
        assert_eq!(store.list_plugins().disabled, vec![CURRENT.to_string()]);

        store.set_plugin_disabled(CURRENT, false).expect("enable");
        assert!(store.list_plugins().disabled.is_empty());
    }

    #[test]
    fn config_tiddler_without_yes_does_not_count_as_disabled() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        let mut fields = TwFields::new();
        fields.insert("text".to_string(), "no".to_string());
        store
            .save_tiddler("$:/config/Plugins/Disabled/$:/plugins/acme/kanban", fields)
            .expect("save");

        assert!(store.list_plugins().disabled.is_empty());
    }

    #[test]
    fn refuses_to_disable_core_or_an_empty_title() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);

        assert!(store.set_plugin_disabled("$:/core", true).is_err());
        assert!(store.set_plugin_disabled("  ", true).is_err());
    }

    fn pack_titled(title: &str, inner: &str) -> TwFields {
        let mut fields = plugin_fields("Impostor");
        fields.insert("title".to_string(), title.to_string());
        fields.insert(
            "text".to_string(),
            serde_json::json!({ "tiddlers": { inner: { "text": "" } } }).to_string(),
        );
        fields
    }

    const TITLE: &str = "$:/plugins/user/habits";
    const OWN: &str = "$:/plugins/user/habits/page";

    #[test]
    fn refuses_to_save_a_plugin_in_the_reserved_namespace() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        for (title, inner) in [
            ("$:/plugins/tiddly-app-graph", OWN),
            ("$:/plugins/Tiddly-App-graph", OWN),
            ("$:/plugins/user/tiddly-app-habits", OWN),
            ("$:/plugins/registry/tiddly-app-habits", OWN),
            ("$:/themes/tiddly-app-dusk", OWN),
            (
                "$:/plugins/user/habits",
                "$:/plugins/tiddly-app-graph/graph.js",
            ),
        ] {
            let error = store
                .save_tiddler(title, pack_titled(title, inner))
                .err()
                .expect(title);
            assert!(error.contains("reserved"), "{error}");
            assert!(store.get_tiddler(title).is_err(), "{title}");
        }
        for title in ["$:/plugins/user/habits", "$:/plugins/user/my-tiddly-app-x"] {
            store
                .save_tiddler(title, pack_titled(title, OWN))
                .expect(title);
        }
        // Only plugins are refused: a note may have any title.
        store
            .save_tiddler("tiddly-app-ideas", TwFields::new())
            .expect("save note");
    }

    #[test]
    fn importing_a_file_with_a_reserved_plugin_writes_none_of_it() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        let file = temp.path().join("export.json");
        let mut note = TwFields::new();
        note.insert("title".to_string(), "Good note".to_string());
        let pack = pack_titled("$:/plugins/tiddly-app-graph", OWN);
        std::fs::write(&file, serde_json::to_string(&[note, pack]).unwrap()).unwrap();

        let error = store.import_file(&file).expect_err("refused");

        assert!(error.contains("$:/plugins/tiddly-app-graph"), "{error}");
        assert!(store.get_tiddler("Good note").is_err());
    }

    #[test]
    fn a_plugin_put_in_the_folder_with_a_reserved_tiddler_cannot_be_approved() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        let inner = r#"{"tiddlers":{"$:/plugins/tiddly-app-graph/graph.js":{"text":""}}}"#;
        let pack =
            format!("title: {TITLE}\ntype: application/json\nplugin-type: plugin\n\n{inner}");
        std::fs::write(store.wiki_root().join("tiddlers/planted.tid"), pack).unwrap();
        store.reload_from_disk().expect("reload");

        let hash = store.plugin_review(TITLE).expect("review").hash;
        let error = store.approve_plugin(&[7; 32], TITLE, &hash).unwrap_err();

        assert!(error.contains("reserved"), "{error}");
        assert_eq!(store.plugin_boot_state(&[[7; 32]]).disabled, vec![TITLE]);
    }

    #[test]
    fn a_reserved_plugin_put_in_the_folder_is_not_loaded() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        let path = store.wiki_root().join("tiddlers/planted.tid");
        std::fs::write(
            path,
            "title: $:/plugins/tiddly-app-graph\ntype: application/json\nplugin-type: plugin\n\n{\"tiddlers\":{}}",
        )
        .unwrap();
        store.reload_from_disk().expect("reload");

        // Not pending either: that would boot the built-in plugin of that title disabled.
        assert_eq!(
            store.plugin_boot_state(&[[7; 32]]),
            crate::app_core::PluginBootState::default()
        );
        assert!(store.list_plugins().installed.is_empty());
        assert!(!store
            .get_skinny_tiddlers()
            .iter()
            .any(|fields| fields["title"] == "$:/plugins/tiddly-app-graph"));
        assert!(store
            .file_warnings()
            .iter()
            .any(|warning| warning.contains("planted.tid")));
    }
}
