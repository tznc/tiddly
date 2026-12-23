//! Agent-facing docs and templates for building Tiddly plugins, served by the
//! `plugin_guide` tool. Compiled into the binary so they match this app version.

const TOPICS: [(&str, &str); 13] = [
    ("index", include_str!("plugin_guide/index.md")),
    ("structure", include_str!("plugin_guide/structure.md")),
    ("widgets", include_str!("plugin_guide/widgets.md")),
    (
        "filters-and-macros",
        include_str!("plugin_guide/filters-and-macros.md"),
    ),
    ("data", include_str!("plugin_guide/data.md")),
    ("theme", include_str!("plugin_guide/theme.md")),
    ("anchors", include_str!("plugin_guide/anchors.md")),
    ("ui-kit", include_str!("plugin_guide/ui-kit.md")),
    ("safety", include_str!("plugin_guide/safety.md")),
    (
        "template:panel",
        include_str!("plugin_guide/template-panel.md"),
    ),
    (
        "template:view",
        include_str!("plugin_guide/template-view.md"),
    ),
    (
        "template:toolbar-button",
        include_str!("plugin_guide/template-toolbar-button.md"),
    ),
    (
        "template:data-app",
        include_str!("plugin_guide/template-data-app.md"),
    ),
];

/// The guide for `topic`, or the index when none is given.
pub fn guide(topic: Option<&str>) -> Result<&'static str, String> {
    let topic = topic
        .map(str::trim)
        .filter(|topic| !topic.is_empty())
        .unwrap_or("index");
    TOPICS
        .iter()
        .find(|(name, _)| *name == topic)
        .map(|(_, text)| *text)
        .ok_or_else(|| {
            let names: Vec<&str> = TOPICS.iter().map(|(name, _)| *name).collect();
            format!("No guide topic \"{topic}\". Topics: {}.", names.join(", "))
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_topic_gives_the_index_which_names_every_topic() {
        let index = guide(None).unwrap();
        assert!(index.starts_with("# Building Tiddly plugins"));
        for (name, _) in TOPICS.iter().skip(1) {
            assert!(index.contains(name), "index does not mention {name}");
        }
    }

    #[test]
    fn returns_a_topic_and_lists_topics_for_an_unknown_one() {
        assert!(guide(Some("widgets"))
            .unwrap()
            .contains("exports[\"habits-grid\"]"));
        let error = guide(Some("nope")).unwrap_err();
        assert!(error.contains("template:data-app"), "{error}");
    }

    #[test]
    fn templates_are_valid_plugin_write_arguments() {
        for (name, text) in TOPICS
            .iter()
            .filter(|(name, _)| name.starts_with("template:"))
        {
            let start = text
                .find("    {")
                .unwrap_or_else(|| panic!("{name} has no JSON block"));
            let block: String = text[start..]
                .lines()
                .take_while(|line| line.starts_with("    ") || line.is_empty())
                .map(|line| line.strip_prefix("    ").unwrap_or(line))
                .collect::<Vec<_>>()
                .join("\n");
            let args: serde_json::Value =
                serde_json::from_str(&block).unwrap_or_else(|error| panic!("{name}: {error}"));
            assert!(
                args["slug"].is_string() && args["tiddlers"].is_object(),
                "{name}"
            );
        }
    }
}
