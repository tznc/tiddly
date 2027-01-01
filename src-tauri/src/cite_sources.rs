//! Bibliography sources of a wiki: which library files tiddly-cite reads, and a cache of
//! their parsed items that re-reads a file only when its modification time changes.
//!
//! Sources are stored per wiki root in the app SQLite database, not in the wiki, because
//! absolute paths differ from machine to machine.

use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex, MutexGuard, OnceLock,
    },
    time::SystemTime,
};

use rusqlite::{params, Connection};
use serde::Serialize;
use serde_json::Value;

use crate::{cite, AppResult};

pub fn init_schema(connection: &Connection) -> AppResult<()> {
    connection
        .execute_batch(
            "CREATE TABLE IF NOT EXISTS cite_sources (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                wiki_root TEXT NOT NULL,
                path TEXT NOT NULL,
                UNIQUE (wiki_root, path)
            );",
        )
        .map_err(|error| error.to_string())
}

/// The state of one source, for the settings UI.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CiteSourceStatus {
    pub path: String,
    pub entries: usize,
    /// Entries that could not be read or have no citation key.
    pub skipped: usize,
    pub error: Option<String>,
}

/// Adds a library file to a wiki's sources. The file must exist and have a known extension.
pub fn add_source(connection: &Connection, wiki_root: &str, path: &str) -> AppResult<()> {
    if path == ZOTERO_SOURCE {
        return insert_source(connection, wiki_root, path);
    }
    if cite::format_for_path(Path::new(path)).is_none() {
        return Err(format!(
            "Not a bibliography file (.bib, .bibtex, .ris or .json): {path}"
        ));
    }
    if !Path::new(path).is_file() {
        return Err(format!("File not found: {path}"));
    }
    insert_source(connection, wiki_root, path)
}

fn insert_source(connection: &Connection, wiki_root: &str, path: &str) -> AppResult<()> {
    connection
        .execute(
            "INSERT OR IGNORE INTO cite_sources (wiki_root, path) VALUES (?1, ?2)",
            params![wiki_root, path],
        )
        .map(|_| ())
        .map_err(|error| error.to_string())
}

pub fn remove_source(connection: &Connection, wiki_root: &str, path: &str) -> AppResult<()> {
    connection
        .execute(
            "DELETE FROM cite_sources WHERE wiki_root = ?1 AND path = ?2",
            params![wiki_root, path],
        )
        .map(|_| ())
        .map_err(|error| error.to_string())
}

/// The source paths of a wiki, in the order they were added.
pub fn source_paths(connection: &Connection, wiki_root: &str) -> AppResult<Vec<String>> {
    let mut statement = connection
        .prepare("SELECT path FROM cite_sources WHERE wiki_root = ?1 ORDER BY id")
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map(params![wiki_root], |row| row.get::<_, String>(0))
        .map_err(|error| error.to_string())?;
    rows.collect::<Result<_, _>>()
        .map_err(|error| error.to_string())
}

/// The source entry that stands for Zotero on this computer (through Better BibTeX).
pub const ZOTERO_SOURCE: &str = "zotero";

/// The CSL items found for some keys, and a warning when Zotero could not be asked.
#[derive(Debug, Default, Serialize)]
pub struct Found {
    pub items: Vec<Value>,
    pub warning: Option<String>,
}

/// Parsed library files, keyed by path.
#[derive(Default)]
pub struct LibraryCache {
    files: HashMap<PathBuf, (SystemTime, Vec<Value>, usize)>,
    /// Keys that Zotero did not have, each with the `FOCUS` count when it was asked.
    zotero_misses: HashMap<String, u64>,
}

impl LibraryCache {
    /// The items of one file and the number of entries skipped, re-parsed only when its
    /// modification time changed.
    fn items(&mut self, path: &Path) -> AppResult<(&[Value], usize)> {
        let format = cite::format_for_path(path).ok_or("Not a bibliography file")?;
        let cannot_read = |error| format!("Cannot read {}: {error}", path.display());
        let modified = std::fs::metadata(path)
            .and_then(|metadata| metadata.modified())
            .map_err(cannot_read)?;
        let fresh = matches!(self.files.get(path), Some((seen, ..)) if *seen == modified);
        if !fresh {
            let bytes = std::fs::read(path).map_err(cannot_read)?;
            let text = String::from_utf8(bytes)
                .map_err(|_| "This file is not UTF-8 text. Save it as UTF-8.")?;
            let (items, skipped) = cite::read_library(&text, format)?;
            self.files
                .insert(path.to_path_buf(), (modified, items, skipped));
        }
        match self.files.get(path) {
            Some((_, items, skipped)) if !items.is_empty() => Ok((items, *skipped)),
            _ => Err("No sources with citation keys in this file. \
                      In Zotero, export as Better BibTeX or Better CSL JSON."
                .into()),
        }
    }

    /// All items of the given sources, plus the status of each source. When two sources have
    /// the same citation key, the first source wins.
    pub fn library(&mut self, paths: &[String]) -> (Vec<Value>, Vec<CiteSourceStatus>) {
        let mut seen = HashSet::new();
        let mut items = Vec::new();
        let mut status = Vec::new();
        for path in paths.iter().filter(|path| *path != ZOTERO_SOURCE) {
            match self.items(Path::new(path)) {
                Ok((found, skipped)) => {
                    status.push(CiteSourceStatus {
                        path: path.clone(),
                        entries: found.len(),
                        skipped,
                        error: None,
                    });
                    for item in found {
                        let Some(id) = item["id"].as_str() else {
                            continue;
                        };
                        if seen.insert(id.to_owned()) {
                            items.push(item.clone());
                        }
                    }
                }
                Err(error) => status.push(CiteSourceStatus {
                    path: path.clone(),
                    entries: 0,
                    skipped: 0,
                    error: Some(error),
                }),
            }
        }
        (items, status)
    }
}

/// The CSL items for `keys`, in that order: from library files first, then from Zotero (when it
/// is one of the sources) for the keys the files do not have, then from `saved` copies (the
/// `@key` tiddlers' CSL-JSON). If Zotero cannot be asked, the warning says so and the saved
/// copies stand in, so citations still format offline.
///
/// `zotero` returns the items it found and the keys it could not look up. The cache is not locked
/// while it is asked, and a key Zotero does not have (an `@name` that cites nothing) is not asked
/// again until a window gets the focus.
pub fn references(
    cache: &Mutex<LibraryCache>,
    paths: &[String],
    keys: &[String],
    saved: &[Value],
    zotero: impl FnOnce(&[String]) -> AppResult<(Vec<Value>, Vec<String>)>,
) -> AppResult<Found> {
    let (items, _) = lock(cache)?.library(paths);
    let mut by_key: HashMap<String, Value> = items
        .into_iter()
        .filter_map(|item| Some((item["id"].as_str()?.to_owned(), item)))
        .collect();
    let focus = FOCUS.load(Ordering::Relaxed);
    let missing: Vec<String> = {
        let cache = lock(cache)?;
        keys.iter()
            .filter(|key| !by_key.contains_key(*key))
            .filter(|key| cache.zotero_misses.get(*key) != Some(&focus))
            .cloned()
            .collect()
    };
    let mut warning = None;
    if !missing.is_empty() && paths.iter().any(|path| path == ZOTERO_SOURCE) {
        match zotero(&missing) {
            Ok((found, failed)) => {
                for item in found {
                    if let Some(id) = item["id"].as_str() {
                        by_key.entry(id.to_owned()).or_insert(item);
                    }
                }
                let unknown = missing
                    .into_iter()
                    .filter(|key| !by_key.contains_key(key) && !failed.contains(key));
                lock(cache)?
                    .zotero_misses
                    .extend(unknown.map(|key| (key, focus)));
            }
            Err(error) => warning = Some(format!("{error}; using saved copies of your sources")),
        }
    }
    for item in saved {
        if let Some(id) = item["id"].as_str() {
            by_key.entry(id.to_owned()).or_insert_with(|| item.clone());
        }
    }
    Ok(Found {
        items: keys.iter().filter_map(|key| by_key.remove(key)).collect(),
        warning,
    })
}

/// How often a window got the focus.
static FOCUS: AtomicU64 = AtomicU64::new(0);

/// Forgets which keys Zotero did not have, for when the person comes back from another app.
pub fn zotero_may_have_changed() {
    FOCUS.fetch_add(1, Ordering::Relaxed);
}

pub fn lock(cache: &Mutex<LibraryCache>) -> AppResult<MutexGuard<'_, LibraryCache>> {
    cache.lock().map_err(|error| error.to_string())
}

/// The process-wide cache that the `cite_*` commands share.
pub fn shared_cache() -> &'static Mutex<LibraryCache> {
    static CACHE: OnceLock<Mutex<LibraryCache>> = OnceLock::new();
    CACHE.get_or_init(Mutex::default)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::tempdir;

    fn db() -> Connection {
        let connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        connection
    }

    const BIB: &str = "@book{lee2020, author = {Lee, Ann}, title = {Writing}, date = {2020}}";
    const JSON: &str = r#"[{"id": "ito2023", "type": "book", "title": "Ito's book"},
                           {"id": "lee2020", "type": "book", "title": "Duplicate key"}]"#;

    #[test]
    fn sources_are_kept_per_wiki_in_order() {
        let dir = tempdir().unwrap();
        let bib = dir.path().join("lib.bib");
        let json = dir.path().join("lib.json");
        fs::write(&bib, BIB).unwrap();
        fs::write(&json, JSON).unwrap();
        let connection = db();

        add_source(&connection, "/wiki/a", bib.to_str().unwrap()).unwrap();
        add_source(&connection, "/wiki/a", json.to_str().unwrap()).unwrap();
        add_source(&connection, "/wiki/a", bib.to_str().unwrap()).unwrap();
        add_source(&connection, "/wiki/b", json.to_str().unwrap()).unwrap();

        let a = source_paths(&connection, "/wiki/a").unwrap();
        assert_eq!(
            a,
            vec![
                bib.to_str().unwrap().to_string(),
                json.to_str().unwrap().to_string()
            ],
            "no duplicates"
        );
        assert_eq!(source_paths(&connection, "/wiki/b").unwrap().len(), 1);

        remove_source(&connection, "/wiki/a", bib.to_str().unwrap()).unwrap();
        assert_eq!(
            source_paths(&connection, "/wiki/a").unwrap(),
            vec![json.to_str().unwrap().to_string()]
        );
    }

    #[test]
    fn missing_files_and_unknown_extensions_are_rejected() {
        let dir = tempdir().unwrap();
        let txt = dir.path().join("notes.txt");
        fs::write(&txt, "x").unwrap();
        let connection = db();
        assert!(add_source(
            &connection,
            "/w",
            dir.path().join("gone.bib").to_str().unwrap()
        )
        .is_err());
        assert!(add_source(&connection, "/w", txt.to_str().unwrap()).is_err());
        assert!(source_paths(&connection, "/w").unwrap().is_empty());
    }

    #[test]
    fn library_merges_sources_and_first_source_wins() {
        let dir = tempdir().unwrap();
        let bib = dir.path().join("lib.bib");
        let json = dir.path().join("lib.json");
        fs::write(&bib, BIB).unwrap();
        fs::write(&json, JSON).unwrap();
        let paths = vec![
            bib.to_str().unwrap().to_string(),
            json.to_str().unwrap().to_string(),
        ];

        let (items, status) = LibraryCache::default().library(&paths);
        let ids: Vec<&str> = items
            .iter()
            .filter_map(|item| item["id"].as_str())
            .collect();
        assert_eq!(ids, vec!["lee2020", "ito2023"]);
        assert_eq!(items[0]["title"], "Writing");
        assert_eq!(
            status[0],
            CiteSourceStatus {
                path: paths[0].clone(),
                entries: 1,
                skipped: 0,
                error: None
            }
        );
        assert_eq!(status[1].entries, 2);
    }

    #[test]
    fn a_broken_or_missing_source_reports_an_error_without_hiding_others() {
        let dir = tempdir().unwrap();
        let bib = dir.path().join("lib.bib");
        let broken = dir.path().join("broken.json");
        fs::write(&bib, BIB).unwrap();
        fs::write(&broken, "[{").unwrap();
        let gone = dir.path().join("gone.bib");
        let paths: Vec<String> = [&broken, &gone, &bib]
            .iter()
            .map(|p| p.to_str().unwrap().to_string())
            .collect();

        let (items, status) = LibraryCache::default().library(&paths);
        assert_eq!(items.len(), 1);
        assert!(status[0].error.is_some());
        assert!(status[1].error.is_some());
        assert_eq!(status[2].error, None);
    }

    #[test]
    fn a_changed_file_is_reread() {
        let dir = tempdir().unwrap();
        let json = dir.path().join("lib.json");
        fs::write(&json, r#"[{"id": "one", "type": "book"}]"#).unwrap();
        let paths = vec![json.to_str().unwrap().to_string()];
        let mut cache = LibraryCache::default();
        assert_eq!(cache.library(&paths).0.len(), 1);

        fs::write(
            &json,
            r#"[{"id": "one", "type": "book"}, {"id": "two", "type": "book"}]"#,
        )
        .unwrap();
        let later = SystemTime::now() + std::time::Duration::from_secs(5);
        fs::File::options()
            .write(true)
            .open(&json)
            .unwrap()
            .set_modified(later)
            .unwrap();
        assert_eq!(cache.library(&paths).0.len(), 2);
    }

    #[test]
    fn zotero_is_a_source_without_a_file() {
        let connection = db();
        add_source(&connection, "/w", ZOTERO_SOURCE).unwrap();
        assert_eq!(
            source_paths(&connection, "/w").unwrap(),
            vec![ZOTERO_SOURCE.to_string()]
        );
        let (items, status) = LibraryCache::default().library(&[ZOTERO_SOURCE.to_string()]);
        assert!(
            items.is_empty() && status.is_empty(),
            "file listing leaves Zotero to its own status"
        );
    }

    fn ids(items: &[Value]) -> Vec<&str> {
        items
            .iter()
            .filter_map(|item| item["id"].as_str())
            .collect()
    }

    #[test]
    fn references_ask_zotero_only_for_keys_the_files_lack() {
        let dir = tempdir().unwrap();
        let bib = dir.path().join("lib.bib");
        fs::write(&bib, BIB).unwrap();
        let paths = vec![bib.to_str().unwrap().to_string(), ZOTERO_SOURCE.to_string()];
        let keys = ["lee2020", "smith2024"].map(String::from);
        let asked = std::cell::RefCell::new(Vec::new());
        let found = references(&Mutex::default(), &paths, &keys, &[], |missing| {
            asked.borrow_mut().extend_from_slice(missing);
            let item = serde_json::json!({ "id": "smith2024", "type": "book" });
            Ok((vec![item], vec![]))
        });
        let found = found.unwrap();
        assert_eq!(asked.into_inner(), vec!["smith2024".to_string()]);
        assert_eq!(ids(&found.items), vec!["lee2020", "smith2024"]);
        assert_eq!(found.warning, None);
    }

    #[test]
    fn references_leave_zotero_alone_when_it_is_not_a_source() {
        let mut called = false;
        let found = references(&Mutex::default(), &[], &["x".to_string()], &[], |_| {
            called = true;
            Ok((vec![], vec![]))
        });
        let found = found.unwrap();
        assert!(found.items.is_empty() && !called);
    }

    #[test]
    fn a_closed_zotero_falls_back_to_saved_copies_with_a_warning() {
        let paths = vec![ZOTERO_SOURCE.to_string()];
        let saved = vec![serde_json::json!({ "id": "x", "type": "book", "title": "Saved" })];
        let found = references(
            &Mutex::default(),
            &paths,
            &["x".to_string(), "y".to_string()],
            &saved,
            |_| Err("Zotero is not running".into()),
        );
        let found = found.unwrap();
        assert_eq!(ids(&found.items), vec!["x"]);
        assert!(found.warning.unwrap().contains("Zotero is not running"));
    }

    #[test]
    fn zotero_is_asked_without_holding_the_cache() {
        let cache = Mutex::default();
        let paths = vec![ZOTERO_SOURCE.to_string()];
        references(&cache, &paths, &["x".to_string()], &[], |_| {
            assert!(cache.try_lock().is_ok(), "other commands must not wait");
            Ok((vec![], vec![]))
        })
        .unwrap();
    }

    #[test]
    fn a_key_zotero_lacks_is_asked_again_only_after_a_focus() {
        let cache = Mutex::default();
        let paths = vec![ZOTERO_SOURCE.to_string()];
        let keys = ["friend", "smith2024"].map(String::from);
        let asked = std::cell::RefCell::new(Vec::new());
        let ask = || {
            references(&cache, &paths, &keys, &[], |missing| {
                asked.borrow_mut().push(missing.to_vec());
                Ok((vec![serde_json::json!({ "id": "smith2024" })], vec![]))
            })
        };
        ask().unwrap();
        ask().unwrap();
        zotero_may_have_changed();
        ask().unwrap();
        assert_eq!(
            asked.into_inner(),
            [
                vec!["friend", "smith2024"],
                vec!["smith2024"],
                vec!["friend", "smith2024"]
            ]
        );
    }

    #[test]
    fn saved_copies_never_override_live_data() {
        let paths = vec![ZOTERO_SOURCE.to_string()];
        let saved = vec![serde_json::json!({ "id": "x", "type": "book", "title": "Old" })];
        let found = references(
            &Mutex::default(),
            &paths,
            &["x".to_string()],
            &saved,
            |_| {
                let item = serde_json::json!({ "id": "x", "type": "book", "title": "New" });
                Ok((vec![item], vec![]))
            },
        );
        assert_eq!(found.unwrap().items[0]["title"], "New");
    }

    /// The status and item ids of one library file with this content.
    fn read(name: &str, content: impl AsRef<[u8]>) -> (CiteSourceStatus, Vec<String>) {
        let dir = tempdir().unwrap();
        let path = dir.path().join(name);
        fs::write(&path, content).unwrap();
        let paths = vec![path.to_str().unwrap().to_string()];
        let (items, mut status) = LibraryCache::default().library(&paths);
        let ids = ids(&items).into_iter().map(String::from).collect();
        (status.remove(0), ids)
    }

    #[test]
    fn a_bad_entry_is_skipped_and_counted() {
        let bib = "@string{n = {Nature}}\n@book{g1, title={One}}\n\
                   @book{bad, title={Unclosed {brace}, year={2001}}\n\
                   @article{g2, title={Two}, journal = n}\n";
        let ris = "TY  - BOOK\nID  - g1\nTI  - One\nER  - \n\n\
                   TY  - BOOK\nID  - bad\nbroken line\nER  - \n\n\
                   TY  - BOOK\nID  - g2\nTI  - Two\nER  - \n";
        let json = r#"[{"id": "g1", "type": "book"},
                       {"id": "bad", "type": "book", "author": [{"family": 5}]},
                       {"id": "g2", "type": "book"}]"#;
        for (name, content) in [("a.bib", bib), ("a.ris", ris), ("a.json", json)] {
            let (status, ids) = read(name, content);
            assert_eq!(ids, ["g1", "g2"], "{name}: {status:?}");
            assert_eq!((status.entries, status.skipped), (2, 1), "{name}");
            assert_eq!(status.error, None, "{name}");
        }
    }

    #[test]
    fn a_byte_order_mark_is_ignored() {
        let (status, ids) = read("a.json", "\u{feff}[{\"id\": \"a\", \"type\": \"book\"}]");
        assert_eq!(ids, ["a"], "{status:?}");
    }

    #[test]
    fn a_file_that_is_not_utf8_says_how_to_save_it() {
        let (status, _) = read("a.bib", b"@book{l, author={M\xfcller, J}}");
        let error = status.error.unwrap();
        assert!(error.contains("Save it as UTF-8"), "{error}");
    }

    #[test]
    fn csl_json_is_keyed_by_the_citation_key_when_it_has_one() {
        for field in ["citation-key", "citekey", "citationKey"] {
            let json = format!(
                r#"[{{"id": "http://zotero.org/users/local/x/items/AB", "{field}": "smith2024", "type": "book"}}]"#
            );
            assert_eq!(read("a.json", json).1, ["smith2024"], "{field}");
        }
    }

    #[test]
    fn a_file_without_citation_keys_is_an_error() {
        let zotero = r#"{"config": {}, "items": [
            {"itemType": "journalArticle", "citationKey": "a2020", "title": "Sleep"}]}"#;
        for (name, content) in [
            ("bbt.json", zotero),
            ("none.json", r#"{"items": []}"#),
            ("keyless.json", r#"[{"type": "book", "title": "No key"}]"#),
            ("empty.bib", ""),
        ] {
            let (status, ids) = read(name, content);
            assert!(ids.is_empty(), "{name}: {ids:?}");
            let error = status.error.unwrap_or_else(|| panic!("{name}: no error"));
            assert!(error.contains("citation keys"), "{name}: {error}");
        }
    }
}
