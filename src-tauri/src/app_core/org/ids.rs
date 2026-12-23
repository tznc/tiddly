//! Org `id:` and denote `denote:` link targets. A file's `:ID:` and denote identifier name
//! its tiddler; a heading's `:ID:` names `Title#Heading`.

use super::{parse, store::ORG_TYPE};
use crate::app_core::WikiStore;
use crate::TwFields;

/// The link targets (`id:…`, `denote:…`) an Org tiddler answers to, each with what it
/// resolves to: the tiddler title, or `Title#Heading` for a heading.
pub(crate) fn link_aliases(title: &str, fields: &TwFields) -> Vec<(String, String)> {
    if fields.get("type").map(String::as_str) != Some(ORG_TYPE) {
        return Vec::new();
    }
    let mut aliases = Vec::new();
    if let Some(id) = fields.get("id").filter(|id| !id.is_empty()) {
        aliases.push((format!("id:{id}"), title.to_string()));
    }
    if let Some(identifier) = fields.get("identifier").filter(|id| !id.is_empty()) {
        aliases.push((format!("denote:{identifier}"), title.to_string()));
    }
    let doc = parse(fields.get("text").map_or("", String::as_str));
    for heading in &doc.headings {
        if let Some(id) = heading.drawer.as_ref().and_then(|drawer| drawer.get("ID")) {
            aliases.push((
                format!("id:{}", id.value),
                format!("{title}#{}", heading.title),
            ));
        }
    }
    aliases
}

impl WikiStore {
    /// Resolves an `id:` or `denote:` link to `Title` or `Title#Heading`.
    pub(crate) fn resolve_org_link(&self, link: &str) -> Option<String> {
        let link = link.trim();
        self.tiddlers.iter().find_map(|(title, stored)| {
            link_aliases(title, &stored.fields)
                .into_iter()
                .find(|(alias, _)| alias == link)
                .map(|(_, target)| target)
        })
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use tempfile::tempdir;

    use crate::app_core::WikiStore;

    const ROAM: &str = include_str!("../../../tests/fixtures/org/roam.org");
    const DENOTE_NAME: &str = "20220610T043241--project-plan__work_planning.org";
    const DENOTE: &str = include_str!(
        "../../../tests/fixtures/org/20220610T043241--project-plan__work_planning.org"
    );

    #[test]
    fn ids_and_denote_identifiers_resolve_to_their_tiddler() {
        let temp = tempdir().unwrap();
        let dir = temp.path().join("wiki/tiddlers");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("roam.org"), ROAM).unwrap();
        fs::write(dir.join(DENOTE_NAME), DENOTE).unwrap();
        fs::write(
            dir.join("20230101T090000--weekly-review.org"),
            "No identifier keyword.\n",
        )
        .unwrap();
        fs::write(dir.join("Plain.tid"), "title: Plain\nid: not-org\n\nx").unwrap();
        let store = WikiStore::new(temp.path().join("wiki")).unwrap();

        let resolve = |link: &str| store.resolve_org_link(link);
        assert_eq!(
            resolve("id:5b8c4a1e-2f3d-4c6b-9a7e-1d2c3b4a5f60").as_deref(),
            Some("Gardening")
        );
        assert_eq!(
            resolve("id:0c1d2e3f-4a5b-6c7d-8e9f-a0b1c2d3e4f5").as_deref(),
            Some("Gardening#Prune the roses")
        );
        assert_eq!(
            resolve("denote:20220610T043241").as_deref(),
            Some("Project plan")
        );
        assert_eq!(
            resolve("denote:20230101T090000").as_deref(),
            Some("weekly review")
        );
        assert_eq!(
            store.get_tiddler("Project plan").unwrap()["identifier"],
            "20220610T043241"
        );
        assert_eq!(resolve("id:not-org"), None);
        assert_eq!(resolve("id:missing"), None);
    }
}
