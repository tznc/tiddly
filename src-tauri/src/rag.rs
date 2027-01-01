use std::{
    cmp::Ordering,
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::{mpsc, Arc, Mutex, OnceLock, PoisonError},
    time::{Duration, SystemTime},
};

use serde::{Deserialize, Serialize};

use crate::sync::change::has_binary_text;
use crate::TwFields;

const RAG_DIR: &str = ".tiddly";
const RAG_INDEX_FILE: &str = "rag-index.json";
/// Bumped when indexed text or tags change, so stored indexes rebuild (2: drawings index their
/// labels, not JSON; 3: a tag with spaces is one tag; 4: images, PDFs and other files index no text).
const RAG_VERSION: u32 = 4;
/// How long saving must pause before the changed index is written.
const WRITE_AFTER: Duration = Duration::from_secs(2);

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
    match read_index(root) {
        Ok(index) if index.index.version == RAG_VERSION => {
            return Ok(status_from_index(&index.index));
        }
        _ => {}
    }
    let index = build_index(notes, now, "startup");
    let index = write_index(root, index)?;
    Ok(status_from_index(&index.index))
}

pub fn reindex(
    root: &Path,
    notes: &[(String, TwFields)],
    now: &str,
    mode: &str,
) -> Result<RagStatus, String> {
    let index = build_index(notes, now, mode);
    let index = write_index(root, index)?;
    Ok(status_from_index(&index.index))
}

pub fn incremental_upsert(
    root: &Path,
    title: &str,
    fields: &TwFields,
    now: &str,
) -> Result<RagStatus, String> {
    update_docs(
        root,
        BTreeMap::from([(title, doc_from_fields(title, fields))]),
        now,
    )
}

/// `incremental_upsert` for many notes, with one write of the index file.
pub fn incremental_upsert_all(
    root: &Path,
    notes: &[(String, TwFields)],
    now: &str,
) -> Result<RagStatus, String> {
    let changes = notes
        .iter()
        .map(|(title, fields)| (title.as_str(), doc_from_fields(title, fields)))
        .collect();
    update_docs(root, changes, now)
}

pub fn incremental_delete(root: &Path, title: &str, now: &str) -> Result<RagStatus, String> {
    update_docs(root, BTreeMap::from([(title, None)]), now)
}

/// Replaces each title's doc, or drops it for `None`. When no title has or had a doc (a state
/// tiddler, a draft), the index and what searching prepared from it stay as they are. Without
/// an index there is nothing to change: the next open or search builds one from all notes,
/// where one made here would hold only these.
fn update_docs(
    root: &Path,
    changes: BTreeMap<&str, Option<RagDoc>>,
    now: &str,
) -> Result<RagStatus, String> {
    let empty = || RagIndex {
        version: RAG_VERSION,
        mode: "incremental".to_string(),
        last_indexed_at: now.to_string(),
        docs: Vec::new(),
    };
    if changes.values().all(Option::is_none) {
        let Ok(current) = read_index(root) else {
            return Ok(status_from_index(&empty()));
        };
        let indexed = |doc: &RagDoc| changes.contains_key(doc.title.as_str());
        if !current.index.docs.iter().any(indexed) {
            return Ok(status_from_index(&current.index));
        }
    }
    let Ok(mut index) = take_index(root) else {
        return Ok(status_from_index(&empty()));
    };
    index
        .docs
        .retain(|doc| !changes.contains_key(doc.title.as_str()));
    index.docs.extend(changes.into_values().flatten());
    index.last_indexed_at = now.to_string();
    index.mode = "incremental".to_string();
    let index = write_later(root, index)?;
    Ok(status_from_index(&index.index))
}

pub fn search(
    root: &Path,
    notes: &[(String, TwFields)],
    query: &str,
    limit: usize,
    now: &str,
) -> Result<(Vec<SearchHit>, SearchDebug), String> {
    let index = match read_index(root) {
        Ok(index) if index.index.version == RAG_VERSION => index,
        _ => write_index(root, build_index(notes, now, "startup"))?,
    };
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
    // A file such as an image or PDF is found by its title and tags: its text is base64.
    let text = if has_binary_text(fields) {
        String::new()
    } else {
        crate::app_core::indexable_text(fields)
    };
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
    let mut tags = crate::app_core::parse_tw_tags_field(value.map_or("", String::as_str));
    tags.retain(|tag| !tag.starts_with("$:/"));
    tags
}

/// Whether every word of the query starts a word of the note, in any order:
/// 3 in the title, 2 in the title and tags, 1 only with the text, 0 not all found.
/// All arguments are lowercase. `matchRank` in search-entries.ts is the same rule;
/// both run search-match.cases.json.
fn match_rank(query: &str, title: &str, tags: &str, text: &str) -> u8 {
    let starts_word = |haystack: &str, word: &str| {
        haystack
            .match_indices(word)
            .any(|(at, _)| !haystack[..at].ends_with(char::is_alphanumeric))
    };
    let found = |haystacks: &[&str]| {
        query
            .split_whitespace()
            .all(|word| haystacks.iter().any(|hay| starts_word(hay, word)))
    };
    if query.trim().is_empty() {
        0
    } else if found(&[title]) {
        3
    } else if found(&[title, tags]) {
        2
    } else {
        u8::from(found(&[title, tags, text]))
    }
}

fn search_index(
    searchable: &Searchable,
    query: &str,
    limit: usize,
) -> (Vec<SearchHit>, SearchDebug) {
    let index = &searchable.index;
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
    let Prepared {
        docs: prepared,
        graph,
    } = searchable.prepared();
    // Notes with every word in their title (3) or title and tags (2) lead the results.
    let mut leading: HashMap<&str, u8> = HashMap::new();
    let sparse_ranked: Vec<(String, f64, String, Vec<String>)> = index
        .docs
        .iter()
        .zip(prepared)
        .filter_map(|(doc, lower)| {
            let mut score = 0.0_f64;
            let mut kinds = Vec::new();

            if lower.title.contains(&q) {
                score += 5.0;
                kinds.push("title".to_string());
            }
            if lower.text.contains(&q) {
                score += 3.0;
                kinds.push("body_phrase".to_string());
            }
            if lower.tags.contains(&q) {
                score += 2.0;
                kinds.push("tag".to_string());
            }
            let overlap = query_tokens
                .iter()
                .filter(|token| {
                    lower.tokens.contains(*token) || lower.title.contains(token.as_str())
                })
                .count();
            if overlap > 0 {
                score += (overlap as f64) * 1.2;
                kinds.push("token_overlap".to_string());
            }
            let rank = match_rank(&q, &lower.title, &lower.tags, &lower.text);
            if rank > 0 {
                score += 1.0;
                kinds.push(["token_overlap", "tag", "title"][usize::from(rank - 1)].to_string());
            }
            if rank > 1 {
                leading.insert(&doc.title, rank);
            }
            (score > 0.0).then(|| {
                (
                    doc.title.clone(),
                    score,
                    build_snippet(&doc.text, &query_tokens),
                    kinds,
                )
            })
        })
        .collect();

    let dense_ranked: Vec<(String, f64, String, Vec<String>)> = index
        .docs
        .iter()
        .zip(prepared)
        .filter_map(|(doc, lower)| {
            let mut best_chunk_score = 0.0_f64;
            let mut best_snippet = "";
            for (chunk, chunk_tokens) in doc.chunks.iter().zip(&lower.chunk_tokens) {
                let score = token_cosine(&query_tokens, chunk_tokens);
                if score > best_chunk_score {
                    best_chunk_score = score;
                    best_snippet = &chunk.text;
                }
            }
            if best_chunk_score <= 0.0 {
                return None;
            }
            let snippet = if best_snippet.trim().is_empty() {
                build_snippet(&doc.text, &query_tokens)
            } else {
                best_snippet.to_string()
            };
            Some((
                doc.title.clone(),
                best_chunk_score,
                snippet,
                vec!["dense_chunk".to_string()],
            ))
        })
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
    let lead = |title: &str| leading.get(title).copied().unwrap_or(0);
    ranked.sort_by(|a, b| {
        lead(&b.0)
            .cmp(&lead(&a.0))
            .then_with(|| b.1.partial_cmp(&a.1).unwrap_or(Ordering::Equal))
    });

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

/// Size and modification time of an index file.
type IndexStamp = (u64, SystemTime);

/// An index with the lowercased text and token sets that searching needs,
/// worked out once on the first search rather than on every query.
struct Searchable {
    index: RagIndex,
    prepared: OnceLock<Prepared>,
}

struct Prepared {
    docs: Vec<PreparedDoc>,
    graph: BTreeMap<String, HashSet<String>>,
}

struct PreparedDoc {
    title: String,
    text: String,
    tags: String,
    tokens: HashSet<String>,
    chunk_tokens: Vec<HashSet<String>>,
}

impl Searchable {
    fn new(index: RagIndex) -> Self {
        Self {
            index,
            prepared: OnceLock::new(),
        }
    }

    fn prepared(&self) -> &Prepared {
        self.prepared.get_or_init(|| Prepared {
            docs: self
                .index
                .docs
                .iter()
                .map(|doc| {
                    let text = doc.text.to_lowercase();
                    PreparedDoc {
                        title: doc.title.to_lowercase(),
                        tags: doc.tags.join(" ").to_lowercase(),
                        tokens: tokenize_text(&text),
                        text,
                        chunk_tokens: doc
                            .chunks
                            .iter()
                            .map(|chunk| tokenize_text(&chunk.text.to_lowercase()))
                            .collect(),
                    }
                })
                .collect(),
            graph: build_graph(&self.index),
        })
    }
}

/// Parsed index files by path, with the stamp of the file each was read
/// from or written to, so a search does not parse the file again. Without
/// a stamp, the index has changed and only memory holds it.
#[derive(Default)]
struct IndexCache {
    entries: HashMap<PathBuf, (Option<IndexStamp>, Arc<Searchable>)>,
    /// Wikis that no window has open: only an unwritten index of theirs is kept.
    closed: HashSet<PathBuf>,
}

impl IndexCache {
    /// Keeps an index that its file holds too, unless the wiki is closed.
    fn keep(&mut self, path: PathBuf, stamp: IndexStamp, index: Arc<Searchable>) {
        if self.closed.contains(&path) {
            self.entries.remove(&path);
        } else {
            self.entries.insert(path, (Some(stamp), index));
        }
    }
}

fn index_cache() -> &'static Mutex<IndexCache> {
    static CACHE: OnceLock<Mutex<IndexCache>> = OnceLock::new();
    CACHE.get_or_init(Mutex::default)
}

/// Says whether a window has the wiki at `root` open. Closing it frees its search
/// data, or leaves that to [`flush`] when the index is not written yet.
pub fn set_open(root: &Path, open: bool) {
    let path = index_path(root);
    let mut cache = index_cache().lock().unwrap_or_else(PoisonError::into_inner);
    if open {
        cache.closed.remove(&path);
        return;
    }
    if matches!(cache.entries.get(&path), Some((Some(_), _))) {
        let entry = cache.entries.remove(&path);
        // Freeing a large wiki takes a while, and a wiki switch must not wait for it.
        // Where there are no threads (wasm), a failed spawn frees it here.
        let _ = std::thread::Builder::new().spawn(move || drop(entry));
    }
    cache.closed.insert(path);
}

#[cfg(test)]
pub(crate) fn is_cached(root: &Path) -> bool {
    let cache = index_cache().lock().unwrap();
    cache.entries.contains_key(&index_path(root))
}

fn index_stamp(path: &Path) -> Option<IndexStamp> {
    let meta = fs::metadata(path).ok()?;
    Some((meta.len(), meta.modified().ok()?))
}

fn read_index(root: &Path) -> Result<Arc<Searchable>, String> {
    let path = index_path(root);
    let mut cache = index_cache().lock().map_err(|error| error.to_string())?;
    // Under the lock: the writer thread replaces the file and its stamp together.
    let stamp = index_stamp(&path);
    if let Some((cached, index)) = cache.entries.get(&path) {
        if cached.is_none() || *cached == stamp {
            return Ok(index.clone());
        }
    }
    cache.entries.remove(&path);
    let raw = fs::read_to_string(&path).map_err(|error| error.to_string())?;
    let index = Arc::new(Searchable::new(
        serde_json::from_str(&raw).map_err(|error| error.to_string())?,
    ));
    if let Some(stamp) = stamp {
        cache.keep(path, stamp, index.clone());
    }
    Ok(index)
}

/// The index to change and write back, without copying the cached one
/// when nothing else holds it.
fn take_index(root: &Path) -> Result<RagIndex, String> {
    let index = read_index(root)?;
    if let Ok(mut cache) = index_cache().lock() {
        cache.entries.remove(&index_path(root));
    }
    Ok(Arc::try_unwrap(index).map_or_else(|shared| shared.index.clone(), |owned| owned.index))
}

fn write_file(path: &Path, index: &RagIndex) -> Result<(), String> {
    #[cfg(test)]
    tests::WRITES.with(|writes| writes.set(writes.get() + 1));
    let body = serde_json::to_string(index).map_err(|error| error.to_string())?;
    fs::write(path, format!("{body}\n")).map_err(|error| error.to_string())
}

/// Held while an index file is replaced, so an older index never lands on a newer one.
static WRITING: Mutex<()> = Mutex::new(());

fn write_index(root: &Path, index: RagIndex) -> Result<Arc<Searchable>, String> {
    let _writing = WRITING.lock().unwrap_or_else(PoisonError::into_inner);
    let path = index_path(root);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    write_file(&path, &index)?;
    let index = Arc::new(Searchable::new(index));
    if let (Some(stamp), Ok(mut cache)) = (index_stamp(&path), index_cache().lock()) {
        cache.keep(path, stamp, index.clone());
    }
    Ok(index)
}

/// Keeps a changed index in memory for the writer thread, so a save does not wait for the
/// whole file. The old file is removed first: after a crash, or a quit before the write,
/// the next open or search finds none and builds it from the notes.
fn write_later(root: &Path, index: RagIndex) -> Result<Arc<Searchable>, String> {
    let path = index_path(root);
    match fs::remove_file(&path) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
            return write_index(root, index);
        }
        _ => {}
    }
    let index = Arc::new(Searchable::new(index));
    index_cache()
        .lock()
        .map_err(|error| error.to_string())?
        .entries
        .insert(path, (None, index.clone()));
    wake_writer();
    Ok(index)
}

fn wake_writer() {
    static WRITER: OnceLock<mpsc::Sender<()>> = OnceLock::new();
    let writer = WRITER.get_or_init(|| {
        let (sender, changes) = mpsc::channel();
        std::thread::spawn(move || {
            while changes.recv().is_ok() {
                while changes.recv_timeout(WRITE_AFTER).is_ok() {}
                flush();
            }
        });
        sender
    });
    let _ = writer.send(());
}

/// Writes the indexes that only memory holds. The app also calls this as it exits.
pub fn flush() {
    let _writing = WRITING.lock().unwrap_or_else(PoisonError::into_inner);
    let Ok(cache) = index_cache().lock() else {
        return;
    };
    let unwritten: Vec<_> = cache
        .entries
        .iter()
        .filter(|(_, (stamp, _))| stamp.is_none())
        .map(|(path, (_, index))| (path.clone(), index.clone()))
        .collect();
    drop(cache);
    for (path, index) in unwritten {
        // Not `create_dir_all`: a wiki folder that is gone stays gone.
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir(parent);
        }
        // Renamed into place, so a crash leaves no half-written index.
        let temp = path.with_extension("json.tmp");
        let written = write_file(&temp, &index.index);
        let Ok(mut cache) = index_cache().lock() else {
            return;
        };
        // A save during the write made this one stale: the writer comes back for the newer.
        let latest = cache
            .entries
            .get(&path)
            .is_some_and(|(_, latest)| Arc::ptr_eq(latest, &index));
        if written.is_ok() && latest && fs::rename(&temp, &path).is_ok() {
            if let Some(stamp) = index_stamp(&path) {
                cache.keep(path, stamp, index.clone());
            }
        } else {
            // The wiki folder is gone. Another one at this path must not get this index.
            if latest && !path.parent().is_some_and(Path::is_dir) {
                cache.entries.remove(&path);
            }
            let _ = fs::remove_file(&temp);
        }
    }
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

/// Cosine similarity of two token sets, each token weighted 1.
fn token_cosine(query: &HashSet<String>, chunk: &HashSet<String>) -> f64 {
    if query.is_empty() || chunk.is_empty() {
        return 0.0;
    }
    let dot = query.iter().filter(|token| chunk.contains(*token)).count() as f64;
    dot / ((query.len() as f64).sqrt() * (chunk.len() as f64).sqrt())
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

    fn note(title: &str, text: &str) -> (String, TwFields) {
        (
            title.to_string(),
            fields(&[("title", title), ("text", text)]),
        )
    }

    const NOW: &str = "20260101000000000";

    /// An empty index, as opening an empty wiki leaves it.
    fn indexed() -> tempfile::TempDir {
        let temp = tempdir().unwrap();
        reindex(temp.path(), &[], NOW, "manual").unwrap();
        temp
    }

    /// Until dropped, no other test's flush writes this test's index.
    fn no_flush() -> std::sync::MutexGuard<'static, ()> {
        WRITING.lock().unwrap_or_else(PoisonError::into_inner)
    }

    thread_local! {
        /// How often this test's thread wrote an index file.
        pub(super) static WRITES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
    }

    fn writes() -> usize {
        WRITES.with(std::cell::Cell::get)
    }

    #[test]
    fn an_image_or_pdf_is_found_by_its_title_and_its_base64_is_not_indexed() {
        for type_ in ["image/png", "application/pdf", "audio/mpeg"] {
            let temp = indexed();
            let binary = fields(&[("type", type_), ("text", "iVBORw0KGgo")]);
            incremental_upsert(temp.path(), "Scan", &binary, NOW).unwrap();
            flush();
            let raw = fs::read_to_string(index_path(temp.path())).unwrap();
            assert!(!raw.contains("iVBORw0KGgo"), "{raw}");
            let (hits, _) = search(temp.path(), &[], "scan", 5, NOW).unwrap();
            assert_eq!(hits.len(), 1);
            assert_eq!(hits[0].snippet, "");
        }
    }

    #[test]
    fn an_svg_is_found_by_its_words_because_its_text_is_xml() {
        let temp = indexed();
        let svg = fields(&[
            ("type", "image/svg+xml"),
            ("text", "<svg><text>heron</text></svg>"),
        ]);
        incremental_upsert(temp.path(), "Drawing", &svg, NOW).unwrap();
        let (hits, _) = search(temp.path(), &[], "heron", 5, NOW).unwrap();
        assert_eq!(hits.len(), 1);
    }

    #[test]
    fn opening_the_wiki_rebuilds_an_index_that_holds_base64() {
        let temp = tempdir().unwrap();
        let mut old = build_index(&[note("Scan", "iVBORw0KGgo")], NOW, "incremental");
        old.version = 2;
        write_index(temp.path(), old).unwrap();
        let binary = fields(&[("type", "image/png"), ("text", "iVBORw0KGgo")]);
        ensure_index(temp.path(), &[("Scan".to_string(), binary)], NOW).unwrap();
        let raw = fs::read_to_string(index_path(temp.path())).unwrap();
        assert!(!raw.contains("iVBORw0KGgo"), "{raw}");
    }

    #[test]
    fn a_change_to_nothing_indexed_writes_nothing_and_keeps_what_search_prepared() {
        let temp = tempdir().unwrap();
        let draft = fields(&[("text", "typing"), ("draft.of", "Note")]);
        incremental_delete(temp.path(), "Draft of 'Note'", NOW).unwrap();
        assert!(!index_path(temp.path()).exists());
        reindex(temp.path(), &[], NOW, "manual").unwrap();
        incremental_upsert(temp.path(), "Note", &fields(&[("text", "hello")]), NOW).unwrap();
        search(temp.path(), &[], "hello", 5, NOW).unwrap();
        let (cached, before) = (read_index(temp.path()).unwrap(), writes());
        incremental_upsert(
            temp.path(),
            "$:/StoryList",
            &fields(&[("list", "Note")]),
            NOW,
        )
        .unwrap();
        incremental_upsert(temp.path(), "Draft of 'Note'", &draft, NOW).unwrap();
        incremental_delete(temp.path(), "Draft of 'Note'", NOW).unwrap();
        assert_eq!(writes() - before, 0);
        assert!(Arc::ptr_eq(&cached, &read_index(temp.path()).unwrap()));
        assert!(cached.prepared.get().is_some());
    }

    #[test]
    fn saving_notes_does_not_write_the_index_file() {
        let temp = tempdir().unwrap();
        reindex(temp.path(), &[note("A", "old")], NOW, "manual").unwrap();
        let before = writes();
        for round in 0..20 {
            let text = fields(&[("text", &format!("round {round}"))]);
            incremental_upsert(temp.path(), "A", &text, NOW).unwrap();
        }
        assert_eq!(writes() - before, 0);
        flush();
        let raw = fs::read_to_string(index_path(temp.path())).unwrap();
        assert!(raw.contains("round 19"), "{raw}");
    }

    #[test]
    fn a_crash_before_the_write_leaves_no_stale_index() {
        let temp = tempdir().unwrap();
        let notes = [note("A", "heron")];
        reindex(temp.path(), &[note("A", "egret")], NOW, "manual").unwrap();
        let no_flush = no_flush();
        incremental_upsert(temp.path(), "A", &notes[0].1, NOW).unwrap();
        // The crash: memory is lost.
        index_cache()
            .lock()
            .unwrap()
            .entries
            .remove(&index_path(temp.path()));
        assert!(!index_path(temp.path()).exists());
        // A save before any search must not start an index that holds only its note.
        incremental_upsert(temp.path(), "B", &fields(&[("text", "ibis")]), NOW).unwrap();
        assert!(!index_path(temp.path()).exists());
        drop(no_flush);
        let found = |query| search(temp.path(), &notes, query, 5, NOW).unwrap().0.len();
        assert_eq!((found("heron"), found("egret")), (1, 0));
    }

    #[test]
    fn closing_a_wiki_keeps_its_unwritten_index_until_it_is_written() {
        let temp = tempdir().unwrap();
        let root = temp.path();
        reindex(root, &[note("A", "old")], NOW, "manual").unwrap();
        let no_flush = no_flush();
        incremental_upsert(root, "A", &fields(&[("text", "heron")]), NOW).unwrap();
        set_open(root, false);
        assert!(is_cached(root));
        // A save that finishes after the wiki is closed is not lost either.
        incremental_upsert(root, "B", &fields(&[("text", "ibis")]), NOW).unwrap();
        assert!(is_cached(root));
        drop(no_flush);
        flush();
        let raw = fs::read_to_string(index_path(root)).unwrap();
        assert!(raw.contains("heron") && raw.contains("ibis"), "{raw}");
        assert!(!is_cached(root));
        assert_eq!(search(root, &[], "ibis", 5, NOW).unwrap().0.len(), 1);
        assert!(!is_cached(root));
    }

    #[test]
    fn a_wiki_folder_that_is_gone_is_not_made_again() {
        let temp = tempdir().unwrap();
        let root = temp.path().join("wiki");
        reindex(&root, &[], NOW, "manual").unwrap();
        let no_flush = no_flush();
        incremental_upsert(&root, "A", &fields(&[("text", "heron")]), NOW).unwrap();
        fs::remove_dir_all(&root).unwrap();
        drop(no_flush);
        flush();
        assert!(!root.exists());
        // Another wiki at the same path does not get the old one's index.
        fs::create_dir(&root).unwrap();
        let notes = [note("B", "egret")];
        let found = |query| search(&root, &notes, query, 5, NOW).unwrap().0.len();
        assert_eq!((found("heron"), found("egret")), (0, 1));
    }

    #[test]
    fn many_notes_are_indexed_at_once() {
        let temp = indexed();
        incremental_upsert(temp.path(), "A", &fields(&[("text", "old")]), NOW).unwrap();
        let notes = [note("A", "new"), note("B", "two"), note("$:/C", "system")];
        let status = incremental_upsert_all(temp.path(), &notes, NOW).unwrap();
        assert_eq!(status.docs_indexed, 2);
        assert_eq!(search(temp.path(), &[], "old", 5, NOW).unwrap().0.len(), 0);
    }

    #[test]
    fn search_sees_an_index_file_replaced_on_disk() {
        let temp = tempdir().unwrap();
        let notes = vec![note("Zebra", "stripes")];
        assert_eq!(
            search(temp.path(), &notes, "stripes", 5, NOW)
                .unwrap()
                .0
                .len(),
            1
        );
        reindex(temp.path(), &[note("Lion", "mane")], NOW, "manual_full").unwrap();
        assert!(search(temp.path(), &notes, "stripes", 5, NOW)
            .unwrap()
            .0
            .is_empty());
        fs::remove_file(index_path(temp.path())).unwrap();
        assert_eq!(
            search(temp.path(), &notes, "stripes", 5, NOW)
                .unwrap()
                .0
                .len(),
            1
        );
    }

    #[test]
    fn saving_a_state_tiddler_leaves_the_index_file_alone() {
        let temp = indexed();
        incremental_upsert(temp.path(), "Note", &fields(&[("text", "hello")]), NOW).unwrap();
        flush();
        let before = fs::metadata(index_path(temp.path()))
            .unwrap()
            .modified()
            .unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        incremental_upsert(
            temp.path(),
            "$:/StoryList",
            &fields(&[("list", "Note")]),
            NOW,
        )
        .unwrap();
        let after = fs::metadata(index_path(temp.path()))
            .unwrap()
            .modified()
            .unwrap();
        assert_eq!(before, after);
    }

    #[test]
    fn upserts_and_deletes_are_searchable_at_once() {
        let temp = indexed();
        incremental_upsert(
            temp.path(),
            "Owl",
            &fields(&[("text", "nocturnal bird")]),
            NOW,
        )
        .unwrap();
        assert_eq!(
            search(temp.path(), &[], "nocturnal", 5, NOW)
                .unwrap()
                .0
                .len(),
            1
        );
        incremental_delete(temp.path(), "Owl", NOW).unwrap();
        assert!(search(temp.path(), &[], "nocturnal", 5, NOW)
            .unwrap()
            .0
            .is_empty());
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

    #[test]
    fn words_rank_by_where_they_are_found() {
        #[derive(Deserialize)]
        struct Case {
            query: String,
            title: String,
            tags: Vec<String>,
            text: String,
            rank: u8,
        }
        let cases: Vec<Case> = serde_json::from_str(include_str!(
            "../../src/wiki/plugins/tiddly-cmdk/search-match.cases.json"
        ))
        .unwrap();
        for case in cases {
            let rank = match_rank(
                &case.query.to_lowercase(),
                &case.title.to_lowercase(),
                &case.tags.join(" ").to_lowercase(),
                &case.text.to_lowercase(),
            );
            assert_eq!(rank, case.rank, "{:?} on {:?}", case.query, case.title);
        }
    }

    #[test]
    fn notes_with_every_word_in_title_or_tags_come_first() {
        let tagged = |title: &str, tags: &str, text: &str| {
            let (title, mut fields) = note(title, text);
            fields.insert("tags".to_string(), tags.to_string());
            (title, fields)
        };
        let notes = vec![
            note("Shed", "The heavy shelf holds spice jars."),
            note("Market", "He sells spice there."),
            tagged("Hello", "spice $:/secret", "A greeting."),
            tagged("Trip", "[[spice route]] [[heritage walk]]", "Ferry."),
            note("Spice heap", "Compost."),
        ];
        let temp = tempdir().unwrap();
        let titles = |query: &str| -> Vec<String> {
            let hits = search(temp.path(), &notes, query, 10, NOW).unwrap().0;
            hits.into_iter().map(|hit| hit.title).collect()
        };
        assert_eq!(titles("spice he")[0], "Spice heap");
        let mut tagged_next = titles("spice he")[1..3].to_vec();
        tagged_next.sort();
        assert_eq!(tagged_next, ["Hello", "Trip"]);
        assert_eq!(titles("route herit"), ["Trip"]);
        assert!(titles("secret").is_empty());
    }
}
