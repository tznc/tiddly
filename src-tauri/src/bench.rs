//! Entry points for the criterion benches in `web-core/benches/`. Each method
//! does the same store work as the Tauri command it is named after, on a wiki
//! folder on disk. Not an API: only the benches and their tests call it.

use std::path::{Path, PathBuf};

use crate::app_core::WikiStore;
use crate::{rag, tw_timestamp_now, AppResult, TwFields};

pub struct BenchWiki {
    store: WikiStore,
}

impl BenchWiki {
    pub fn open(root: &Path) -> AppResult<Self> {
        Ok(Self {
            store: WikiStore::new(root.to_path_buf())?,
        })
    }

    pub fn root(&self) -> PathBuf {
        self.store.wiki_root().to_path_buf()
    }

    /// `tw_get_skinny_tiddlers`: the syncer's poll. Returns the number of
    /// external edits found and the number of skinny tiddlers sent back.
    pub fn poll(&mut self) -> AppResult<(usize, usize)> {
        let edits = self.store.reload_with_external_edits()?;
        Ok((edits.len(), self.store.get_skinny_tiddlers().len()))
    }

    /// `tw_get_tiddler`.
    pub fn get(&self, title: &str) -> AppResult<TwFields> {
        self.store.get_tiddler(title)
    }

    /// `tw_put_tiddler`: the file write and the search index update.
    pub fn put(&mut self, title: &str, text: &str) -> AppResult<()> {
        let fields = TwFields::from([
            ("title".to_string(), title.to_string()),
            ("text".to_string(), text.to_string()),
        ]);
        self.store.save_tiddler(title, fields)?;
        let saved = self.store.get_tiddler(title)?;
        rag::incremental_upsert(self.store.wiki_root(), title, &saved, &tw_timestamp_now())?;
        Ok(())
    }

    /// `semantic_search`. Returns the number of hits.
    pub fn search(&mut self, query: &str) -> AppResult<usize> {
        self.store.reload_from_disk()?;
        let notes = self.store.search_snapshot();
        let (hits, _) = rag::search(
            self.store.wiki_root(),
            &notes,
            query,
            25,
            &tw_timestamp_now(),
        )?;
        Ok(hits.len())
    }
}

/// Words a fixture note's prose is drawn from.
const VOCABULARY: [&str; 32] = [
    "lorem",
    "ipsum",
    "memory",
    "retrieval",
    "garden",
    "network",
    "river",
    "theory",
    "practice",
    "reading",
    "notes",
    "index",
    "journal",
    "question",
    "answer",
    "pattern",
    "history",
    "design",
    "system",
    "habit",
    "project",
    "review",
    "draft",
    "source",
    "quote",
    "idea",
    "method",
    "result",
    "summary",
    "outline",
    "link",
    "archive",
];

/// Body of note `i`: 50 to 500 words, the length spread across notes, ending
/// with links to two other notes. Starts with "Lorem" so tests can edit it.
fn note_body(i: usize, notes: usize) -> String {
    let words = 50 + (i * 197) % 451;
    let links = format!(
        "See [[Note {}]] and [[Note {}]].",
        (i + 1) % notes,
        (i * 7) % notes
    );
    let mut body = String::from("Lorem");
    for j in 1..words - links.split_whitespace().count() {
        body.push(' ');
        body.push_str(VOCABULARY[(i * 31 + j * 17) % VOCABULARY.len()]);
    }
    format!("{body}.\n{links}")
}

/// Writes a native wiki of `notes` linked, tagged `.tid` notes of 50 to 500
/// words and `pdfs` PDF attachments of `pdf_bytes` each under `root/tiddlers/`.
pub fn write_fixture(
    root: &Path,
    notes: usize,
    pdfs: usize,
    pdf_bytes: usize,
) -> std::io::Result<()> {
    let dir = root.join("tiddlers");
    std::fs::create_dir_all(&dir)?;
    for i in 0..notes {
        let text = format!(
            "title: Note {i}\ntags: topic{} [[Shared Tag]]\ntype: text/vnd.tiddlywiki\nmodified: 20260101000000000\nrevision: 1\n\n{}\n",
            i % 50,
            note_body(i, notes),
        );
        std::fs::write(dir.join(format!("Note {i}.tid")), text)?;
    }
    let pdf: Vec<u8> = (0..pdf_bytes).map(|n| (n % 251) as u8).collect();
    for i in 0..pdfs {
        std::fs::write(dir.join(format!("Paper {i}.pdf")), &pdf)?;
    }
    Ok(())
}
