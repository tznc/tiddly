//! The store entry points the criterion benches time. Runs natively:
//! `cargo test -p tiddly-web-core --test bench_api` from src-tauri/.
#![cfg(not(target_arch = "wasm32"))]

use tiddly_web_core::bench::{write_fixture, BenchWiki};

/// `$:/DefaultTiddlers`, `$:/StoryList`, `$:/HistoryList` and `$:/SiteTitle`,
/// which opening a folder without them adds.
const SEEDED_STATE_TIDDLERS: usize = 4;

fn fixture(notes: usize, pdfs: usize) -> (tempfile::TempDir, BenchWiki) {
    let dir = tempfile::tempdir().unwrap();
    write_fixture(dir.path(), notes, pdfs, 1024).unwrap();
    let wiki = BenchWiki::open(dir.path()).unwrap();
    (dir, wiki)
}

#[test]
fn poll_reports_no_edits_when_nothing_changed() {
    let (_dir, mut wiki) = fixture(20, 2);
    let (edits, skinny) = wiki.poll().unwrap();
    assert_eq!(edits, 0);
    assert_eq!(skinny, 22 + SEEDED_STATE_TIDDLERS);
}

#[test]
fn poll_reports_a_file_edited_outside_the_app() {
    let (dir, mut wiki) = fixture(20, 0);
    let path = dir.path().join("tiddlers").join("Note 3.tid");
    let text = std::fs::read_to_string(&path).unwrap();
    std::fs::write(&path, text.replace("Lorem", "Edited")).unwrap();
    let (edits, _) = wiki.poll().unwrap();
    assert_eq!(edits, 1);
    assert!(wiki.get("Note 3").unwrap()["text"].starts_with("Edited"));
}

#[test]
fn put_writes_the_note_and_search_finds_it() {
    let (_dir, mut wiki) = fixture(20, 0);
    wiki.put("Fresh", "zebra crossing").unwrap();
    assert_eq!(wiki.get("Fresh").unwrap()["text"], "zebra crossing");
    assert!(wiki.search("zebra").unwrap() >= 1);
}

#[test]
fn fixture_notes_have_between_50_and_500_words_of_varied_length() {
    let (dir, _wiki) = fixture(200, 0);
    let counts: Vec<usize> = (0..200)
        .map(|i| {
            let file = dir.path().join("tiddlers").join(format!("Note {i}.tid"));
            let text = std::fs::read_to_string(file).unwrap();
            let body = text.split_once("\n\n").unwrap().1;
            body.split_whitespace().count()
        })
        .collect();
    assert!(counts.iter().all(|n| (50..=500).contains(n)), "{counts:?}");
    assert!(counts.iter().any(|n| *n < 100));
    assert!(counts.iter().any(|n| *n > 450));
}
