//! Per-device gate for babel code blocks: the "allow code blocks to run" setting, the
//! trust ledger and the run log. All three live in the app database (`tiddly.db`),
//! which is never synced, so trust given on one device does not carry to another.
//!
//! Rust does not enforce trust in `babel_run`: the confirm dialog and the only caller are
//! the same wiki iframe, with the same privilege, so a Rust-side check would add no barrier.

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use sha2::{Digest, Sha256};

const ENABLED_KEY: &str = "babel_enabled";
const RUNS_KEPT: i64 = 500;

pub fn init_schema(connection: &Connection) -> Result<(), String> {
    connection
        .execute_batch(
            "
            CREATE TABLE IF NOT EXISTS babel_trust (
                wiki_id TEXT NOT NULL,
                title TEXT NOT NULL,
                hash TEXT NOT NULL,
                granted_at TEXT NOT NULL,
                PRIMARY KEY (wiki_id, title, hash)
            );
            CREATE TABLE IF NOT EXISTS babel_runs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                wiki_id TEXT NOT NULL,
                title TEXT NOT NULL,
                hash TEXT NOT NULL,
                lang TEXT NOT NULL,
                exit_code INTEGER,
                timed_out INTEGER NOT NULL,
                duration_ms INTEGER NOT NULL,
                ran_at TEXT NOT NULL
            );
            ",
        )
        .map_err(|error| error.to_string())
}

/// SHA-256 of the block as the confirm dialog shows it. Each part is length-prefixed so
/// moving text between the header args and the code changes the hash.
pub fn block_hash(lang: &str, header_args: &str, code: &str) -> String {
    let mut hasher = Sha256::new();
    for part in [lang, header_args, code] {
        hasher.update((part.len() as u64).to_be_bytes());
        hasher.update(part.as_bytes());
    }
    hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// Off unless the user turned it on on this device.
pub fn is_enabled(connection: &Connection) -> Result<bool, String> {
    let value: Option<String> = connection
        .query_row(
            "SELECT value FROM app_settings WHERE key = ?1",
            params![ENABLED_KEY],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    Ok(value.as_deref() == Some("true"))
}

pub fn set_enabled(connection: &Connection, enabled: bool) -> Result<(), String> {
    connection
        .execute(
            "INSERT INTO app_settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![ENABLED_KEY, if enabled { "true" } else { "false" }],
        )
        .map(|_| ())
        .map_err(|error| error.to_string())
}

pub fn is_trusted(
    connection: &Connection,
    wiki_id: &str,
    title: &str,
    hash: &str,
) -> Result<bool, String> {
    connection
        .query_row(
            "SELECT 1 FROM babel_trust WHERE wiki_id = ?1 AND title = ?2 AND hash = ?3",
            params![wiki_id, title, hash],
            |_| Ok(()),
        )
        .optional()
        .map(|found| found.is_some())
        .map_err(|error| error.to_string())
}

pub fn grant(
    connection: &Connection,
    wiki_id: &str,
    title: &str,
    hash: &str,
    now: &str,
) -> Result<(), String> {
    connection
        .execute(
            "INSERT OR IGNORE INTO babel_trust (wiki_id, title, hash, granted_at) VALUES (?1, ?2, ?3, ?4)",
            params![wiki_id, title, hash, now],
        )
        .map(|_| ())
        .map_err(|error| error.to_string())
}

/// Blocks trusted on this device, in all wikis.
pub fn trusted_count(connection: &Connection) -> Result<usize, String> {
    connection
        .query_row("SELECT COUNT(*) FROM babel_trust", [], |row| {
            row.get::<_, i64>(0)
        })
        .map(|count| count as usize)
        .map_err(|error| error.to_string())
}

/// Drops the trust in every block, so each asks again. Returns how many were dropped.
pub fn forget_all(connection: &Connection) -> Result<usize, String> {
    connection
        .execute("DELETE FROM babel_trust", [])
        .map_err(|error| error.to_string())
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BabelRunRecord {
    pub title: String,
    pub hash: String,
    pub lang: String,
    pub exit_code: Option<i32>,
    pub timed_out: bool,
    pub duration_ms: u64,
    pub ran_at: String,
}

/// Appends a run to the log and drops the oldest rows beyond `RUNS_KEPT` for the wiki.
pub fn record_run(
    connection: &Connection,
    wiki_id: &str,
    run: &BabelRunRecord,
) -> Result<(), String> {
    connection
        .execute(
            "INSERT INTO babel_runs (wiki_id, title, hash, lang, exit_code, timed_out, duration_ms, ran_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                wiki_id,
                run.title,
                run.hash,
                run.lang,
                run.exit_code,
                run.timed_out,
                run.duration_ms as i64,
                run.ran_at
            ],
        )
        .and_then(|_| {
            connection.execute(
                "DELETE FROM babel_runs WHERE wiki_id = ?1 AND id NOT IN
                 (SELECT id FROM babel_runs WHERE wiki_id = ?1 ORDER BY id DESC LIMIT ?2)",
                params![wiki_id, RUNS_KEPT],
            )
        })
        .map(|_| ())
        .map_err(|error| error.to_string())
}

/// Newest first; `title` narrows to one tiddler.
pub fn list_runs(
    connection: &Connection,
    wiki_id: &str,
    title: Option<&str>,
    limit: u32,
) -> Result<Vec<BabelRunRecord>, String> {
    let mut statement = connection
        .prepare(
            "SELECT title, hash, lang, exit_code, timed_out, duration_ms, ran_at FROM babel_runs
             WHERE wiki_id = ?1 AND (?2 IS NULL OR title = ?2) ORDER BY id DESC LIMIT ?3",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map(params![wiki_id, title, limit], |row| {
            Ok(BabelRunRecord {
                title: row.get(0)?,
                hash: row.get(1)?,
                lang: row.get(2)?,
                exit_code: row.get(3)?,
                timed_out: row.get(4)?,
                duration_ms: row.get::<_, i64>(5)? as u64,
                ran_at: row.get(6)?,
            })
        })
        .map_err(|error| error.to_string())?;
    rows.collect::<Result<_, _>>()
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conn() -> Connection {
        let connection = Connection::open_in_memory().unwrap();
        connection
            .execute_batch("CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);")
            .unwrap();
        init_schema(&connection).unwrap();
        connection
    }

    fn run(title: &str, exit_code: Option<i32>) -> BabelRunRecord {
        BabelRunRecord {
            title: title.into(),
            hash: block_hash("sh", "", "echo hi"),
            lang: "sh".into(),
            exit_code,
            timed_out: exit_code.is_none(),
            duration_ms: 12,
            ran_at: "20261218120000000".into(),
        }
    }

    #[test]
    fn hash_covers_every_part_and_their_boundaries() {
        let base = block_hash("sh", ":dir x", "echo hi");
        assert_eq!(base.len(), 64);
        assert_eq!(base, block_hash("sh", ":dir x", "echo hi"));
        assert_ne!(base, block_hash("bash", ":dir x", "echo hi"));
        assert_ne!(base, block_hash("sh", ":dir y", "echo hi"));
        assert_ne!(base, block_hash("sh", ":dir x", "echo ho"));
        assert_ne!(block_hash("sh", "ab", "c"), block_hash("sh", "a", "bc"));
    }

    #[test]
    fn disabled_by_default_and_toggles() {
        let connection = conn();
        assert!(!is_enabled(&connection).unwrap());
        set_enabled(&connection, true).unwrap();
        assert!(is_enabled(&connection).unwrap());
        set_enabled(&connection, false).unwrap();
        assert!(!is_enabled(&connection).unwrap());
    }

    #[test]
    fn trust_is_per_wiki_title_and_hash() {
        let connection = conn();
        let hash = block_hash("sh", "", "echo hi");
        assert!(!is_trusted(&connection, "w1", "A", &hash).unwrap());
        grant(&connection, "w1", "A", &hash, "now").unwrap();
        grant(&connection, "w1", "A", &hash, "again").unwrap();
        assert!(is_trusted(&connection, "w1", "A", &hash).unwrap());
        assert!(!is_trusted(&connection, "w2", "A", &hash).unwrap());
        assert!(!is_trusted(&connection, "w1", "B", &hash).unwrap());
        let edited = block_hash("sh", "", "echo hi2");
        assert!(!is_trusted(&connection, "w1", "A", &edited).unwrap());
    }

    #[test]
    fn forgetting_drops_trust_in_every_wiki_and_keeps_the_setting_and_run_log() {
        let connection = conn();
        let hash = block_hash("sh", "", "echo hi");
        assert_eq!(forget_all(&connection).unwrap(), 0);
        set_enabled(&connection, true).unwrap();
        grant(&connection, "w1", "A", &hash, "now").unwrap();
        grant(&connection, "w2", "B", &hash, "now").unwrap();
        record_run(&connection, "w1", &run("A", Some(0))).unwrap();
        assert_eq!(trusted_count(&connection).unwrap(), 2);
        assert_eq!(forget_all(&connection).unwrap(), 2);
        assert_eq!(trusted_count(&connection).unwrap(), 0);
        assert!(!is_trusted(&connection, "w1", "A", &hash).unwrap());
        assert!(!is_trusted(&connection, "w2", "B", &hash).unwrap());
        assert!(is_enabled(&connection).unwrap());
        assert_eq!(list_runs(&connection, "w1", None, 10).unwrap().len(), 1);
    }

    #[test]
    fn runs_are_logged_newest_first_per_wiki() {
        let connection = conn();
        record_run(&connection, "w1", &run("A", Some(0))).unwrap();
        record_run(&connection, "w1", &run("B", None)).unwrap();
        record_run(&connection, "w2", &run("C", Some(1))).unwrap();
        let all = list_runs(&connection, "w1", None, 10).unwrap();
        assert_eq!(
            all.iter().map(|run| run.title.as_str()).collect::<Vec<_>>(),
            ["B", "A"]
        );
        assert_eq!(all[0], run("B", None));
        let only_a = list_runs(&connection, "w1", Some("A"), 10).unwrap();
        assert_eq!(only_a, vec![run("A", Some(0))]);
        assert_eq!(list_runs(&connection, "w1", None, 1).unwrap().len(), 1);
    }

    #[test]
    fn run_log_is_bounded() {
        let connection = conn();
        for _ in 0..RUNS_KEPT + 5 {
            record_run(&connection, "w1", &run("A", Some(0))).unwrap();
        }
        assert_eq!(
            list_runs(&connection, "w1", None, 10_000).unwrap().len() as i64,
            RUNS_KEPT
        );
    }
}
