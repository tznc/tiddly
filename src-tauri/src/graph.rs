use std::collections::{BTreeMap, HashSet};

use rusqlite::{params, Connection};

use crate::app_core::indexable_text;
use crate::TwFields;

const GRAPH_SCHEMA_VERSION: i64 = 1;

#[derive(Clone, Debug)]
pub struct GraphNode {
    pub id: String,
    pub title: String,
    pub node_type: String,
    pub degree: usize,
}

#[derive(Clone, Debug)]
pub struct GraphEdge {
    pub source: String,
    pub target: String,
    pub relation: String,
}

#[derive(Clone, Debug)]
pub struct GraphNetworkResponse {
    pub nodes: Vec<GraphNode>,
    pub edges: Vec<GraphEdge>,
    pub stats: GraphStats,
}

#[derive(Clone, Debug)]
pub struct GraphStats {
    pub node_count: usize,
    pub edge_count: usize,
}

#[derive(Clone, Debug)]
pub struct GraphNodeDetailResponse {
    pub title: String,
    pub tags: Vec<String>,
    pub outgoing: Vec<String>,
    pub backlinks: Vec<GraphBacklink>,
}

#[derive(Clone, Debug)]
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

pub fn full_reindex(
    connection: &Connection,
    wiki_root: &str,
    notes: &[(String, TwFields)],
    now: &str,
    mode: &str,
) -> Result<(), String> {
    let tx = connection.unchecked_transaction().map_err(|error| error.to_string())?;
    tx.execute("DELETE FROM graph_edges WHERE wiki_root = ?1", params![wiki_root])
        .map_err(|error| error.to_string())?;
    tx.execute("DELETE FROM graph_nodes WHERE wiki_root = ?1", params![wiki_root])
        .map_err(|error| error.to_string())?;

    let mut docs: BTreeMap<String, (Vec<String>, Vec<String>, String)> = BTreeMap::new();
    for (title, fields) in notes {
        if !is_user_note(title, fields) {
            continue;
        }
        let text = indexable_text(fields);
        docs.insert(
            title.clone(),
            (parse_tag_list(fields.get("tags")), extract_bracket_links(&text).into_iter().collect(), text),
        );
    }

    for title in docs.keys() {
        tx.execute(
            "INSERT INTO graph_nodes (wiki_root, title, node_type) VALUES (?1, ?2, 'note')",
            params![wiki_root, title],
        )
        .map_err(|error| error.to_string())?;
    }

    for (title, (tags, links, _)) in &docs {
        for tag in tags {
            tx.execute(
                "INSERT OR IGNORE INTO graph_edges (wiki_root, source_title, target_title, relation_type) VALUES (?1, ?2, ?3, 'tag')",
                params![wiki_root, title, tag],
            )
            .map_err(|error| error.to_string())?;
        }
        for linked in links {
            if docs.contains_key(linked) {
                tx.execute(
                    "INSERT OR IGNORE INTO graph_edges (wiki_root, source_title, target_title, relation_type) VALUES (?1, ?2, ?3, 'wikilink')",
                    params![wiki_root, title, linked],
                )
                .map_err(|error| error.to_string())?;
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
    let tx = connection.unchecked_transaction().map_err(|error| error.to_string())?;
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

    if is_user_note(title, fields) {
        tx.execute(
            "INSERT INTO graph_nodes (wiki_root, title, node_type) VALUES (?1, ?2, 'note')",
            params![wiki_root, title],
        )
        .map_err(|error| error.to_string())?;

        for tag in parse_tag_list(fields.get("tags")) {
            tx.execute(
                "INSERT OR IGNORE INTO graph_edges (wiki_root, source_title, target_title, relation_type) VALUES (?1, ?2, ?3, 'tag')",
                params![wiki_root, title, tag],
            )
            .map_err(|error| error.to_string())?;
        }

        for linked in extract_bracket_links(&indexable_text(fields)) {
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

    write_meta(&tx, wiki_root, now, "incremental")?;
    tx.commit().map_err(|error| error.to_string())
}

pub fn incremental_delete(
    connection: &Connection,
    wiki_root: &str,
    title: &str,
    now: &str,
) -> Result<(), String> {
    let tx = connection.unchecked_transaction().map_err(|error| error.to_string())?;
    tx.execute(
        "DELETE FROM graph_edges WHERE wiki_root = ?1 AND (source_title = ?2 OR target_title = ?2)",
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

pub fn network(connection: &Connection, wiki_root: &str) -> Result<GraphNetworkResponse, String> {
    let mut nodes_stmt = connection
        .prepare(
            "
            SELECT n.title, n.node_type,
              (
                SELECT COUNT(*)
                FROM graph_edges e
                WHERE e.wiki_root = n.wiki_root AND (e.source_title = n.title OR e.target_title = n.title)
              ) AS degree
            FROM graph_nodes n
            WHERE n.wiki_root = ?1
            ORDER BY n.title ASC
            ",
        )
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

    let backlinks = backlink_titles
        .into_iter()
        .map(|backlink_title| GraphBacklink {
            snippet: build_backlink_snippet(text_by_title.get(backlink_title.as_str()).map(String::as_str).unwrap_or_default(), title),
            title: backlink_title,
        })
        .collect();

    Ok(GraphNodeDetailResponse {
        title: title.to_string(),
        tags,
        outgoing,
        backlinks,
    })
}

fn write_meta(connection: &Connection, wiki_root: &str, now: &str, mode: &str) -> Result<(), String> {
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
    let mut rest = text;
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
        let cut = raw.find(['|', '#']).unwrap_or(raw.len());
        let target = raw[..cut].trim();
        if !target.is_empty() {
            links.insert(target.to_string());
        }
        rest = &after[end + 2..];
    }
    links.extend(extract_hashtag_links(text));
    links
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
    while i < chars.len() {
        if chars[i] != '#' {
            i += 1;
            continue;
        }
        let preceded_by_word_char = i > 0 && (chars[i - 1].is_alphanumeric() || chars[i - 1] == '_');
        if preceded_by_word_char {
            i += 1;
            continue;
        }
        if chars.get(i + 1..i + 3) == Some(&['[', '[']) {
            if let Some(end_offset) = chars[i + 3..].windows(2).position(|window| window == [']', ']']) {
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
        while j < chars.len() && (chars[j].is_alphanumeric() || chars[j] == '_' || chars[j] == '-' || chars[j] == '/') {
            j += 1;
        }
        if j > i + 1 {
            links.insert(chars[i + 1..j].iter().collect());
        }
        i = j.max(i + 1);
    }
    links
}

fn build_backlink_snippet(text: &str, focused_title: &str) -> String {
    let compact = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if compact.is_empty() {
        return "No preview available.".to_string();
    }
    let idx = compact
        .to_lowercase()
        .find(&focused_title.to_lowercase())
        .unwrap_or(0);
    let start = idx.saturating_sub(48);
    let end = (idx + focused_title.len() + 48).min(compact.len());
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
        assert_eq!(extract_bracket_links("[[Target]]"), HashSet::from(["Target".to_string()]));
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
            ("Arch".to_string(), fields(&[("title", "Arch"), ("type", "application/vnd.excalidraw+json"), ("text", scene)])),
            ("Sleep notes".to_string(), fields(&[("title", "Sleep notes"), ("text", "x")])),
            ("Cortex".to_string(), fields(&[("title", "Cortex"), ("text", "y")])),
            ("1971c2".to_string(), fields(&[("title", "1971c2"), ("text", "a colour, not a tag")])),
        ];
        full_reindex(&conn, "w", &notes, "20260101000000000", "startup").unwrap();
        let detail = node_detail(&conn, "w", "Arch", &notes).unwrap();
        assert_eq!(detail.outgoing, vec!["Cortex".to_string(), "Sleep notes".to_string()]);
    }

    #[test]
    fn full_index_filters_and_deduplicates() {
        let conn = open_db();
        let notes = vec![
            ("$:/Sys".to_string(), fields(&[("title", "$:/Sys"), ("text", "x")])),
            (
                "Draft".to_string(),
                fields(&[("title", "Draft"), ("text", "x"), ("draft.of", "Real")]),
            ),
            (
                "Real".to_string(),
                fields(&[("title", "Real"), ("text", "[[Another]] [[Another]]"), ("tags", "project project")]),
            ),
            ("Another".to_string(), fields(&[("title", "Another"), ("text", "body")])),
        ];
        full_reindex(&conn, "wiki-a", &notes, "20260101000000000", "startup").unwrap();

        let net = network(&conn, "wiki-a").unwrap();
        assert_eq!(net.stats.node_count, 2);
        assert_eq!(net.stats.edge_count, 2);
    }

    #[test]
    fn incremental_upsert_delete_and_wiki_scoping() {
        let conn = open_db();
        let notes_a = vec![
            ("A".to_string(), fields(&[("title", "A"), ("text", "[[B]]"), ("tags", "x")])),
            ("B".to_string(), fields(&[("title", "B"), ("text", "body")]))
        ];
        let notes_b = vec![("Z".to_string(), fields(&[("title", "Z"), ("text", "body")]))];
        full_reindex(&conn, "wiki-a", &notes_a, "20260101000000000", "startup").unwrap();
        full_reindex(&conn, "wiki-b", &notes_b, "20260101000000000", "startup").unwrap();

        incremental_delete(&conn, "wiki-a", "B", "20260102000000000").unwrap();
        let net_a = network(&conn, "wiki-a").unwrap();
        let net_b = network(&conn, "wiki-b").unwrap();
        assert_eq!(net_a.stats.node_count, 1);
        assert_eq!(net_b.stats.node_count, 1);

        incremental_upsert(&conn, "wiki-a", "B", &fields(&[("title", "B"), ("text", "body")]), "20260103000000000").unwrap();
        incremental_upsert(&conn, "wiki-a", "A", &fields(&[("title", "A"), ("text", "[[B]]")]), "20260103000000000").unwrap();

        let detail = node_detail(&conn, "wiki-a", "B", &notes_a).unwrap();
        assert_eq!(detail.backlinks.len(), 1);
        assert_eq!(detail.backlinks[0].title, "A");
    }
}
