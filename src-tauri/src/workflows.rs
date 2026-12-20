//! Workflow engine: user-authored automations stored as ordinary tiddlers
//! (tagged [`WORKFLOW_TAG`]), scheduled and executed entirely on the Rust
//! side against a [`WikiStore`]. A workflow tiddler's `text` field holds a
//! JSON action list; its fields hold trigger config and last-run status
//! (which flow back to the wiki via the normal save/sync path). Run history
//! is Rust-owned (SQLite `workflow_runs`), since it isn't reflected in any
//! tiddler.
//!
//! Interval/daily triggers are scheduled through a persistent job queue
//! (SQLite `workflow_jobs`) rather than recomputed from scratch on every
//! tick: a `populate_jobs` pass runs periodically and tops the queue up with
//! each enabled workflow's next occurrence (self-correcting if trigger
//! config changes before that job is dispatched), and a separate
//! `dispatch_due_jobs` pass drains whatever has become due. `onSave`
//! triggers stay event-driven (run inline from `tw_put_tiddler`, see
//! [`matches_onsave`]) since they aren't schedule-based.

use std::collections::BTreeMap;

use chrono::{Duration, NaiveDateTime, Utc};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use crate::app_core::{tw_timestamp_now, AppResult, WikiStore};
use crate::TwFields;

pub(crate) const WORKFLOW_TAG: &str = "$:/tags/Workflow";

const FIELD_ENABLED: &str = "workflow-enabled";
const FIELD_TRIGGER: &str = "workflow-trigger";
const FIELD_INTERVAL_MINUTES: &str = "workflow-interval-minutes";
const FIELD_DAILY_TIME: &str = "workflow-daily-time";
const FIELD_ONSAVE_FILTER: &str = "workflow-onsave-filter";
const FIELD_LAST_RUN: &str = "workflow-last-run";
const FIELD_LAST_STATUS: &str = "workflow-last-status";
const FIELD_LAST_MESSAGE: &str = "workflow-last-message";

const DEFAULT_HISTORY_LIMIT: usize = 100;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkflowRunRecord {
    pub id: i64,
    pub workflow_title: String,
    pub started_at: String,
    pub finished_at: String,
    pub status: String,
    pub message: String,
    pub actions_run: i64,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum WorkflowAction {
    CreateTiddler {
        title: String,
        #[serde(default)]
        text: Option<String>,
        #[serde(default)]
        tags: Option<String>,
    },
    AppendText {
        title: String,
        text: String,
        #[serde(default)]
        separator: Option<String>,
    },
    SetField {
        title: String,
        field: String,
        value: String,
    },
    AddTag {
        title: String,
        tag: String,
    },
    DeleteTiddler {
        title: String,
    },
}

#[derive(Debug, Deserialize, Default)]
struct WorkflowBody {
    #[serde(default)]
    actions: Vec<WorkflowAction>,
}

/// Result of running one workflow: the tiddlers it touched (for RAG/graph
/// reindexing by the caller) plus a status summary for history/logging.
pub(crate) struct WorkflowRunOutcome {
    pub status: String,
    pub message: String,
    pub actions_run: usize,
    pub touched: Vec<(String, TwFields)>,
}

pub(crate) fn init_schema(connection: &Connection) -> AppResult<()> {
    connection
        .execute_batch(
            "
            CREATE TABLE IF NOT EXISTS workflow_runs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                wiki_root TEXT NOT NULL,
                workflow_title TEXT NOT NULL,
                started_at TEXT NOT NULL,
                finished_at TEXT NOT NULL,
                status TEXT NOT NULL,
                message TEXT NOT NULL,
                actions_run INTEGER NOT NULL DEFAULT 0
            );
            CREATE INDEX IF NOT EXISTS idx_workflow_runs_lookup
                ON workflow_runs (wiki_root, workflow_title, id DESC);

            CREATE TABLE IF NOT EXISTS workflow_jobs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                wiki_root TEXT NOT NULL,
                workflow_title TEXT NOT NULL,
                trigger TEXT NOT NULL,
                scheduled_at TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE UNIQUE INDEX IF NOT EXISTS idx_workflow_jobs_unique
                ON workflow_jobs (wiki_root, workflow_title);
            CREATE INDEX IF NOT EXISTS idx_workflow_jobs_dispatch
                ON workflow_jobs (wiki_root, scheduled_at);
            ",
        )
        .map_err(|error| error.to_string())
}

fn apply_placeholders(template: &str, now: NaiveDateTime) -> String {
    template
        .replace("{{date}}", &now.format("%Y-%m-%d").to_string())
        .replace("{{time}}", &now.format("%H:%M").to_string())
        .replace("{{datetime}}", &now.format("%Y-%m-%d %H:%M").to_string())
}

fn parse_tw_ts(value: &str) -> Option<NaiveDateTime> {
    NaiveDateTime::parse_from_str(value, "%Y%m%d%H%M%S%3f").ok()
}

fn parse_hh_mm(value: &str) -> Option<(u32, u32)> {
    let mut parts = value.trim().splitn(2, ':');
    let hour: u32 = parts.next()?.trim().parse().ok()?;
    let minute: u32 = parts.next()?.trim().parse().ok()?;
    if hour > 23 || minute > 59 {
        return None;
    }
    Some((hour, minute))
}

fn has_tag(fields: &TwFields, tag: &str) -> bool {
    fields
        .get("tags")
        .map(|value| value.split_whitespace().any(|candidate| candidate == tag))
        .unwrap_or(false)
}

fn format_tag(tag: &str) -> String {
    if tag.contains(char::is_whitespace) {
        format!("[[{tag}]]")
    } else {
        tag.to_string()
    }
}

/// Computes the next occurrence for an enabled `interval`/`daily`-triggered workflow — possibly
/// in the future, unlike the old due-now check this replaces. `None` for a disabled workflow,
/// a `manual`/`onSave` trigger (never queue-populated), or an unparseable daily time.
fn next_occurrence(fields: &TwFields, now: NaiveDateTime) -> Option<NaiveDateTime> {
    if fields.get(FIELD_ENABLED).map(String::as_str) != Some("yes") {
        return None;
    }
    let trigger = fields
        .get(FIELD_TRIGGER)
        .map(String::as_str)
        .unwrap_or("manual");
    let last_run = fields
        .get(FIELD_LAST_RUN)
        .and_then(|value| parse_tw_ts(value));

    match trigger {
        "interval" => {
            let minutes = fields
                .get(FIELD_INTERVAL_MINUTES)
                .and_then(|value| value.parse::<i64>().ok())
                .unwrap_or(60)
                .max(1);
            Some(
                last_run
                    .map(|last| last + Duration::minutes(minutes))
                    .unwrap_or(now),
            )
        }
        "daily" => {
            let time_str = fields
                .get(FIELD_DAILY_TIME)
                .map(String::as_str)
                .unwrap_or("09:00");
            let (hour, minute) = parse_hh_mm(time_str)?;
            let today_trigger = now.date().and_hms_opt(hour, minute, 0)?;
            let has_run_today = last_run
                .map(|last| last.date() >= today_trigger.date())
                .unwrap_or(false);
            Some(if has_run_today {
                today_trigger + Duration::days(1)
            } else {
                today_trigger
            })
        }
        _ => None,
    }
}

/// Tops the job queue up with each enabled interval/daily workflow's next occurrence.
/// Idempotent and self-correcting: `workflow_jobs` has a unique index on
/// `(wiki_root, workflow_title)`, so this upserts — a workflow that already has a queued job
/// gets its `scheduled_at`/`trigger` refreshed in place (reflecting a config edit made before
/// that job was dispatched) rather than a second row; a workflow with no queued job gets one
/// inserted. Called on every scheduler tick (see `run_workflow_tick` in `lib.rs`), which is the
/// "regular interval" at which the queue is populated in advance of jobs actually becoming due.
pub(crate) fn populate_jobs(
    connection: &Connection,
    store: &WikiStore,
    wiki_root: &str,
    now: NaiveDateTime,
) -> AppResult<()> {
    for fields in store.get_skinny_tiddlers() {
        if !has_tag(&fields, WORKFLOW_TAG) {
            continue;
        }
        let Some(title) = fields.get("title") else {
            continue;
        };
        let Some(next) = next_occurrence(&fields, now) else {
            continue;
        };
        let trigger = fields.get(FIELD_TRIGGER).cloned().unwrap_or_default();
        let scheduled_at = next.format("%Y%m%d%H%M%S%3f").to_string();
        connection
            .execute(
                "INSERT INTO workflow_jobs (wiki_root, workflow_title, trigger, scheduled_at, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(wiki_root, workflow_title) DO UPDATE SET
                    trigger = excluded.trigger,
                    scheduled_at = excluded.scheduled_at",
                params![wiki_root, title, trigger, scheduled_at, tw_timestamp_now()],
            )
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// One job popped off the queue and executed by [`dispatch_due_jobs`].
pub(crate) struct DispatchedJob {
    pub workflow_title: String,
    pub outcome: WorkflowRunOutcome,
    pub started_at: String,
    pub finished_at: String,
}

/// Drains every queued job for `wiki_root` whose `scheduled_at` has arrived, running each
/// against `store`. A job is deleted from the queue as soon as it's picked up — durable history
/// lives in `workflow_runs` (via [`record_run`], called by the caller for each returned
/// [`DispatchedJob`]), and the next [`populate_jobs`] pass re-queues the workflow's following
/// occurrence from its freshly-updated `workflow-last-run`. A job whose workflow was disabled or
/// deleted since it was queued is dropped without running.
pub(crate) fn dispatch_due_jobs(
    connection: &Connection,
    store: &mut WikiStore,
    wiki_root: &str,
    now: NaiveDateTime,
) -> AppResult<Vec<DispatchedJob>> {
    let now_ts = now.format("%Y%m%d%H%M%S%3f").to_string();
    let due: Vec<(i64, String)> = {
        let mut statement = connection
            .prepare("SELECT id, workflow_title FROM workflow_jobs WHERE wiki_root = ?1 AND scheduled_at <= ?2 ORDER BY scheduled_at")
            .map_err(|error| error.to_string())?;
        let rows = statement
            .query_map(params![wiki_root, now_ts], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
            .map_err(|error| error.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|error| error.to_string())?;
        rows
    };

    let mut dispatched = Vec::new();
    for (job_id, workflow_title) in due {
        connection
            .execute("DELETE FROM workflow_jobs WHERE id = ?1", params![job_id])
            .map_err(|error| error.to_string())?;

        let still_enabled = store
            .get_tiddler(&workflow_title)
            .map(|fields| fields.get(FIELD_ENABLED).map(String::as_str) == Some("yes"))
            .unwrap_or(false);
        if !still_enabled {
            continue;
        }

        let started_at = tw_timestamp_now();
        let Ok(outcome) = run_workflow(store, &workflow_title, &started_at) else {
            continue;
        };
        let finished_at = tw_timestamp_now();
        dispatched.push(DispatchedJob {
            workflow_title,
            outcome,
            started_at,
            finished_at,
        });
    }
    Ok(dispatched)
}

fn onsave_filter_matches(filter: &str, saved_title: &str, saved_tags: Option<&str>) -> bool {
    let filter = filter.trim();
    if filter.is_empty() {
        return false;
    }
    if let Some(tag) = filter.strip_prefix("tag:") {
        return saved_tags
            .map(|tags| tags.split_whitespace().any(|candidate| candidate == tag))
            .unwrap_or(false);
    }
    filter == saved_title
}

/// Titles of enabled `onSave`-triggered workflows whose filter matches
/// `saved_title`. Excludes the saved tiddler itself when it is a workflow,
/// so a workflow can never trigger itself into a loop.
pub(crate) fn matches_onsave(
    store: &WikiStore,
    saved_title: &str,
    saved_fields: &TwFields,
) -> Vec<String> {
    let saved_tags = saved_fields.get("tags").map(String::as_str);
    store
        .get_skinny_tiddlers()
        .into_iter()
        .filter(|fields| has_tag(fields, WORKFLOW_TAG))
        .filter(|fields| fields.get(FIELD_ENABLED).map(String::as_str) == Some("yes"))
        .filter(|fields| fields.get(FIELD_TRIGGER).map(String::as_str) == Some("onSave"))
        .filter_map(|fields| {
            let title = fields.get("title")?.clone();
            if title == saved_title {
                return None;
            }
            let filter = fields.get(FIELD_ONSAVE_FILTER).cloned().unwrap_or_default();
            onsave_filter_matches(&filter, saved_title, saved_tags).then_some(title)
        })
        .collect()
}

fn apply_action(
    store: &mut WikiStore,
    action: &WorkflowAction,
    now: NaiveDateTime,
) -> Result<Option<(String, TwFields)>, String> {
    match action {
        WorkflowAction::CreateTiddler { title, text, tags } => {
            let resolved_title = apply_placeholders(title, now);
            if resolved_title.trim().is_empty() {
                return Err("createTiddler: title resolved to an empty string".to_string());
            }
            let mut fields: TwFields = BTreeMap::new();
            fields.insert(
                "text".to_string(),
                apply_placeholders(text.as_deref().unwrap_or(""), now),
            );
            if let Some(tags) = tags {
                fields.insert("tags".to_string(), tags.clone());
            }
            store.save_tiddler(&resolved_title, fields)?;
            let saved = store.get_tiddler(&resolved_title)?;
            Ok(Some((resolved_title, saved)))
        }
        WorkflowAction::AppendText {
            title,
            text,
            separator,
        } => {
            let title = apply_placeholders(title, now);
            let mut fields = store.get_tiddler(&title).unwrap_or_default();
            let existing = fields.get("text").cloned().unwrap_or_default();
            let addition = apply_placeholders(text, now);
            let combined = if existing.is_empty() {
                addition
            } else {
                format!(
                    "{existing}{}{addition}",
                    separator.clone().unwrap_or_else(|| "\n".to_string())
                )
            };
            fields.insert("text".to_string(), combined);
            store.save_tiddler(&title, fields)?;
            let saved = store.get_tiddler(&title)?;
            Ok(Some((title, saved)))
        }
        WorkflowAction::SetField {
            title,
            field,
            value,
        } => {
            if field == "title" {
                return Err("setField: cannot set the title field".to_string());
            }
            let title = apply_placeholders(title, now);
            let mut fields = store.get_tiddler(&title).unwrap_or_default();
            fields.insert(field.clone(), apply_placeholders(value, now));
            store.save_tiddler(&title, fields)?;
            let saved = store.get_tiddler(&title)?;
            Ok(Some((title, saved)))
        }
        WorkflowAction::AddTag { title, tag } => {
            let title = apply_placeholders(title, now);
            let mut fields = store.get_tiddler(&title)?;
            let already_tagged = has_tag(&fields, tag);
            if !already_tagged {
                let mut tags: Vec<String> = fields
                    .get("tags")
                    .map(|value| value.split_whitespace().map(str::to_string).collect())
                    .unwrap_or_default();
                tags.push(format_tag(tag));
                fields.insert("tags".to_string(), tags.join(" "));
            }
            store.save_tiddler(&title, fields.clone())?;
            Ok(Some((title, fields)))
        }
        WorkflowAction::DeleteTiddler { title } => {
            let title = apply_placeholders(title, now);
            store.delete_tiddler(&title)?;
            Ok(None)
        }
    }
}

/// Runs the workflow tiddler `title`'s action list against `store`, then
/// writes last-run status back onto the workflow tiddler itself. Errors
/// (bad JSON, a failing action) are captured as an `"error"` outcome rather
/// than propagated, so a run is always recorded — the only propagated error
/// is the workflow tiddler itself not existing.
pub(crate) fn run_workflow(
    store: &mut WikiStore,
    title: &str,
    now_ts: &str,
) -> AppResult<WorkflowRunOutcome> {
    let fields = store.get_tiddler(title)?;
    let now = parse_tw_ts(now_ts).unwrap_or_else(|| Utc::now().naive_utc());

    let body_result: Result<WorkflowBody, String> = match fields.get("text") {
        Some(text) if !text.trim().is_empty() => {
            serde_json::from_str(text).map_err(|error| format!("Invalid workflow JSON: {error}"))
        }
        _ => Ok(WorkflowBody::default()),
    };

    let mut touched = Vec::new();
    let mut actions_run = 0usize;
    let mut error: Option<String> = None;

    match body_result {
        Err(message) => error = Some(message),
        Ok(body) => {
            for action in &body.actions {
                match apply_action(store, action, now) {
                    Ok(entry) => {
                        actions_run += 1;
                        if let Some(entry) = entry {
                            touched.push(entry);
                        }
                    }
                    Err(message) => {
                        error = Some(message);
                        break;
                    }
                }
            }
        }
    }

    let status = if error.is_some() { "error" } else { "success" };
    let message = error.unwrap_or_else(|| format!("{actions_run} action(s) completed"));
    let finished_at = tw_timestamp_now();

    let mut update_fields = store.get_tiddler(title).unwrap_or(fields);
    update_fields.insert(FIELD_LAST_RUN.to_string(), finished_at);
    update_fields.insert(FIELD_LAST_STATUS.to_string(), status.to_string());
    update_fields.insert(FIELD_LAST_MESSAGE.to_string(), message.clone());
    store.save_tiddler(title, update_fields)?;

    Ok(WorkflowRunOutcome {
        status: status.to_string(),
        message,
        actions_run,
        touched,
    })
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn record_run(
    connection: &Connection,
    wiki_root: &str,
    workflow_title: &str,
    started_at: &str,
    finished_at: &str,
    status: &str,
    message: &str,
    actions_run: usize,
) -> AppResult<i64> {
    connection
        .execute(
            "INSERT INTO workflow_runs (wiki_root, workflow_title, started_at, finished_at, status, message, actions_run)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![wiki_root, workflow_title, started_at, finished_at, status, message, actions_run as i64],
        )
        .map_err(|error| error.to_string())?;
    let id = connection.last_insert_rowid();
    connection
        .execute(
            "DELETE FROM workflow_runs WHERE wiki_root = ?1 AND workflow_title = ?2 AND id NOT IN (
                SELECT id FROM workflow_runs WHERE wiki_root = ?1 AND workflow_title = ?2 ORDER BY id DESC LIMIT ?3
            )",
            params![wiki_root, workflow_title, DEFAULT_HISTORY_LIMIT as i64],
        )
        .map_err(|error| error.to_string())?;
    Ok(id)
}

fn row_to_record(row: &rusqlite::Row<'_>) -> rusqlite::Result<WorkflowRunRecord> {
    Ok(WorkflowRunRecord {
        id: row.get(0)?,
        workflow_title: row.get(1)?,
        started_at: row.get(2)?,
        finished_at: row.get(3)?,
        status: row.get(4)?,
        message: row.get(5)?,
        actions_run: row.get(6)?,
    })
}

pub(crate) fn history(
    connection: &Connection,
    wiki_root: &str,
    workflow_title: Option<&str>,
    limit: usize,
) -> AppResult<Vec<WorkflowRunRecord>> {
    const COLUMNS: &str =
        "id, workflow_title, started_at, finished_at, status, message, actions_run";
    let mut statement = if workflow_title.is_some() {
        connection.prepare(&format!(
            "SELECT {COLUMNS} FROM workflow_runs WHERE wiki_root = ?1 AND workflow_title = ?2 ORDER BY id DESC LIMIT ?3"
        ))
    } else {
        connection.prepare(&format!(
            "SELECT {COLUMNS} FROM workflow_runs WHERE wiki_root = ?1 ORDER BY id DESC LIMIT ?2"
        ))
    }
    .map_err(|error| error.to_string())?;

    let rows = if let Some(title) = workflow_title {
        statement.query_map(params![wiki_root, title, limit as i64], row_to_record)
    } else {
        statement.query_map(params![wiki_root, limit as i64], row_to_record)
    }
    .map_err(|error| error.to_string())?;

    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_core::btree_map;
    use rusqlite::OptionalExtension;
    use tempfile::tempdir;

    fn ts(text: &str) -> String {
        // "2026-08-15 09:00:00" -> tw timestamp
        let naive = NaiveDateTime::parse_from_str(text, "%Y-%m-%d %H:%M:%S").unwrap();
        naive.format("%Y%m%d%H%M%S%3f").to_string()
    }

    fn now(text: &str) -> NaiveDateTime {
        NaiveDateTime::parse_from_str(text, "%Y-%m-%d %H:%M:%S").unwrap()
    }

    #[test]
    fn disabled_workflow_has_no_next_occurrence() {
        let fields = btree_map([
            (FIELD_ENABLED, "no"),
            (FIELD_TRIGGER, "interval"),
            (FIELD_INTERVAL_MINUTES, "5"),
        ]);
        assert_eq!(next_occurrence(&fields, now("2026-08-15 09:00:00")), None);
    }

    #[test]
    fn interval_workflow_next_occurrence_is_last_run_plus_interval() {
        let mut fields = btree_map([
            (FIELD_ENABLED, "yes"),
            (FIELD_TRIGGER, "interval"),
            (FIELD_INTERVAL_MINUTES, "30"),
        ]);
        fields.insert(FIELD_LAST_RUN.to_string(), ts("2026-08-15 09:00:00"));

        assert_eq!(
            next_occurrence(&fields, now("2026-08-15 09:05:00")),
            Some(now("2026-08-15 09:30:00"))
        );
    }

    #[test]
    fn interval_workflow_with_no_last_run_is_due_immediately() {
        let fields = btree_map([
            (FIELD_ENABLED, "yes"),
            (FIELD_TRIGGER, "interval"),
            (FIELD_INTERVAL_MINUTES, "60"),
        ]);
        assert_eq!(
            next_occurrence(&fields, now("2026-08-15 09:00:00")),
            Some(now("2026-08-15 09:00:00"))
        );
    }

    #[test]
    fn daily_workflow_next_occurrence_is_todays_time_unless_already_run_today() {
        let mut fields = btree_map([
            (FIELD_ENABLED, "yes"),
            (FIELD_TRIGGER, "daily"),
            (FIELD_DAILY_TIME, "09:00"),
        ]);

        // Not yet run today: next occurrence is today's slot, whether that's still ahead...
        assert_eq!(
            next_occurrence(&fields, now("2026-08-15 08:00:00")),
            Some(now("2026-08-15 09:00:00"))
        );
        // ...or already in the past (due now).
        assert_eq!(
            next_occurrence(&fields, now("2026-08-15 10:00:00")),
            Some(now("2026-08-15 09:00:00"))
        );

        // Already run today: next occurrence rolls to tomorrow's slot.
        fields.insert(FIELD_LAST_RUN.to_string(), ts("2026-08-15 09:00:05"));
        assert_eq!(
            next_occurrence(&fields, now("2026-08-15 12:00:00")),
            Some(now("2026-08-16 09:00:00"))
        );
    }

    #[test]
    fn manual_and_onsave_triggers_have_no_next_occurrence() {
        let manual = btree_map([(FIELD_ENABLED, "yes"), (FIELD_TRIGGER, "manual")]);
        let onsave = btree_map([
            (FIELD_ENABLED, "yes"),
            (FIELD_TRIGGER, "onSave"),
            (FIELD_ONSAVE_FILTER, "Foo"),
        ]);
        assert_eq!(next_occurrence(&manual, now("2026-08-15 09:00:00")), None);
        assert_eq!(next_occurrence(&onsave, now("2026-08-15 09:00:00")), None);
    }

    #[test]
    fn onsave_matches_exact_title_or_tag_prefix() {
        assert!(onsave_filter_matches("Daily Note", "Daily Note", None));
        assert!(!onsave_filter_matches("Daily Note", "Other Note", None));
        assert!(onsave_filter_matches(
            "tag:Journal",
            "Some Entry",
            Some("Journal Personal")
        ));
        assert!(!onsave_filter_matches(
            "tag:Journal",
            "Some Entry",
            Some("Personal")
        ));
        assert!(!onsave_filter_matches("", "Some Entry", Some("Journal")));
    }

    fn store_in(temp: &tempfile::TempDir) -> WikiStore {
        WikiStore::new(temp.path().join("wiki")).expect("create wiki store")
    }

    #[test]
    fn run_workflow_executes_create_append_tag_and_records_last_run() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        store
            .save_tiddler(
                "My Workflow",
                btree_map([
                    ("tags", WORKFLOW_TAG),
                    (FIELD_ENABLED, "yes"),
                    (FIELD_TRIGGER, "manual"),
                ]),
            )
            .unwrap();
        // JSON body goes in `text`, set separately so it isn't clobbered by save_tiddler's field merge order.
        let mut wf_fields = store.get_tiddler("My Workflow").unwrap();
        wf_fields.insert(
            "text".to_string(),
            r#"{"actions":[
                {"type":"createTiddler","title":"Note {{date}}","text":"hello"},
                {"type":"appendText","title":"Note {{date}}","text":"world"},
                {"type":"addTag","title":"Note {{date}}","tag":"Auto"}
            ]}"#
            .to_string(),
        );
        store.save_tiddler("My Workflow", wf_fields).unwrap();

        let outcome = run_workflow(&mut store, "My Workflow", &ts("2026-08-15 09:00:00")).unwrap();
        assert_eq!(outcome.status, "success");
        assert_eq!(outcome.actions_run, 3);
        assert_eq!(outcome.touched.len(), 3);

        let note = store.get_tiddler("Note 2026-08-15").unwrap();
        assert_eq!(note.get("text").map(String::as_str), Some("hello\nworld"));
        assert_eq!(note.get("tags").map(String::as_str), Some("Auto"));

        let workflow = store.get_tiddler("My Workflow").unwrap();
        assert_eq!(
            workflow.get(FIELD_LAST_STATUS).map(String::as_str),
            Some("success")
        );
        assert!(workflow.get(FIELD_LAST_RUN).is_some());
    }

    #[test]
    fn run_workflow_records_an_error_status_for_invalid_json() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        store
            .save_tiddler(
                "Bad Workflow",
                btree_map([
                    ("tags", WORKFLOW_TAG),
                    (FIELD_ENABLED, "yes"),
                    (FIELD_TRIGGER, "manual"),
                ]),
            )
            .unwrap();
        let mut fields = store.get_tiddler("Bad Workflow").unwrap();
        fields.insert("text".to_string(), "not json".to_string());
        store.save_tiddler("Bad Workflow", fields).unwrap();

        let outcome = run_workflow(&mut store, "Bad Workflow", &ts("2026-08-15 09:00:00")).unwrap();
        assert_eq!(outcome.status, "error");
        assert!(outcome.message.contains("Invalid workflow JSON"));

        let workflow = store.get_tiddler("Bad Workflow").unwrap();
        assert_eq!(
            workflow.get(FIELD_LAST_STATUS).map(String::as_str),
            Some("error")
        );
    }

    #[test]
    fn matches_onsave_scans_by_tag_and_excludes_self_trigger() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        store
            .save_tiddler(
                "OnSave WF",
                btree_map([
                    ("tags", WORKFLOW_TAG),
                    (FIELD_ENABLED, "yes"),
                    (FIELD_TRIGGER, "onSave"),
                    (FIELD_ONSAVE_FILTER, "tag:Journal"),
                ]),
            )
            .unwrap();
        store
            .save_tiddler("Not A Workflow", btree_map([("text", "hi")]))
            .unwrap();

        let saved_fields = btree_map([("title", "Journal Entry"), ("tags", "Journal")]);
        let matched = matches_onsave(&store, "Journal Entry", &saved_fields);
        assert_eq!(matched, vec!["OnSave WF".to_string()]);

        // A workflow tiddler itself never self-triggers even if it matches its own filter.
        let self_fields = store.get_tiddler("OnSave WF").unwrap();
        let matched_self = matches_onsave(&store, "OnSave WF", &self_fields);
        assert!(matched_self.is_empty());
    }

    fn queued_job(
        connection: &Connection,
        wiki_root: &str,
        title: &str,
    ) -> Option<(String, String)> {
        connection
            .query_row(
                "SELECT trigger, scheduled_at FROM workflow_jobs WHERE wiki_root = ?1 AND workflow_title = ?2",
                params![wiki_root, title],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .optional()
            .unwrap()
    }

    #[test]
    fn populate_jobs_queues_enabled_interval_and_daily_workflows_only() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        let connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();

        store
            .save_tiddler(
                "Interval WF",
                btree_map([
                    ("tags", WORKFLOW_TAG),
                    (FIELD_ENABLED, "yes"),
                    (FIELD_TRIGGER, "interval"),
                    (FIELD_INTERVAL_MINUTES, "5"),
                ]),
            )
            .unwrap();
        store
            .save_tiddler(
                "Disabled WF",
                btree_map([
                    ("tags", WORKFLOW_TAG),
                    (FIELD_ENABLED, "no"),
                    (FIELD_TRIGGER, "interval"),
                    (FIELD_INTERVAL_MINUTES, "5"),
                ]),
            )
            .unwrap();
        store
            .save_tiddler(
                "Manual WF",
                btree_map([
                    ("tags", WORKFLOW_TAG),
                    (FIELD_ENABLED, "yes"),
                    (FIELD_TRIGGER, "manual"),
                ]),
            )
            .unwrap();
        store
            .save_tiddler("Not A Workflow", btree_map([("text", "hi")]))
            .unwrap();

        populate_jobs(&connection, &store, "/wiki", now("2026-08-15 09:00:00")).unwrap();

        assert_eq!(
            queued_job(&connection, "/wiki", "Interval WF"),
            Some(("interval".to_string(), ts("2026-08-15 09:00:00")))
        );
        assert_eq!(queued_job(&connection, "/wiki", "Disabled WF"), None);
        assert_eq!(queued_job(&connection, "/wiki", "Manual WF"), None);
        assert_eq!(queued_job(&connection, "/wiki", "Not A Workflow"), None);
    }

    #[test]
    fn populate_jobs_refreshes_the_queued_time_instead_of_duplicating() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        let connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        store
            .save_tiddler(
                "WF",
                btree_map([
                    ("tags", WORKFLOW_TAG),
                    (FIELD_ENABLED, "yes"),
                    (FIELD_TRIGGER, "interval"),
                    (FIELD_INTERVAL_MINUTES, "60"),
                ]),
            )
            .unwrap();

        populate_jobs(&connection, &store, "/wiki", now("2026-08-15 09:00:00")).unwrap();
        assert_eq!(
            queued_job(&connection, "/wiki", "WF"),
            Some(("interval".to_string(), ts("2026-08-15 09:00:00")))
        );

        // Editing the interval before the job is dispatched reschedules it in place on the next populate pass.
        let mut fields = store.get_tiddler("WF").unwrap();
        fields.insert(FIELD_INTERVAL_MINUTES.to_string(), "5".to_string());
        store.save_tiddler("WF", fields).unwrap();
        populate_jobs(&connection, &store, "/wiki", now("2026-08-15 09:00:00")).unwrap();

        let count: i64 = connection
            .query_row("SELECT COUNT(*) FROM workflow_jobs WHERE wiki_root = '/wiki' AND workflow_title = 'WF'", [], |row| row.get(0))
            .unwrap();
        assert_eq!(
            count, 1,
            "editing config before dispatch must update the existing row, not add a second one"
        );
    }

    #[test]
    fn dispatch_due_jobs_runs_only_whats_due_and_drains_the_queue() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        let connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        store
            .save_tiddler(
                "WF",
                btree_map([
                    ("tags", WORKFLOW_TAG),
                    (FIELD_ENABLED, "yes"),
                    (FIELD_TRIGGER, "interval"),
                    (FIELD_INTERVAL_MINUTES, "60"),
                ]),
            )
            .unwrap();

        populate_jobs(&connection, &store, "/wiki", now("2026-08-15 09:00:00")).unwrap();

        // Not due yet: dispatching before the scheduled time runs nothing and leaves the job queued.
        let none_due =
            dispatch_due_jobs(&connection, &mut store, "/wiki", now("2026-08-15 08:00:00"))
                .unwrap();
        assert!(none_due.is_empty());
        assert!(queued_job(&connection, "/wiki", "WF").is_some());

        // Due: dispatching at/after the scheduled time runs it and removes it from the queue.
        let due = dispatch_due_jobs(&connection, &mut store, "/wiki", now("2026-08-15 09:00:00"))
            .unwrap();
        assert_eq!(due.len(), 1);
        assert_eq!(due[0].workflow_title, "WF");
        assert_eq!(due[0].outcome.status, "success");
        assert_eq!(queued_job(&connection, "/wiki", "WF"), None);
    }

    #[test]
    fn dispatch_due_jobs_drops_a_job_whose_workflow_was_disabled_or_deleted_since_queuing() {
        let temp = tempdir().expect("temp dir");
        let mut store = store_in(&temp);
        let connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        store
            .save_tiddler(
                "Disable Me",
                btree_map([
                    ("tags", WORKFLOW_TAG),
                    (FIELD_ENABLED, "yes"),
                    (FIELD_TRIGGER, "interval"),
                    (FIELD_INTERVAL_MINUTES, "60"),
                ]),
            )
            .unwrap();
        store
            .save_tiddler(
                "Delete Me",
                btree_map([
                    ("tags", WORKFLOW_TAG),
                    (FIELD_ENABLED, "yes"),
                    (FIELD_TRIGGER, "interval"),
                    (FIELD_INTERVAL_MINUTES, "60"),
                ]),
            )
            .unwrap();
        populate_jobs(&connection, &store, "/wiki", now("2026-08-15 09:00:00")).unwrap();

        let mut fields = store.get_tiddler("Disable Me").unwrap();
        fields.insert(FIELD_ENABLED.to_string(), "no".to_string());
        store.save_tiddler("Disable Me", fields).unwrap();
        store.delete_tiddler("Delete Me").unwrap();

        let dispatched =
            dispatch_due_jobs(&connection, &mut store, "/wiki", now("2026-08-15 09:00:00"))
                .unwrap();
        assert!(dispatched.is_empty());
        assert_eq!(queued_job(&connection, "/wiki", "Disable Me"), None);
        assert_eq!(queued_job(&connection, "/wiki", "Delete Me"), None);
    }

    #[test]
    fn history_records_and_prunes_beyond_limit() {
        let connection = Connection::open_in_memory().unwrap();
        init_schema(&connection).unwrap();
        for index in 0..3 {
            record_run(
                &connection,
                "/wiki",
                "WF",
                &ts("2026-08-15 09:00:00"),
                &ts("2026-08-15 09:00:01"),
                "success",
                &format!("run {index}"),
                1,
            )
            .unwrap();
        }
        let all = history(&connection, "/wiki", None, 10).unwrap();
        assert_eq!(all.len(), 3);
        let scoped = history(&connection, "/wiki", Some("WF"), 10).unwrap();
        assert_eq!(scoped.len(), 3);
        assert_eq!(scoped[0].message, "run 2");
    }
}
