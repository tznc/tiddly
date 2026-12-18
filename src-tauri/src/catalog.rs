//! Client for Tiddly's first-party plugin catalog (web/static/plugins/catalog.json). Each
//! entry pins a TiddlyWiki plugin or theme to a commit and records the SHA-256 of that file.
//! An install downloads the file and keeps it only when the hash and title match; the pack
//! then waits for review like any other new pack. `TIDDLY_PLUGIN_CATALOG_URL` overrides the
//! catalog location and may be a file path.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::TwFields;

pub const DEFAULT_URL: &str = "https://tiddly.app/plugins/catalog.json";
pub const URL_ENV: &str = "TIDDLY_PLUGIN_CATALOG_URL";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CatalogEntry {
    pub id: String,
    pub title: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub version: String,
    pub kind: String,
    pub source: String,
    pub url: String,
    pub sha256: String,
}

#[derive(Deserialize)]
struct Catalog {
    plugins: Vec<CatalogEntry>,
}

/// Where the catalog lives: the env override when set, else the website.
pub fn location() -> String {
    std::env::var(URL_ENV)
        .ok()
        .filter(|url| !url.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_URL.to_string())
}

fn is_http(location: &str) -> bool {
    location.starts_with("https://") || location.starts_with("http://")
}

/// Reads a catalog or pack: over HTTP(S), or from a file path.
pub fn load(location: &str) -> Result<String, String> {
    if is_http(location) {
        let call = crate::ai_http::HttpCall {
            method: "GET",
            url: location.to_string(),
            headers: vec![],
            body: None,
        };
        let mut body = String::new();
        std::io::Read::read_to_string(&mut crate::ai_http::send(&call)?, &mut body)
            .map_err(|error| error.to_string())?;
        return Ok(body);
    }
    let path = location.strip_prefix("file://").unwrap_or(location);
    std::fs::read_to_string(path).map_err(|error| format!("Could not read {path}: {error}"))
}

pub fn parse(text: &str) -> Result<Vec<CatalogEntry>, String> {
    serde_json::from_str::<Catalog>(text)
        .map(|catalog| catalog.plugins)
        .map_err(|error| format!("The plugin catalog is not valid: {error}"))
}

/// A catalog served over HTTP may only point at HTTPS packs; a local catalog (tests,
/// development) may point anywhere.
pub fn pack_allowed(catalog: &str, pack: &str) -> bool {
    !is_http(catalog) || pack.starts_with("https://")
}

/// Checks a downloaded pack against its catalog entry and returns its fields.
pub fn verify_pack(entry: &CatalogEntry, text: &str) -> Result<TwFields, String> {
    let hash: String = Sha256::digest(text.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    if !hash.eq_ignore_ascii_case(&entry.sha256) {
        return Err(format!(
            "{} does not match its catalog checksum.",
            entry.name
        ));
    }
    let mut tiddlers: Vec<TwFields> =
        serde_json::from_str(text).map_err(|_| "The plugin is not a TiddlyWiki JSON export.")?;
    let fields = tiddlers
        .pop()
        .filter(|_| tiddlers.is_empty())
        .ok_or("The plugin must be exactly one tiddler.")?;
    if fields.get("title") != Some(&entry.title) || !fields.contains_key("plugin-type") {
        return Err(format!("The plugin is not titled {}.", entry.title));
    }
    Ok(fields)
}

#[cfg(test)]
mod tests {
    use super::*;

    const PACK: &str = r#"[{"title":"$:/themes/acme/dusk","type":"application/json","plugin-type":"theme","text":"{\"tiddlers\":{}}"}]"#;

    fn entry(sha256: &str) -> CatalogEntry {
        CatalogEntry {
            id: "acme/dusk".into(),
            title: "$:/themes/acme/dusk".into(),
            name: "Dusk".into(),
            description: String::new(),
            version: "1.0.0".into(),
            kind: "theme".into(),
            source: "acme".into(),
            url: "https://raw.githubusercontent.com/acme/tw/0000000000000000000000000000000000000000/dusk.json".into(),
            sha256: sha256.into(),
        }
    }

    fn sha(text: &str) -> String {
        Sha256::digest(text.as_bytes())
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect()
    }

    #[test]
    fn parses_the_generated_catalog() {
        let text = serde_json::json!({ "version": 1, "sources": [], "plugins": [entry("ab")] })
            .to_string();
        assert_eq!(parse(&text).unwrap(), vec![entry("ab")]);
        assert_eq!(
            parse(r#"{"version":1,"sources":[],"plugins":[]}"#).unwrap(),
            vec![]
        );
        assert!(parse("nope").is_err());
    }

    #[test]
    fn packs_must_match_their_checksum_and_title() {
        let fields = verify_pack(&entry(&sha(PACK)), PACK).unwrap();
        assert_eq!(fields["plugin-type"], "theme");
        assert!(verify_pack(&entry(&sha(PACK).to_uppercase()), PACK).is_ok());

        let error = verify_pack(&entry(&sha("other")), PACK).unwrap_err();
        assert!(error.contains("checksum"), "{error}");

        let mut renamed = entry(&sha(PACK));
        renamed.title = "$:/plugins/acme/other".into();
        assert!(verify_pack(&renamed, PACK)
            .unwrap_err()
            .contains("$:/plugins/acme/other"));

        let two = r#"[{"title":"a"},{"title":"b"}]"#;
        assert!(verify_pack(&entry(&sha(two)), two).is_err());
    }

    #[test]
    fn remote_catalogs_only_point_at_https_packs() {
        assert!(pack_allowed(
            DEFAULT_URL,
            "https://raw.githubusercontent.com/a/b/c/p.json"
        ));
        assert!(!pack_allowed(DEFAULT_URL, "/etc/passwd"));
        assert!(!pack_allowed(DEFAULT_URL, "http://example.com/p.json"));
        assert!(pack_allowed("/tmp/catalog.json", "/tmp/p.json"));
    }

    #[test]
    fn loads_local_files_with_or_without_a_file_scheme() {
        let dir = std::env::temp_dir().join(format!("tiddly-catalog-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("pack.json");
        std::fs::write(&path, PACK).unwrap();
        assert_eq!(load(&path.display().to_string()).unwrap(), PACK);
        assert_eq!(load(&format!("file://{}", path.display())).unwrap(), PACK);
        assert!(load(&dir.join("missing.json").display().to_string()).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
