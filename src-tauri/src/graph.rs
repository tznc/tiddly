use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::ops::Range;
use std::sync::LazyLock;

use regex_lite::Regex;
use rusqlite::{params, Connection, OptionalExtension, Params};
use serde::Serialize;

use crate::app_core::{indexable_text, org_link_aliases, org_words, ORG_TYPE};
use crate::sync::store::atomic;
use crate::TwFields;

const GRAPH_SCHEMA_VERSION: i64 = 1;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphNode {
    pub id: String,
    pub title: String,
    pub node_type: String,
    pub degree: usize,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphEdge {
    pub source: String,
    pub target: String,
    pub relation: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphNetworkResponse {
    pub nodes: Vec<GraphNode>,
    pub edges: Vec<GraphEdge>,
    pub stats: GraphStats,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphStats {
    pub node_count: usize,
    pub edge_count: usize,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphNodeDetailResponse {
    pub title: String,
    pub tags: Vec<String>,
    pub outgoing: Vec<String>,
    pub backlinks: Vec<GraphBacklink>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphBacklink {
    pub title: String,
    pub snippet: String,
}

#[derive(Clone, Debug)]
pub struct GraphIndexStatus {
    pub ready: bool,
    pub node_count: usize,
    pub edge_count: usize,
    pub last_indexed_at: String,
    pub mode: String,
    pub version: i64,
}

pub fn init_schema(connection: &Connection) -> Result<(), String> {
    connection
        .execute_batch(
            "
            CREATE TABLE IF NOT EXISTS graph_nodes (
                wiki_root TEXT NOT NULL,
                title TEXT NOT NULL,
                node_type TEXT NOT NULL,
                PRIMARY KEY (wiki_root, title)
            );
            CREATE TABLE IF NOT EXISTS graph_edges (
                wiki_root TEXT NOT NULL,
                source_title TEXT NOT NULL,
                target_title TEXT NOT NULL,
                relation_type TEXT NOT NULL,
                PRIMARY KEY (wiki_root, source_title, target_title, relation_type)
            );
            CREATE TABLE IF NOT EXISTS graph_aliases (
                wiki_root TEXT NOT NULL,
                alias TEXT NOT NULL,
                title TEXT NOT NULL,
                PRIMARY KEY (wiki_root, alias)
            );
            CREATE TABLE IF NOT EXISTS graph_meta (
                wiki_root TEXT PRIMARY KEY,
                last_indexed_at TEXT NOT NULL,
                mode TEXT NOT NULL,
                version INTEGER NOT NULL
            );
            ",
        )
        .map_err(|error| error.to_string())
}

/// Runs a statement that a loop repeats, compiling its SQL once.
fn execute_cached(connection: &Connection, sql: &str, params: impl Params) -> Result<(), String> {
    connection
        .prepare_cached(sql)
        .and_then(|mut statement| statement.execute(params))
        .map(|_| ())
        .map_err(|error| error.to_string())
}

pub fn full_reindex(
    connection: &Connection,
    wiki_root: &str,
    notes: &[(String, TwFields)],
    now: &str,
    mode: &str,
) -> Result<(), String> {
    let tx = connection
        .unchecked_transaction()
        .map_err(|error| error.to_string())?;
    tx.execute(
        "DELETE FROM graph_edges WHERE wiki_root = ?1",
        params![wiki_root],
    )
    .map_err(|error| error.to_string())?;
    tx.execute(
        "DELETE FROM graph_nodes WHERE wiki_root = ?1",
        params![wiki_root],
    )
    .map_err(|error| error.to_string())?;
    tx.execute(
        "DELETE FROM graph_aliases WHERE wiki_root = ?1",
        params![wiki_root],
    )
    .map_err(|error| error.to_string())?;

    let mut docs: BTreeMap<&str, (Vec<String>, HashSet<String>)> = BTreeMap::new();
    for (title, fields) in notes {
        if !is_user_note(title, fields) {
            continue;
        }
        insert_aliases(&tx, wiki_root, title, fields)?;
        insert_card_edge(&tx, wiki_root, title, fields)?;
        docs.insert(
            title,
            (
                parse_tag_list(fields.get("tags")),
                extract_bracket_links(&indexable_text(fields)),
            ),
        );
    }

    for title in docs.keys() {
        execute_cached(
            &tx,
            "INSERT INTO graph_nodes (wiki_root, title, node_type) VALUES (?1, ?2, 'note')",
            params![wiki_root, title],
        )?;
    }

    for (title, (tags, links)) in &docs {
        for tag in tags {
            execute_cached(
                &tx,
                "INSERT OR IGNORE INTO graph_edges (wiki_root, source_title, target_title, relation_type) VALUES (?1, ?2, ?3, 'tag')",
                params![wiki_root, title, tag],
            )?;
        }
        for linked in links {
            let linked = &resolve_alias(&tx, wiki_root, linked)?;
            if docs.contains_key(linked.as_str()) {
                execute_cached(
                    &tx,
                    "INSERT OR IGNORE INTO graph_edges (wiki_root, source_title, target_title, relation_type) VALUES (?1, ?2, ?3, 'wikilink')",
                    params![wiki_root, title, linked],
                )?;
            }
        }
    }

    write_meta(&tx, wiki_root, now, mode)?;
    tx.commit().map_err(|error| error.to_string())
}

pub fn incremental_upsert(
    connection: &Connection,
    wiki_root: &str,
    title: &str,
    fields: &TwFields,
    now: &str,
) -> Result<(), String> {
    // A savepoint inside a caller's transaction, as an import opens.
    atomic(connection, |tx| {
        tx.execute(
            "DELETE FROM graph_edges WHERE wiki_root = ?1 AND source_title = ?2",
            params![wiki_root, title],
        )
        .map_err(|error| error.to_string())?;
        tx.execute(
            "DELETE FROM graph_nodes WHERE wiki_root = ?1 AND title = ?2",
            params![wiki_root, title],
        )
        .map_err(|error| error.to_string())?;
        tx.execute(
            "DELETE FROM graph_aliases WHERE wiki_root = ?1 AND title = ?2",
            params![wiki_root, title],
        )
        .map_err(|error| error.to_string())?;

        if is_user_note(title, fields) {
            insert_aliases(tx, wiki_root, title, fields)?;
            tx.execute(
                "INSERT INTO graph_nodes (wiki_root, title, node_type) VALUES (?1, ?2, 'note')",
                params![wiki_root, title],
            )
            .map_err(|error| error.to_string())?;

            insert_card_edge(tx, wiki_root, title, fields)?;
            for tag in parse_tag_list(fields.get("tags")) {
                tx.execute(
                "INSERT OR IGNORE INTO graph_edges (wiki_root, source_title, target_title, relation_type) VALUES (?1, ?2, ?3, 'tag')",
                params![wiki_root, title, tag],
            )
            .map_err(|error| error.to_string())?;
            }

            for linked in extract_bracket_links(&indexable_text(fields)) {
                let linked = resolve_alias(tx, wiki_root, &linked)?;
                let target_exists: bool = tx
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM graph_nodes WHERE wiki_root = ?1 AND title = ?2)",
                    params![wiki_root, linked],
                    |row| row.get(0),
                )
                .map_err(|error| error.to_string())?;
                if target_exists {
                    tx.execute(
                    "INSERT OR IGNORE INTO graph_edges (wiki_root, source_title, target_title, relation_type) VALUES (?1, ?2, ?3, 'wikilink')",
                    params![wiki_root, title, linked],
                )
                .map_err(|error| error.to_string())?;
                }
            }
        }

        write_meta(tx, wiki_root, now, "incremental")
    })
}

pub fn incremental_delete(
    connection: &Connection,
    wiki_root: &str,
    title: &str,
    now: &str,
) -> Result<(), String> {
    let tx = connection
        .unchecked_transaction()
        .map_err(|error| error.to_string())?;
    tx.execute(
        "DELETE FROM graph_edges WHERE wiki_root = ?1 AND (source_title = ?2 OR target_title = ?2)",
        params![wiki_root, title],
    )
    .map_err(|error| error.to_string())?;
    tx.execute(
        "DELETE FROM graph_aliases WHERE wiki_root = ?1 AND title = ?2",
        params![wiki_root, title],
    )
    .map_err(|error| error.to_string())?;
    tx.execute(
        "DELETE FROM graph_nodes WHERE wiki_root = ?1 AND title = ?2",
        params![wiki_root, title],
    )
    .map_err(|error| error.to_string())?;
    write_meta(&tx, wiki_root, now, "incremental")?;
    tx.commit().map_err(|error| error.to_string())
}

pub fn status(connection: &Connection, wiki_root: &str) -> Result<GraphIndexStatus, String> {
    let row = connection.query_row(
        "SELECT last_indexed_at, mode, version FROM graph_meta WHERE wiki_root = ?1",
        params![wiki_root],
        |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
            ))
        },
    );

    let node_count: usize = connection
        .query_row(
            "SELECT COUNT(*) FROM graph_nodes WHERE wiki_root = ?1",
            params![wiki_root],
            |row| row.get(0),
        )
        .map_err(|error| error.to_string())?;
    let edge_count: usize = connection
        .query_row(
            "SELECT COUNT(*) FROM graph_edges WHERE wiki_root = ?1",
            params![wiki_root],
            |row| row.get(0),
        )
        .map_err(|error| error.to_string())?;

    match row {
        Ok((last_indexed_at, mode, version)) => Ok(GraphIndexStatus {
            ready: true,
            node_count,
            edge_count,
            last_indexed_at,
            mode,
            version,
        }),
        Err(_) => Ok(GraphIndexStatus {
            ready: false,
            node_count,
            edge_count,
            last_indexed_at: "".to_string(),
            mode: "".to_string(),
            version: GRAPH_SCHEMA_VERSION,
        }),
    }
}

/// Every node with its degree: the edges that touch it, a self link once.
/// Degrees are counted in one pass, because no index finds an edge by `source OR target`.
const NODES_SQL: &str = "
    WITH degrees AS (
        SELECT title, COUNT(*) AS degree
        FROM (
            SELECT source_title AS title FROM graph_edges WHERE wiki_root = ?1
            UNION ALL
            SELECT target_title FROM graph_edges
            WHERE wiki_root = ?1 AND target_title <> source_title
        )
        GROUP BY title
    )
    SELECT n.title, n.node_type, COALESCE(d.degree, 0)
    FROM graph_nodes n
    LEFT JOIN degrees d ON d.title = n.title
    WHERE n.wiki_root = ?1
    ORDER BY n.title ASC
";

pub fn network(connection: &Connection, wiki_root: &str) -> Result<GraphNetworkResponse, String> {
    let mut nodes_stmt = connection
        .prepare(NODES_SQL)
        .map_err(|error| error.to_string())?;

    let nodes = nodes_stmt
        .query_map(params![wiki_root], |row| {
            Ok(GraphNode {
                id: row.get(0)?,
                title: row.get(0)?,
                node_type: row.get(1)?,
                degree: row.get(2)?,
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;

    let mut edges_stmt = connection
        .prepare(
            "
            SELECT source_title, target_title, relation_type
            FROM graph_edges
            WHERE wiki_root = ?1
            ORDER BY source_title, target_title, relation_type
            ",
        )
        .map_err(|error| error.to_string())?;

    let edges = edges_stmt
        .query_map(params![wiki_root], |row| {
            Ok(GraphEdge {
                source: row.get(0)?,
                target: row.get(1)?,
                relation: row.get(2)?,
            })
        })
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;

    Ok(GraphNetworkResponse {
        stats: GraphStats {
            node_count: nodes.len(),
            edge_count: edges.len(),
        },
        nodes,
        edges,
    })
}

pub fn node_detail(
    connection: &Connection,
    wiki_root: &str,
    title: &str,
    notes: &[(String, TwFields)],
) -> Result<GraphNodeDetailResponse, String> {
    let text_by_title: BTreeMap<&str, String> = notes
        .iter()
        .map(|(note_title, fields)| (note_title.as_str(), indexable_text(fields)))
        .collect();

    let mut tags_stmt = connection
        .prepare(
            "SELECT target_title FROM graph_edges WHERE wiki_root = ?1 AND source_title = ?2 AND relation_type = 'tag' ORDER BY target_title",
        )
        .map_err(|error| error.to_string())?;
    let tags = tags_stmt
        .query_map(params![wiki_root, title], |row| row.get::<_, String>(0))
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;

    let mut outgoing_stmt = connection
        .prepare(
            "SELECT target_title FROM graph_edges WHERE wiki_root = ?1 AND source_title = ?2 AND relation_type = 'wikilink' ORDER BY target_title",
        )
        .map_err(|error| error.to_string())?;
    let outgoing = outgoing_stmt
        .query_map(params![wiki_root, title], |row| row.get::<_, String>(0))
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;

    let mut backlinks_stmt = connection
        .prepare(
            "SELECT source_title FROM graph_edges WHERE wiki_root = ?1 AND target_title = ?2 AND relation_type = 'wikilink' ORDER BY source_title",
        )
        .map_err(|error| error.to_string())?;
    let backlink_titles = backlinks_stmt
        .query_map(params![wiki_root, title], |row| row.get::<_, String>(0))
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;

    let mut aliases_stmt = connection
        .prepare("SELECT alias FROM graph_aliases WHERE wiki_root = ?1 AND title = ?2")
        .map_err(|error| error.to_string())?;
    let aliases = aliases_stmt
        .query_map(params![wiki_root, title], |row| row.get::<_, String>(0))
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    let org_titles: BTreeSet<&str> = notes
        .iter()
        .filter(|(_, fields)| fields.get("type").map(String::as_str) == Some(ORG_TYPE))
        .map(|(note_title, _)| note_title.as_str())
        .collect();
    let states = text_by_title
        .get("$:/config/tiddly-org/todo-keywords")
        .map_or("", String::as_str);

    let backlinks = backlink_titles
        .into_iter()
        .map(|backlink_title| {
            let text = text_by_title
                .get(backlink_title.as_str())
                .map(String::as_str)
                .unwrap_or_default();
            GraphBacklink {
                snippet: if org_titles.contains(backlink_title.as_str()) {
                    org_backlink_snippet(text, title, &aliases, states)
                } else {
                    build_backlink_snippet(text, title)
                },
                title: backlink_title,
            }
        })
        .collect();

    Ok(GraphNodeDetailResponse {
        title: title.to_string(),
        tags,
        outgoing,
        backlinks,
    })
}

fn write_meta(
    connection: &Connection,
    wiki_root: &str,
    now: &str,
    mode: &str,
) -> Result<(), String> {
    connection
        .execute(
            "
            INSERT INTO graph_meta (wiki_root, last_indexed_at, mode, version)
            VALUES (?1, ?2, ?3, ?4)
            ON CONFLICT(wiki_root) DO UPDATE SET
                last_indexed_at = excluded.last_indexed_at,
                mode = excluded.mode,
                version = excluded.version
            ",
            params![wiki_root, now, mode, GRAPH_SCHEMA_VERSION],
        )
        .map(|_| ())
        .map_err(|error| error.to_string())
}

/// Records the `id:`/`denote:` link targets an Org note answers to.
fn insert_aliases(
    connection: &Connection,
    wiki_root: &str,
    title: &str,
    fields: &TwFields,
) -> Result<(), String> {
    for (alias, _) in org_link_aliases(title, fields) {
        connection
            .execute(
                "INSERT OR IGNORE INTO graph_aliases (wiki_root, alias, title) VALUES (?1, ?2, ?3)",
                params![wiki_root, alias, title],
            )
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// Joins a card of a tree to its parent, which can be saved after the card.
fn insert_card_edge(
    connection: &Connection,
    wiki_root: &str,
    title: &str,
    fields: &TwFields,
) -> Result<(), String> {
    let field = |name: &str| fields.get(name).filter(|value| !value.is_empty());
    if let (Some(_), Some(parent)) = (field("tree-root"), field("tree-parent")) {
        connection
            .execute(
                "INSERT OR IGNORE INTO graph_edges (wiki_root, source_title, target_title, relation_type) VALUES (?1, ?2, ?3, 'card')",
                params![wiki_root, title, parent],
            )
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// The note an `id:`/`denote:` link points at; any other link is a title already.
fn resolve_alias(connection: &Connection, wiki_root: &str, link: &str) -> Result<String, String> {
    let owner = connection
        .prepare_cached("SELECT title FROM graph_aliases WHERE wiki_root = ?1 AND alias = ?2")
        .and_then(|mut query| {
            query
                .query_row(params![wiki_root, link], |row| row.get::<_, String>(0))
                .optional()
        })
        .map_err(|error| error.to_string())?;
    Ok(owner.unwrap_or_else(|| link.to_string()))
}

fn is_user_note(title: &str, fields: &TwFields) -> bool {
    if title.starts_with("$:/") {
        return false;
    }
    fields.get("draft.of").is_none()
}

fn parse_tag_list(value: Option<&String>) -> Vec<String> {
    value
        .map(|raw| {
            raw.split_whitespace()
                .filter(|tag| !tag.is_empty() && !tag.starts_with("$:/"))
                .map(ToOwned::to_owned)
                .collect()
        })
        .unwrap_or_default()
}

fn extract_bracket_links(text: &str) -> HashSet<String> {
    let mut links = HashSet::new();
    // Link addresses come out first, so nothing in them is read again as a link or a tag.
    let text = cut_targets(text, "<$link", widget_target, &mut links);
    let text = cut_targets(&text, "](", markdown_target, &mut links);
    let mut rest = text.as_str();
    while let Some(start) = rest.find("[[") {
        let after = &rest[start + 2..];
        let Some(end) = after.find("]]") else {
            break;
        };
        let raw = after[..end].trim();
        // Obsidian aliases (`[[Target|Alias]]`) and heading anchors
        // (`[[Target#Heading]]`) put the resolvable tiddler title first;
        // truncate at whichever of `|`/`#` appears first so the link
        // resolves against the base title instead of the literal string.
        // Org links put a description after `][`: `[[id:…][the roses]]`.
        let cut = raw
            .find(['|', '#'])
            .unwrap_or(raw.len())
            .min(raw.find("][").unwrap_or(raw.len()));
        let target = raw[..cut].trim();
        if !target.is_empty() {
            links.insert(target.to_string());
        }
        rest = &after[end + 2..];
    }
    links.extend(extract_hashtag_links(&text));
    links
}

/// How far a reader got, and the target it found with the bytes that spell it.
type Target = (usize, Option<(Range<usize>, String)>);

/// The targets that `read` finds after each `marker`, with the bytes that spell
/// them. The search goes on where `read` stopped.
fn find_targets(text: &str, marker: &str, read: fn(&str) -> Target) -> Vec<(Range<usize>, String)> {
    let mut targets = Vec::new();
    let mut from = 0;
    while let Some(found) = text[from..].find(marker) {
        let at = from + found;
        let after = at + marker.len();
        // `\](` is Markdown for the characters themselves.
        let slashes = text[..at].bytes().rev().take_while(|&b| b == b'\\').count();
        if marker.starts_with(']') && slashes % 2 == 1 {
            from = after;
            continue;
        }
        let (read_to, target) = read(&text[after..]);
        from = after + read_to;
        if let Some((span, title)) = target {
            targets.push((after + span.start..after + span.end, title));
        }
    }
    targets
}

/// Adds the targets to `links`, and returns the text without them.
fn cut_targets(
    text: &str,
    marker: &str,
    read: fn(&str) -> Target,
    links: &mut HashSet<String>,
) -> String {
    let mut kept = String::with_capacity(text.len());
    let mut copied = 0;
    for (span, title) in find_targets(text, marker, read) {
        kept.push_str(&text[copied..span.start]);
        kept.push(' ');
        copied = span.end;
        if !title.is_empty() {
            links.insert(title);
        }
    }
    kept.push_str(&text[copied..]);
    kept
}

/// The length of a macro, reference, filter or backtick value, none of which is a
/// literal title: `None` for another value, `Some(None)` for one that does not end.
fn computed_len(value: &str) -> Option<Option<usize>> {
    // The limit keeps many unclosed values cheap.
    let value = &value[..value.floor_char_boundary(1000)];
    let ends = |text: &str, open: &str, close: &str| {
        Some(open.len() + text[open.len()..].find(close)? + close.len())
    };
    let pairs = [("{{{", "}}}"), ("{{", "}}"), ("```", "```"), ("`", "`")];
    if let Some((open, close)) = pairs.iter().find(|(open, _)| value.starts_with(open)) {
        return Some(ends(value, open, close));
    }
    let mut rest = value.strip_prefix("<<")?;
    while !rest.starts_with(">>") {
        // A quoted macro parameter can hold `>>`.
        let quotes = [("\"\"\"", "\"\"\""), ("\"", "\""), ("'", "'"), ("[[", "]]")];
        let step = match quotes.iter().find(|(open, _)| rest.starts_with(open)) {
            Some((open, close)) => ends(rest, open, close),
            // The next widget ends the search too.
            None if rest.starts_with("<$") => None,
            None => rest.chars().next().map(char::len_utf8),
        };
        let Some(step) = step else {
            return Some(None);
        };
        rest = &rest[step..];
    }
    Some(Some(value.len() - rest.len() + 2))
}

/// The literal `to` attribute of a `<$link` widget, read from just after the name.
fn widget_target(text: &str) -> Target {
    let ends_name = |c: char| c.is_whitespace() || "=/<>\"'".contains(c);
    let mut at = 0;
    loop {
        let rest = text[at..].trim_start();
        // An attribute needs a space before it.
        if rest.len() == text.len() - at {
            return (at, None);
        }
        at = text.len() - rest.len();
        let name = &rest[..rest.find(ends_name).unwrap_or(rest.len())];
        if name.is_empty() {
            return (at, None);
        }
        at += name.len();
        let Some(value) = text[at..].trim_start().strip_prefix('=') else {
            continue;
        };
        let value = value.trim_start();
        at = text.len() - value.len();
        if let Some(len) = computed_len(value) {
            let Some(len) = len else {
                return (at, None);
            };
            at += len;
            continue;
        }
        let quote = ["\"\"\"", "\"", "'", "[["]
            .into_iter()
            .find(|quote| value.starts_with(quote))
            .unwrap_or("");
        let body = &value[quote.len()..];
        let end = if quote.is_empty() {
            let end = body.find(|c: char| c.is_whitespace() || c == '<' || c == '>');
            let end = end.unwrap_or(body.len());
            end - usize::from(body[..end].ends_with('/'))
        } else {
            let end = if quote == "[[" {
                // The next `[[` ends the search too, so that unclosed ones stay cheap.
                body.as_bytes()
                    .windows(2)
                    .position(|pair| pair == b"]]" || pair == b"[[")
                    .filter(|&end| body[end..].starts_with("]]"))
            } else {
                body.find(quote)
            };
            let Some(end) = end else {
                return (at, None);
            };
            end
        };
        let start = at + quote.len();
        at = start + end + quote.len();
        if name == "to" {
            return (at, Some((start..start + end, body[..end].to_string())));
        }
    }
}

/// The `#Title` address of a Markdown link, read from just after `](`. Other
/// addresses name no note, and are cut out unless they hold a `[[`.
fn markdown_target(text: &str) -> Target {
    let angled = text.starts_with('<');
    let mut depth = 0usize;
    let mut escaped = false;
    let mut end = None;
    let mut stop = text.len();
    for (at, c) in text.char_indices().skip(usize::from(angled)) {
        if c == '\n' || (!angled && c.is_whitespace()) {
            stop = at;
            break;
        }
        if std::mem::take(&mut escaped) {
            continue;
        }
        match c {
            '\\' => escaped = true,
            '>' if angled => {
                end = Some(at + 1);
                break;
            }
            '<' if angled => {
                stop = at;
                break;
            }
            '(' if !angled => depth += 1,
            ')' if !angled && depth == 0 => {
                end = Some(at);
                break;
            }
            ')' if !angled => depth -= 1,
            _ => {}
        }
    }
    // A bare address may end at a space, before a tooltip.
    let Some(end) = end.or((!angled && depth == 0 && stop < text.len()).then_some(stop)) else {
        return (stop, None);
    };
    let tail = text[end..].trim_start_matches([' ', '\t']);
    let mut read_to = text.len() - tail.len();
    if !tail.starts_with(')') {
        let Some(quote) = tail.chars().next().filter(|&c| c == '"' || c == '\'') else {
            return (read_to, None);
        };
        let mut escaped = false;
        let close = tail.char_indices().skip(1).find(|&(_, c)| {
            let skipped = escaped;
            escaped = !skipped && c == '\\';
            c == '\n' || (!skipped && c == quote)
        });
        let Some((close, _)) = close else {
            return (text.len(), None);
        };
        read_to += close;
        if !tail[close + 1..].trim_start().starts_with(')') {
            return (read_to, None);
        }
    }
    let address = if angled {
        &text[1..end - 1]
    } else {
        &text[..end]
    };
    // Logseq's page alias `[alias]([[Page]])`: leave the wikilink for its reader.
    if !address.starts_with('#') && address.contains("[[") {
        return (read_to, None);
    }
    let title = address.strip_prefix('#').map(|title| {
        let title = unescape_markdown(title);
        percent_decode(&title).unwrap_or(title)
    });
    (read_to, Some((0..end, title.unwrap_or_default())))
}

/// Drops the backslash before ASCII punctuation.
fn unescape_markdown(text: &str) -> String {
    let mut plain = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c != '\\' || !chars.peek().is_some_and(char::is_ascii_punctuation) {
            plain.push(c);
        } else {
            plain.extend(chars.next());
        }
    }
    plain
}

/// `%20` and the like, as TiddlyWiki reads them. `None` when one is not valid,
/// and then the address is the title as written.
fn percent_decode(text: &str) -> Option<String> {
    let mut parts = text.split('%');
    let mut bytes = parts.next()?.as_bytes().to_vec();
    for part in parts {
        let hex = part.get(..2)?;
        if !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        bytes.push(u8::from_str_radix(hex, 16).ok()?);
        bytes.extend_from_slice(&part.as_bytes()[2..]);
    }
    String::from_utf8(bytes).ok()
}

/// Logseq/Obsidian inline tags (`#tag`, `#[[multi word tag]]`) resolve as
/// page references, same as `[[links]]`. Only triggers when `#` isn't
/// preceded by a word character (so `example.com#section` URL fragments are
/// left alone) and is immediately followed by a word character or `[[` (so
/// Markdown ATX headings like `# Heading` are never mistaken for tags).
fn extract_hashtag_links(text: &str) -> HashSet<String> {
    let mut links = HashSet::new();
    let chars: Vec<char> = text.chars().collect();
    let mut i = 0;
    // Where the last `]]` starts, so that an unclosed `#[[` does not scan to the end.
    let last_close = chars.windows(2).rposition(|window| window == [']', ']']);
    while i < chars.len() {
        if chars[i] != '#' {
            i += 1;
            continue;
        }
        let preceded_by_word_char =
            i > 0 && (chars[i - 1].is_alphanumeric() || chars[i - 1] == '_');
        if preceded_by_word_char {
            i += 1;
            continue;
        }
        if chars.get(i + 1..i + 3) == Some(&['[', '[']) && last_close >= Some(i + 3) {
            if let Some(end_offset) = chars[i + 3..]
                .windows(2)
                .position(|window| window == [']', ']'])
            {
                let tag: String = chars[i + 3..i + 3 + end_offset].iter().collect();
                let tag = tag.trim();
                if !tag.is_empty() {
                    links.insert(tag.to_string());
                }
                i += 3 + end_offset + 2;
                continue;
            }
        }
        let mut j = i + 1;
        while j < chars.len()
            && (chars[j].is_alphanumeric() || chars[j] == '_' || chars[j] == '-' || chars[j] == '/')
        {
            j += 1;
        }
        if j > i + 1 {
            links.insert(chars[i + 1..j].iter().collect());
        }
        i = j.max(i + 1);
    }
    links
}

/// The words of wikitext or Markdown on one line, without the marks. The same marks as
/// `toPlainSnippet` in `src/wiki/plugins/lib/snippet.ts`.
fn plain_words(text: &str) -> String {
    static RULES: LazyLock<Vec<(Regex, &str)>> = LazyLock::new(|| {
        [
            (r"\\([\[\]])", "$1"),
            (
                r"(?s)<!--.*?-->|\{\{\{.*?\}\}\}|\{\{[^}]*\}\}|<<[^<>]*>>",
                " ",
            ),
            (r"\[img[^\[\]]*\[[^\]]*\]\]", " "),
            (
                r#"!?\[((?:\\.|[^\[\]])*)\]\((?:[^()\s]|\([^()\s]*\))*(?:\s+"[^"]*")?\)"#,
                "$1",
            ),
            (r"\[ext\[([^|\]]*)(?:\|[^\]]*)?\]\]", "$1"),
            (r"\[\[([^\[\]|]+)(?:\|[^\[\]]*)?\]\]", "$1"),
            (
                r#"</?\$?[A-Za-z][\w.$-]*(?:[\s/](?:"[^"]*"|'[^']*'|[^<>"'])*)?>"#,
                " ",
            ),
            (
                r"(?m)^[ \t]*(?:\\\w.*|```.*|(?:-{3,}|\*{3,}|_{3,})[ \t]*|<<<.*)$",
                " ",
            ),
            (
                r"(?m)^[ \t]*(?:(?:!+|>+|;|:)[ \t]*|(?:#+|\*+|-|\+|\d+[.)])[ \t]+)?(?:\[[ xX]\][ \t]+)?",
                "",
            ),
            (r"(^|[^\w*])\*{1,3}([^\s*](?:.*?[^\s*])?)\*{1,3}", "$1$2"),
            (r"(^|\W)_{1,3}([^\s_](?:.*?[^\s_])?)_{1,3}\b", "$1$2"),
            (r"(^|[^:])//+", "$1"),
            (r"''|`|__+|~~+", ""),
        ]
        .into_iter()
        .map(|(pattern, to)| (Regex::new(pattern).expect("valid pattern"), to))
        .collect()
    });
    let mut plain = text.to_string();
    for (rule, to) in RULES.iter() {
        plain = rule.replace_all(&plain, *to).into_owned();
    }
    // The codes that the Markdown editor saves for a space, or for a letter next to a mark.
    static CODE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"&(?:#(\d+)|nbsp);").expect("valid pattern"));
    let plain = CODE.replace_all(&plain, |found: &regex_lite::Captures| {
        let code = found.get(1).and_then(|digits| digits.as_str().parse().ok());
        code.and_then(char::from_u32).unwrap_or(' ').to_string()
    });
    plain.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn build_backlink_snippet(text: &str, focused_title: &str) -> String {
    let compact = plain_words(text);
    if compact.is_empty() {
        return "No preview available.".to_string();
    }
    // A `[[label|title]]` link to the note shows its label, so look for that too.
    let label = text.split("[[").find_map(|part| {
        let (label, target) = part.split_once("]]")?.0.split_once('|')?;
        (target == focused_title).then_some(label)
    });
    let lower = compact.to_lowercase();
    let idx = lower
        .find(&focused_title.to_lowercase())
        .or_else(|| lower.find(&label?.to_lowercase()))
        // `[here](#Title)` and `<$link to="Title"/>` do not show the title, so go by their place.
        .or_else(|| {
            let place = text.find(focused_title).or_else(|| {
                // The address may spell the title with escapes or `%20`.
                find_targets(text, "](", markdown_target)
                    .into_iter()
                    .find_map(|(span, title)| (title == focused_title).then_some(span.start))
            })?;
            Some(plain_words(&text[..place]).len())
        })
        .unwrap_or(0);
    excerpt(&compact, idx, focused_title.len())
}

/// An Org link shows its label, and may name the note by its id, so go by the link's place.
fn org_backlink_snippet(
    text: &str,
    focused_title: &str,
    aliases: &[String],
    states: &str,
) -> String {
    let compact = org_words(text, states);
    if compact.is_empty() {
        return "No preview available.".to_string();
    }
    let link = text.match_indices("[[").find(|(at, _)| {
        let target = text[at + 2..].split(']').next().unwrap_or_default();
        target.split('#').next() == Some(focused_title) || aliases.iter().any(|a| a == target)
    });
    let idx = link
        .map(|(at, _)| org_words(&text[..at], states).len())
        .or_else(|| compact.find(focused_title))
        .unwrap_or(0);
    excerpt(&compact, idx, focused_title.len())
}

fn excerpt(compact: &str, idx: usize, len: usize) -> String {
    let idx = idx.min(compact.len());
    let start = compact.floor_char_boundary(idx.saturating_sub(48));
    let end = compact.floor_char_boundary(idx + len + 48);
    let excerpt = compact[start..end].trim();
    format!(
        "{}{}{}",
        if start > 0 { "... " } else { "" },
        excerpt,
        if end < compact.len() { " ..." } else { "" }
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fields(pairs: &[(&str, &str)]) -> TwFields {
        pairs
            .iter()
            .map(|(k, v)| ((*k).to_string(), (*v).to_string()))
            .collect()
    }

    fn open_db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        conn
    }

    #[test]
    fn extract_bracket_links_strips_alias_and_heading_suffixes() {
        assert_eq!(
            extract_bracket_links("[[Target]]"),
            HashSet::from(["Target".to_string()])
        );
        assert_eq!(
            extract_bracket_links("[[Target|Alias]]"),
            HashSet::from(["Target".to_string()]),
            "Obsidian alias syntax puts the resolvable title first"
        );
        assert_eq!(
            extract_bracket_links("[[Target#Heading]]"),
            HashSet::from(["Target".to_string()]),
            "heading anchors aren't part of the tiddler title"
        );
        assert_eq!(
            extract_bracket_links("[[Target#Heading|Alias]]"),
            HashSet::from(["Target".to_string()]),
            "target, then heading anchor, then alias"
        );
    }

    #[test]
    fn extract_bracket_links_picks_up_inline_hashtags() {
        assert_eq!(
            extract_bracket_links("Discuss #project and #[[multi word tag]]."),
            HashSet::from(["project".to_string(), "multi word tag".to_string()])
        );
        assert_eq!(
            extract_bracket_links("# Heading\n\nBody text."),
            HashSet::new(),
            "a Markdown ATX heading (# followed by a space) is never a tag"
        );
        assert_eq!(
            extract_bracket_links("See http://example.com#section for details."),
            HashSet::new(),
            "a URL fragment (# preceded by a word character) is never a tag"
        );
        assert_eq!(
            extract_bracket_links("Namespaced #Project/Tasks tag."),
            HashSet::from(["Project/Tasks".to_string()]),
            "Logseq namespace tags keep their `/` separator"
        );
    }

    #[test]
    fn a_drawing_links_to_the_tiddlers_its_elements_point_at() {
        let conn = open_db();
        let scene = r##"{"elements":[{"id":"r","type":"rectangle","strokeColor":"#1971c2","link":"#Sleep notes"},{"id":"a","type":"arrow","points":[[0,0],[90,0]]},{"id":"t","type":"text","text":"see [[Cortex]]"}]}"##;
        let notes = vec![
            (
                "Arch".to_string(),
                fields(&[
                    ("title", "Arch"),
                    ("type", "application/vnd.excalidraw+json"),
                    ("text", scene),
                ]),
            ),
            (
                "Sleep notes".to_string(),
                fields(&[("title", "Sleep notes"), ("text", "x")]),
            ),
            (
                "Cortex".to_string(),
                fields(&[("title", "Cortex"), ("text", "y")]),
            ),
            (
                "1971c2".to_string(),
                fields(&[("title", "1971c2"), ("text", "a colour, not a tag")]),
            ),
        ];
        full_reindex(&conn, "w", &notes, "20260101000000000", "startup").unwrap();
        let detail = node_detail(&conn, "w", "Arch", &notes).unwrap();
        assert_eq!(
            detail.outgoing,
            vec!["Cortex".to_string(), "Sleep notes".to_string()]
        );
    }

    #[test]
    fn full_index_filters_and_deduplicates() {
        let conn = open_db();
        let notes = vec![
            (
                "$:/Sys".to_string(),
                fields(&[("title", "$:/Sys"), ("text", "x")]),
            ),
            (
                "Draft".to_string(),
                fields(&[("title", "Draft"), ("text", "x"), ("draft.of", "Real")]),
            ),
            (
                "Real".to_string(),
                fields(&[
                    ("title", "Real"),
                    ("text", "[[Another]] [[Another]]"),
                    ("tags", "project project"),
                ]),
            ),
            (
                "Another".to_string(),
                fields(&[("title", "Another"), ("text", "body")]),
            ),
        ];
        full_reindex(&conn, "wiki-a", &notes, "20260101000000000", "startup").unwrap();

        let net = network(&conn, "wiki-a").unwrap();
        assert_eq!(net.stats.node_count, 2);
        assert_eq!(net.stats.edge_count, 2);
    }

    fn titles(list: &[&str]) -> HashSet<String> {
        list.iter().map(|title| title.to_string()).collect()
    }

    #[test]
    fn markdown_links_point_at_the_whole_title() {
        for (text, title) in [
            ("- [Wall tiles](<#Wall tiles>) by Friday", "Wall tiles"),
            (r"- [Beta \[v2\]](<#Beta [v2]>)", "Beta [v2]"),
            (r"[a\<b](<#a\<b\> 100%25 \& c\\d>)", r"a<b> 100% & c\d"),
            ("[t](#Wall%20tiles%20%C3%A9)", "Wall tiles é"),
            (r"[Meeting (Mon)](#Meeting%20\(Mon\))", "Meeting (Mon)"),
            ("[Meeting](#Meeting_(Mon))", "Meeting_(Mon)"),
            (r#"[t](<#Plan> "a tooltip")"#, "Plan"),
            ("[t](#50%)", "50%"),
        ] {
            assert_eq!(extract_bracket_links(text), titles(&[title]), "{text}");
        }
    }

    #[test]
    fn a_wikilink_in_a_markdown_address_stays_a_link() {
        for (text, title) in [
            ("see [alias]([[Alpha]]) today", "Alpha"),
            ("[alias](<[[Alpha]]>)", "Alpha"),
            (r#"[alias]([[Alpha]] "a tooltip")"#, "Alpha"),
            ("array[0]([[Alpha]])", "Alpha"),
            ("call](x,[[Beta]])", "Beta"),
            ("[1](参见[[页面]])", "页面"),
        ] {
            assert_eq!(extract_bracket_links(text), titles(&[title]), "{text}");
        }
    }

    #[test]
    fn markdown_addresses_hold_no_hashtags() {
        assert_eq!(
            extract_bracket_links("[a](https://x.invalid/#part) [b](<https://x.invalid/a #b>)"),
            HashSet::new()
        );
        assert_eq!(
            extract_bracket_links("[see #label](other.md) #after"),
            titles(&["label", "after"])
        );
        assert_eq!(
            extract_bracket_links(r"\[not a link\](#tag) and [open](<#never closed"),
            titles(&["tag", "never"])
        );
    }

    #[test]
    fn link_widgets_point_at_their_literal_target() {
        for (text, title) in [
            (r#"* <$link to="Beta [v2]"/>"#, "Beta [v2]"),
            ("<$link to='Say \"hi\"'>x</$link>", "Say \"hi\""),
            (r#"<$link to="""a "b" [[c]] #d"""/>"#, r#"a "b" [[c]] #d"#),
            ("<$link class=<<c>> tooltip={{!!t}} to=\"Last\"\n/>", "Last"),
            ("<$link to=Bare/>", "Bare"),
            ("<$link to=[[My Note]]>x</$link>", "My Note"),
            ("<$link to=[[Home]]>x</$link>", "Home"),
            (r#"<$link class=<<c "a > b">> to="T"/>"#, "T"),
            (
                r#"<$link class=<<c 'x >> y' n:"""a "b" >""">> to="T"/>"#,
                "T",
            ),
            (r#"<$link class=<<c a<b c>d>> to="T"/>"#, "T"),
            (r#"<$link class={{{ [<v>get[x]] }}} to="T"/>"#, "T"),
            (r#"<$link class=`a <b> "c" $(d)$` to="T"/>"#, "T"),
            (r#"<$link class=<<never closed> <$link to="T"/>"#, "T"),
        ] {
            assert_eq!(extract_bracket_links(text), titles(&[title]), "{text}");
        }
        assert_eq!(
            extract_bracket_links(r#"<$link class=<<c [[x >> y]]>> to="T"/>"#),
            titles(&["x >> y", "T"])
        );
        assert_eq!(
            extract_bracket_links(
                r#"<$link to=<<t>>/> <$link to={{!!f}}/> <$link tooltip="to=no"/> <$linkcatcher to="no">"#
            ),
            HashSet::new()
        );
    }

    #[test]
    fn hostile_text_is_read_in_linear_time() {
        for piece in [
            "](<#",
            "](#",
            "](#a \"",
            "<$link ",
            "<$link a=<<",
            "<$link a=\"<$link a='",
            "#[[",
            "<$link a=[[",
            "<$link a=<<m \"",
            "<$link a=<<m 'x' ",
            "<$link a={{{",
            "<$link a=`",
        ] {
            let started = std::time::Instant::now();
            extract_bracket_links(&piece.repeat(100_000));
            assert!(started.elapsed().as_secs() < 5, "{piece}");
        }
    }

    #[test]
    fn cards_of_markdown_and_bracketed_boards_are_edges() {
        let conn = open_db();
        let note = |title: &str, text: &str| {
            (
                title.to_string(),
                fields(&[("title", title), ("text", text)]),
            )
        };
        let notes = vec![
            note("Board", "# To do\n\n- [Wall tiles](<#Wall tiles>)\n"),
            note("Wikitext board", "! To do\n\n* <$link to=\"Beta [v2]\"/>\n"),
            note("Wall", "x"),
            note("Wall tiles", "x"),
            note("Beta [v2]", "x"),
        ];
        full_reindex(&conn, "w", &notes, "20260101000000000", "startup").unwrap();
        let outgoing = |title| node_detail(&conn, "w", title, &notes).unwrap().outgoing;
        assert_eq!(outgoing("Board"), ["Wall tiles"]);
        assert_eq!(outgoing("Wikitext board"), ["Beta [v2]"]);
    }

    #[test]
    fn org_links_take_the_target_before_the_description() {
        assert_eq!(
            extract_bracket_links("[[id:abc][the roses]] [[Target][desc]]"),
            HashSet::from(["id:abc".to_string(), "Target".to_string()])
        );
    }

    #[test]
    fn org_id_and_denote_links_point_at_the_owning_tiddler() {
        let conn = open_db();
        let org = |title: &str, extra: &[(&str, &str)], text: &str| {
            let mut note = fields(&[("title", title), ("type", "text/x-org"), ("text", text)]);
            note.extend(extra.iter().map(|(k, v)| (k.to_string(), v.to_string())));
            (title.to_string(), note)
        };
        let journal = "See [[id:head-1][the roses]], [[id:file-1]] and [[denote:20220610T043241]].";
        let notes = vec![
            org(
                "Garden",
                &[("id", "file-1")],
                "* Roses\n:PROPERTIES:\n:ID: head-1\n:END:\n",
            ),
            org(
                "Plan",
                &[("identifier", "20220610T043241")],
                "#+title: Plan\n",
            ),
            (
                "Journal".to_string(),
                fields(&[("title", "Journal"), ("text", journal)]),
            ),
        ];
        full_reindex(&conn, "w", &notes, "20260101000000000", "startup").unwrap();
        let detail = node_detail(&conn, "w", "Journal", &notes).unwrap();
        assert_eq!(
            detail.outgoing,
            vec!["Garden".to_string(), "Plan".to_string()]
        );
        assert_eq!(
            node_detail(&conn, "w", "Garden", &notes).unwrap().backlinks[0].title,
            "Journal"
        );

        // Incremental updates resolve against the ids recorded for the other notes.
        incremental_delete(&conn, "w", "Journal", "20260102000000000").unwrap();
        let (title, note) = notes[2].clone();
        incremental_upsert(&conn, "w", &title, &note, "20260102000000000").unwrap();
        assert_eq!(
            node_detail(&conn, "w", "Journal", &notes)
                .unwrap()
                .outgoing
                .len(),
            2
        );
        incremental_delete(&conn, "w", "Plan", "20260103000000000").unwrap();
        incremental_upsert(&conn, "w", &title, &note, "20260103000000000").unwrap();
        assert_eq!(
            node_detail(&conn, "w", "Journal", &notes).unwrap().outgoing,
            vec!["Garden".to_string()]
        );
    }

    #[test]
    fn incremental_upsert_delete_and_wiki_scoping() {
        let conn = open_db();
        let notes_a = vec![
            (
                "A".to_string(),
                fields(&[("title", "A"), ("text", "[[B]]"), ("tags", "x")]),
            ),
            ("B".to_string(), fields(&[("title", "B"), ("text", "body")])),
        ];
        let notes_b = vec![("Z".to_string(), fields(&[("title", "Z"), ("text", "body")]))];
        full_reindex(&conn, "wiki-a", &notes_a, "20260101000000000", "startup").unwrap();
        full_reindex(&conn, "wiki-b", &notes_b, "20260101000000000", "startup").unwrap();

        incremental_delete(&conn, "wiki-a", "B", "20260102000000000").unwrap();
        let net_a = network(&conn, "wiki-a").unwrap();
        let net_b = network(&conn, "wiki-b").unwrap();
        assert_eq!(net_a.stats.node_count, 1);
        assert_eq!(net_b.stats.node_count, 1);

        incremental_upsert(
            &conn,
            "wiki-a",
            "B",
            &fields(&[("title", "B"), ("text", "body")]),
            "20260103000000000",
        )
        .unwrap();
        incremental_upsert(
            &conn,
            "wiki-a",
            "A",
            &fields(&[("title", "A"), ("text", "[[B]]")]),
            "20260103000000000",
        )
        .unwrap();

        let detail = node_detail(&conn, "wiki-a", "B", &notes_a).unwrap();
        assert_eq!(detail.backlinks.len(), 1);
        assert_eq!(detail.backlinks[0].title, "A");
    }

    #[test]
    fn backlink_snippet_shows_the_place_of_a_link_without_its_title() {
        let far = "word ".repeat(100);
        for link in [
            "[see here](#Plan)",
            r#"<$link to="Plan"/>"#,
            "<$link to=[[Plan]]/>",
        ] {
            let snippet = build_backlink_snippet(&format!("{far}near {link} after {far}"), "Plan");
            assert!(
                snippet.contains("near") && snippet.contains("after"),
                "{snippet}"
            );
        }
    }

    #[test]
    fn backlink_snippet_finds_a_link_that_spells_its_title_differently() {
        let far = "word ".repeat(100);
        for (link, title) in [
            ("[see here](#Wall%20tiles)", "Wall tiles"),
            (r"[see here](<#a\<b\> 100%25>)", "a<b> 100%"),
            (r"[see here](#Meeting%20\(Mon\))", "Meeting (Mon)"),
        ] {
            let text = format!("[other](#Other) {far}near {link} after {far}");
            let snippet = build_backlink_snippet(&text, title);
            assert!(
                snippet.contains("near") && snippet.contains("after"),
                "{snippet}"
            );
        }
    }

    #[test]
    fn org_backlinks_show_words_around_the_link() {
        let conn = open_db();
        let org = |title: &str, id: &str, text: String| {
            let note = [
                ("title", title),
                ("type", "text/x-org"),
                ("id", id),
                ("text", &text),
            ];
            (title.to_string(), fields(&note))
        };
        let far = "word ".repeat(100);
        let mut notes = vec![
            org("Plan", "abc", String::new()),
            (
                "$:/config/tiddly-org/todo-keywords".to_string(),
                fields(&[("text", "HOLD | DROPPED")]),
            ),
        ];
        for (title, link) in [
            ("By id", "[[id:abc][the roses]]"),
            ("By title", "[[Plan][the roses]]"),
        ] {
            let text = format!("#+TITLE: x\n* HOLD [#A] {far}\nnear {link} *after*\n{far}");
            notes.push(org(title, "", text));
        }
        full_reindex(&conn, "w", &notes, "20260101000000000", "startup").unwrap();
        let backlinks = node_detail(&conn, "w", "Plan", &notes).unwrap().backlinks;
        assert_eq!(backlinks.len(), 2);
        for found in backlinks {
            let snippet = found.snippet;
            assert!(snippet.contains("near the roses after word"), "{snippet}");
            assert!(!snippet.contains("HOLD"), "{snippet}");
        }
    }

    #[test]
    fn backlink_snippet_shows_words_not_marks() {
        assert_eq!(
            plain_words("&nbsp;&nbsp;in, **end.**&#110;ext\n\n- [ ] &#32;"),
            "in, end.next"
        );
        assert_eq!(
            build_backlink_snippet(
                "! Plan\n* ''Idea:'' see [[Plain note]] for the <<now>> plan.\n{{Other}}<br/>",
                "Plain note"
            ),
            "Plan Idea: see Plain note for the plan."
        );
        assert_eq!(
            build_backlink_snippet(
                "## **Read** [this](#x) then [[that one|Plain note]]",
                "Plain note"
            ),
            "Read this then that one"
        );
        // Cutting around the link must not split a character.
        let long = format!("{}x[[Plain note]]{}", "é".repeat(60), "é".repeat(60));
        assert!(build_backlink_snippet(&long, "Plain note").contains("Plain note"));
        // A link with a label shows the label, and the excerpt stays around it.
        let labelled = format!("{} [[the zettel|Zettel one]] end", "word ".repeat(40));
        assert!(build_backlink_snippet(&labelled, "Zettel one").ends_with("the zettel end"));
    }

    /// SQLite instructions the node query of `network` runs for `count` linked notes.
    fn node_query_steps(count: usize) -> i32 {
        let conn = open_db();
        let notes: Vec<_> = (0..count)
            .map(|i| {
                let text = format!("[[Note {}]]", (i + 1) % count);
                (
                    format!("Note {i}"),
                    fields(&[("text", &text), ("tags", "all")]),
                )
            })
            .collect();
        full_reindex(&conn, "w", &notes, "20260101000000000", "startup").unwrap();
        let mut stmt = conn.prepare(NODES_SQL).unwrap();
        let rows = stmt.query_map(params!["w"], |_| Ok(())).unwrap().count();
        assert_eq!(rows, count);
        stmt.get_status(rusqlite::StatementStatus::VmStep)
    }

    #[test]
    fn network_counts_degrees_in_one_pass_over_the_edges() {
        let (small, large) = (node_query_steps(100), node_query_steps(400));
        // Four times the notes: about 4 times the work in one pass, 16 times with one scan per note.
        assert!(large < small * 8, "{small} steps grew to {large}");
    }

    #[test]
    fn network_degree_counts_each_edge_of_a_note_once() {
        let conn = open_db();
        let notes = vec![
            (
                "A".to_string(),
                fields(&[("text", "[[A]] [[B]]"), ("tags", "B")]),
            ),
            ("B".to_string(), fields(&[("text", "[[A]]")])),
            ("Lone".to_string(), fields(&[("text", "x")])),
        ];
        full_reindex(&conn, "w", &notes, "20260101000000000", "startup").unwrap();
        // The same titles in another wiki add nothing.
        full_reindex(&conn, "other", &notes, "20260101000000000", "startup").unwrap();
        let degrees: Vec<_> = network(&conn, "w")
            .unwrap()
            .nodes
            .into_iter()
            .map(|node| (node.title, node.degree))
            .collect();
        // A: its self link, the link and the tag to B, and the link from B.
        assert_eq!(
            degrees,
            [("A".into(), 4), ("B".into(), 3), ("Lone".into(), 0)]
        );
    }
}
