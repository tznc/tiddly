use std::{
    cmp::Ordering,
    collections::{BTreeMap, HashSet},
    fs,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};

use crate::TwFields;

const RAG_DIR: &str = ".tiddly";
const RAG_INDEX_FILE: &str = "rag-index.json";
/// Bumped when indexed text changes, so stored indexes rebuild (2: drawings index their labels, not JSON).
const RAG_VERSION: u32 = 2;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RagDoc {
    pub title: String,
    pub text: String,
    pub modified: String,
    pub tags: Vec<String>,
    pub links: Vec<String>,
    pub chunks: Vec<RagChunk>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RagChunk {
    pub ordinal: usize,
    pub text: String,
    pub token_count: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RagIndex {
    pub version: u32,
    pub mode: String,
    pub last_indexed_at: String,
    pub docs: Vec<RagDoc>,
}

#[derive(Clone, Debug)]
pub struct SearchHit {
    pub title: String,
    pub score: f64,
    pub snippet: String,
    pub match_kinds: Vec<String>,
}

#[derive(Clone, Debug)]
pub struct SearchDebug {
    pub query: String,
    pub query_token_count: usize,
    pub docs_considered: usize,
    pub sparse_candidates: usize,
    pub dense_candidates: usize,
    pub fused_candidates: usize,
    pub graph_nodes: usize,
}

#[derive(Clone, Debug)]
pub struct RagStatus {
    pub ready: bool,
    pub docs_indexed: usize,
    pub chunks_indexed: usize,
    pub last_indexed_at: String,
    pub mode: String,
}

pub fn ensure_index(
    root: &Path,
    notes: &[(String, TwFields)],
    now: &str,
) -> Result<RagStatus, String> {
    if let Ok(index) = read_index(root) {
        return Ok(status_from_index(&index));
    }
    let index = build_index(notes, now, "startup");
    write_index(root, &index)?;
    Ok(status_from_index(&index))
}

pub fn reindex(
    root: &Path,
    notes: &[(String, TwFields)],
    now: &str,
    mode: &str,
) -> Result<RagStatus, String> {
    let index = build_index(notes, now, mode);
    write_index(root, &index)?;
    Ok(status_from_index(&index))
}

pub fn incremental_upsert(
    root: &Path,
    title: &str,
    fields: &TwFields,
    now: &str,
) -> Result<RagStatus, String> {
    let mut index = read_index(root).unwrap_or_else(|_| RagIndex {
        version: RAG_VERSION,
        mode: "incremental".to_string(),
        last_indexed_at: now.to_string(),
        docs: Vec::new(),
    });
    index.docs.retain(|doc| doc.title != title);
    if let Some(doc) = doc_from_fields(title, fields) {
        index.docs.push(doc);
    }
    index.last_indexed_at = now.to_string();
    index.mode = "incremental".to_string();
    write_index(root, &index)?;
    Ok(status_from_index(&index))
}

pub fn incremental_delete(root: &Path, title: &str, now: &str) -> Result<RagStatus, String> {
    let mut index = read_index(root).unwrap_or_else(|_| RagIndex {
        version: RAG_VERSION,
        mode: "incremental".to_string(),
        last_indexed_at: now.to_string(),
        docs: Vec::new(),
    });
    index.docs.retain(|doc| doc.title != title);
    index.last_indexed_at = now.to_string();
    index.mode = "incremental".to_string();
    write_index(root, &index)?;
    Ok(status_from_index(&index))
}

pub fn search(
    root: &Path,
    notes: &[(String, TwFields)],
    query: &str,
    limit: usize,
    now: &str,
) -> Result<(Vec<SearchHit>, SearchDebug), String> {
    let mut index = match read_index(root) {
        Ok(index) => index,
        Err(_) => {
            let rebuilt = build_index(notes, now, "startup");
            write_index(root, &rebuilt)?;
            rebuilt
        }
    };
    if index.version != RAG_VERSION {
        index = build_index(notes, now, "startup");
        write_index(root, &index)?;
    }
    Ok(search_index(&index, query, limit))
}

pub fn status(root: &Path, notes: &[(String, TwFields)], now: &str) -> Result<RagStatus, String> {
    ensure_index(root, notes, now)
}

fn build_index(notes: &[(String, TwFields)], now: &str, mode: &str) -> RagIndex {
    let docs = notes
        .iter()
        .filter_map(|(title, fields)| doc_from_fields(title, fields))
        .collect();
    RagIndex {
        version: RAG_VERSION,
        mode: mode.to_string(),
        last_indexed_at: now.to_string(),
        docs,
    }
}

fn doc_from_fields(title: &str, fields: &TwFields) -> Option<RagDoc> {
    if !is_user_note(title, fields) {
        return None;
    }
    let text = crate::app_core::indexable_text(fields);
    let modified = fields.get("modified").cloned().unwrap_or_default();
    let tags = parse_tag_list(fields.get("tags"));
    let links = extract_bracket_links(&text).into_iter().collect();
    let chunks = chunk_markdown_text(&text);
    Some(RagDoc {
        title: title.to_string(),
        text,
        modified,
        tags,
        links,
        chunks,
    })
}

fn is_user_note(title: &str, fields: &TwFields) -> bool {
    if title.starts_with("$:/") {
        return false;
    }
    if fields.get("draft.of").is_some() {
        return false;
    }
    true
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

fn search_index(index: &RagIndex, query: &str, limit: usize) -> (Vec<SearchHit>, SearchDebug) {
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return (
            Vec::new(),
            SearchDebug {
                query: query.to_string(),
                query_token_count: 0,
                docs_considered: index.docs.len(),
                sparse_candidates: 0,
                dense_candidates: 0,
                fused_candidates: 0,
                graph_nodes: 0,
            },
        );
    }
    let query_tokens = tokenize_text(&q);
    let graph = build_graph(index);
    let sparse_ranked: Vec<(String, f64, String, Vec<String>)> = index
        .docs
        .iter()
        .map(|doc| {
            let title_l = doc.title.to_lowercase();
            let text_l = doc.text.to_lowercase();
            let tag_l = doc.tags.join(" ").to_lowercase();
            let mut score = 0.0_f64;
            let mut kinds = Vec::new();

            if title_l.contains(&q) {
                score += 5.0;
                kinds.push("title".to_string());
            }
            if text_l.contains(&q) {
                score += 3.0;
                kinds.push("body_phrase".to_string());
            }
            if tag_l.contains(&q) {
                score += 2.0;
                kinds.push("tag".to_string());
            }
            let body_tokens = tokenize_text(&text_l);
            let overlap = query_tokens
                .iter()
                .filter(|token| body_tokens.contains(*token) || title_l.contains(token.as_str()))
                .count();
            if overlap > 0 {
                score += (overlap as f64) * 1.2;
                kinds.push("token_overlap".to_string());
            }
            let snippet = build_snippet(&doc.text, &query_tokens);
            (doc.title.clone(), score, snippet, kinds)
        })
        .filter(|(_, score, _, _)| *score > 0.0)
        .collect();

    let dense_ranked: Vec<(String, f64, String, Vec<String>)> = index
        .docs
        .iter()
        .map(|doc| {
            let query_vec = query_vector(&query_tokens);
            let mut best_chunk_score = 0.0_f64;
            let mut best_snippet = String::new();
            for chunk in &doc.chunks {
                let chunk_tokens = tokenize_text(&chunk.text.to_lowercase());
                let chunk_vec = query_vector(&chunk_tokens);
                let score = cosine_like(&query_vec, &chunk_vec);
                if score > best_chunk_score {
                    best_chunk_score = score;
                    best_snippet = chunk.text.clone();
                }
            }
            if best_snippet.trim().is_empty() {
                best_snippet = build_snippet(&doc.text, &query_tokens);
            }
            (
                doc.title.clone(),
                best_chunk_score,
                best_snippet,
                vec!["dense_chunk".to_string()],
            )
        })
        .filter(|(_, score, _, _)| *score > 0.0)
        .collect();

    let mut ranked = fuse_with_rrf(&sparse_ranked, &dense_ranked);
    let fused_candidates = ranked.len();

    let seed_titles: Vec<String> = ranked.iter().take(8).map(|row| row.0.clone()).collect();
    let mut graph_boost: BTreeMap<String, f64> = BTreeMap::new();
    for seed in seed_titles {
        if let Some(neighbors) = graph.get(&seed) {
            for neighbor in neighbors {
                *graph_boost.entry(neighbor.clone()).or_insert(0.0) += 0.8;
            }
        }
    }
    for row in &mut ranked {
        if let Some(boost) = graph_boost.get(&row.0) {
            row.1 += *boost;
            row.3.push("graph".to_string());
        }
    }
    ranked.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(Ordering::Equal));

    let results = ranked
        .into_iter()
        .take(limit.max(1))
        .map(|(title, score, snippet, match_kinds)| SearchHit {
            title,
            score,
            snippet,
            match_kinds,
        })
        .collect();
    let debug = SearchDebug {
        query: query.to_string(),
        query_token_count: query_tokens.len(),
        docs_considered: index.docs.len(),
        sparse_candidates: sparse_ranked.len(),
        dense_candidates: dense_ranked.len(),
        fused_candidates,
        graph_nodes: graph.len(),
    };
    (results, debug)
}

fn index_path(root: &Path) -> PathBuf {
    root.join(RAG_DIR).join(RAG_INDEX_FILE)
}

fn read_index(root: &Path) -> Result<RagIndex, String> {
    let path = index_path(root);
    let raw = fs::read_to_string(&path).map_err(|error| error.to_string())?;
    serde_json::from_str(&raw).map_err(|error| error.to_string())
}

fn write_index(root: &Path, index: &RagIndex) -> Result<(), String> {
    let path = index_path(root);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let body = serde_json::to_string_pretty(index).map_err(|error| error.to_string())?;
    fs::write(path, format!("{body}\n")).map_err(|error| error.to_string())
}

fn status_from_index(index: &RagIndex) -> RagStatus {
    let chunks_indexed = index.docs.iter().map(|doc| doc.chunks.len().max(1)).sum();
    RagStatus {
        ready: true,
        docs_indexed: index.docs.len(),
        chunks_indexed,
        last_indexed_at: index.last_indexed_at.clone(),
        mode: index.mode.clone(),
    }
}

fn tokenize_text(text: &str) -> HashSet<String> {
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|token| !token.is_empty())
        .map(|token| token.to_lowercase())
        .collect()
}

fn query_vector(tokens: &HashSet<String>) -> BTreeMap<String, f64> {
    let mut vec = BTreeMap::new();
    for token in tokens {
        *vec.entry(token.clone()).or_insert(0.0) += 1.0;
    }
    vec
}

fn cosine_like(a: &BTreeMap<String, f64>, b: &BTreeMap<String, f64>) -> f64 {
    let mut dot = 0.0;
    let mut an = 0.0;
    let mut bn = 0.0;
    for (k, av) in a {
        an += av * av;
        if let Some(bv) = b.get(k) {
            dot += av * bv;
        }
    }
    for bv in b.values() {
        bn += bv * bv;
    }
    if an <= f64::EPSILON || bn <= f64::EPSILON {
        0.0
    } else {
        dot / (an.sqrt() * bn.sqrt())
    }
}

fn fuse_with_rrf(
    sparse: &[(String, f64, String, Vec<String>)],
    dense: &[(String, f64, String, Vec<String>)],
) -> Vec<(String, f64, String, Vec<String>)> {
    let mut sparse_sorted = sparse.to_vec();
    sparse_sorted.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(Ordering::Equal));
    let mut dense_sorted = dense.to_vec();
    dense_sorted.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(Ordering::Equal));

    let k = 60.0_f64;
    let mut fused: BTreeMap<String, (f64, String, HashSet<String>)> = BTreeMap::new();

    for (rank, row) in sparse_sorted.iter().enumerate() {
        let entry = fused
            .entry(row.0.clone())
            .or_insert_with(|| (0.0, row.2.clone(), HashSet::new()));
        entry.0 += 1.0 / (k + rank as f64 + 1.0);
        for kind in &row.3 {
            entry.2.insert(kind.clone());
        }
        if entry.1.is_empty() {
            entry.1 = row.2.clone();
        }
    }

    for (rank, row) in dense_sorted.iter().enumerate() {
        let entry = fused
            .entry(row.0.clone())
            .or_insert_with(|| (0.0, row.2.clone(), HashSet::new()));
        entry.0 += 1.0 / (k + rank as f64 + 1.0);
        for kind in &row.3 {
            entry.2.insert(kind.clone());
        }
        if entry.1.is_empty() {
            entry.1 = row.2.clone();
        }
    }

    let mut out: Vec<(String, f64, String, Vec<String>)> = fused
        .into_iter()
        .map(|(title, (score, snippet, kinds))| {
            let mut kinds_vec: Vec<String> = kinds.into_iter().collect();
            kinds_vec.sort();
            (title, score, snippet, kinds_vec)
        })
        .collect();
    out.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(Ordering::Equal));
    out
}

fn build_graph(index: &RagIndex) -> BTreeMap<String, HashSet<String>> {
    let titles: HashSet<String> = index.docs.iter().map(|doc| doc.title.clone()).collect();
    let mut graph: BTreeMap<String, HashSet<String>> = BTreeMap::new();
    for doc in &index.docs {
        for linked in &doc.links {
            if titles.contains(linked) {
                graph
                    .entry(doc.title.clone())
                    .or_default()
                    .insert(linked.clone());
                graph
                    .entry(linked.clone())
                    .or_default()
                    .insert(doc.title.clone());
            }
        }
    }
    graph
}

fn extract_bracket_links(text: &str) -> HashSet<String> {
    let mut links = HashSet::new();
    let mut rest = text;
    while let Some(start) = rest.find("[[") {
        let after = &rest[start + 2..];
        let Some(end) = after.find("]]") else {
            break;
        };
        let target = after[..end].trim();
        if !target.is_empty() {
            links.insert(target.to_string());
        }
        rest = &after[end + 2..];
    }
    links
}

fn build_snippet(text: &str, query_tokens: &HashSet<String>) -> String {
    let mut best = String::new();
    let mut best_score = 0_usize;
    for line in text.lines() {
        let lowered = line.to_lowercase();
        let score = query_tokens
            .iter()
            .filter(|token| lowered.contains(token.as_str()))
            .count();
        if score > best_score {
            best = line.trim().to_string();
            best_score = score;
        }
    }
    if best.is_empty() {
        text.lines()
            .find(|line| !line.trim().is_empty())
            .unwrap_or_default()
            .trim()
            .to_string()
    } else {
        best
    }
}

fn chunk_markdown_text(text: &str) -> Vec<RagChunk> {
    let mut chunks = Vec::new();
    let mut current = Vec::new();

    let flush = |chunks: &mut Vec<RagChunk>, current: &mut Vec<String>| {
        if current.is_empty() {
            return;
        }
        let body = current.join("\n").trim().to_string();
        if body.is_empty() {
            current.clear();
            return;
        }
        let ordinal = chunks.len();
        let token_count = tokenize_text(&body.to_lowercase()).len();
        chunks.push(RagChunk {
            ordinal,
            text: body,
            token_count,
        });
        current.clear();
    };

    for line in text.lines() {
        let trimmed = line.trim();
        let is_heading = trimmed.starts_with('#');
        let is_rule = trimmed == "---" || trimmed == "***";
        if (trimmed.is_empty() || is_heading || is_rule) && !current.is_empty() {
            flush(&mut chunks, &mut current);
        }
        if !trimmed.is_empty() {
            current.push(line.to_string());
        }
    }
    if !current.is_empty() {
        flush(&mut chunks, &mut current);
    }

    if chunks.is_empty() {
        chunks.push(RagChunk {
            ordinal: 0,
            text: text.trim().to_string(),
            token_count: tokenize_text(&text.to_lowercase()).len(),
        });
    }
    chunks
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn fields(pairs: &[(&str, &str)]) -> TwFields {
        pairs
            .iter()
            .map(|(k, v)| ((*k).to_string(), (*v).to_string()))
            .collect()
    }

    #[test]
    fn a_drawing_is_found_by_its_labels_not_its_json() {
        let temp = tempdir().unwrap();
        let scene = r##"{"type":"excalidraw","elements":[{"id":"r","type":"rectangle","strokeColor":"#1971c2","roughness":1},{"id":"t","type":"text","text":"Hippocampus consolidates memory"}],"files":{"f1":{"dataURL":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUg"}}}"##;
        let notes = vec![(
            "Arch".to_string(),
            fields(&[
                ("title", "Arch"),
                ("type", "application/vnd.excalidraw+json"),
                ("text", scene),
            ]),
        )];
        let (hits, _) = search(
            temp.path(),
            &notes,
            "hippocampus memory",
            5,
            "20260101000000000",
        )
        .unwrap();
        assert_eq!(hits.first().map(|hit| hit.title.as_str()), Some("Arch"));
        assert!(
            hits[0].snippet.contains("Hippocampus consolidates memory"),
            "snippet: {}",
            hits[0].snippet
        );
        for noise in ["strokeColor roughness", "iVBORw0KGgoAAAANSUhEUg"] {
            let (hits, _) = search(temp.path(), &notes, noise, 5, "20260101000000000").unwrap();
            assert!(hits.is_empty(), "{noise:?} matched the drawing's JSON");
        }
    }

    #[test]
    fn filters_out_system_and_draft_notes() {
        let temp = tempdir().unwrap();
        let notes = vec![
            (
                "$:/System".to_string(),
                fields(&[("title", "$:/System"), ("text", "internal")]),
            ),
            (
                "Draft".to_string(),
                fields(&[("title", "Draft"), ("text", "draft"), ("draft.of", "Real")]),
            ),
            (
                "Real".to_string(),
                fields(&[("title", "Real"), ("text", "real body")]),
            ),
        ];
        let status = ensure_index(temp.path(), &notes, "20260101000000000").unwrap();
        assert_eq!(status.docs_indexed, 1);
    }

    #[test]
    fn search_prefers_semantic_chunk_and_graph_neighbor() {
        let temp = tempdir().unwrap();
        let notes = vec![
            (
                "AI Concepts".to_string(),
                fields(&[
                    ("title", "AI Concepts"),
                    ("text", "Large language models use embeddings and retrieval augmented generation."),
                ]),
            ),
            (
                "Vector Notes".to_string(),
                fields(&[
                    ("title", "Vector Notes"),
                    ("text", "See [[AI Concepts]] for retrieval ideas.\n\nVector stores support nearest-neighbor search."),
                ]),
            ),
            (
                "Shopping".to_string(),
                fields(&[("title", "Shopping"), ("text", "Buy milk and bread.")]),
            ),
        ];
        let (hits, debug) = search(
            temp.path(),
            &notes,
            "natural language retrieval with embeddings",
            5,
            "20260101000000000",
        )
        .unwrap();
        assert!(!hits.is_empty());
        assert!(debug.dense_candidates > 0);
        assert!(debug.sparse_candidates > 0);
        let top_titles: Vec<&str> = hits.iter().map(|h| h.title.as_str()).collect();
        assert!(top_titles.contains(&"AI Concepts"));
        assert!(top_titles.contains(&"Vector Notes"));
        assert!(!top_titles.contains(&"Shopping"));
    }

    #[test]
    fn reindex_updates_status_and_writes_chunks() {
        let temp = tempdir().unwrap();
        let notes = vec![(
            "Chunked".to_string(),
            fields(&[
                ("title", "Chunked"),
                ("text", "# H1\nfirst section\n\n## H2\nsecond section"),
            ]),
        )];
        let status = reindex(temp.path(), &notes, "20260102000000000", "manual_full").unwrap();
        assert_eq!(status.mode, "manual_full");
        assert_eq!(status.docs_indexed, 1);
        assert!(status.chunks_indexed >= 2);
    }
}
