//! Search data stays in memory only for the wikis that a window has open.

use std::path::{Path, PathBuf};

use super::{AppCore, PlatformMode};
use crate::{rag, tw_timestamp_now};

fn app() -> (tempfile::TempDir, AppCore) {
    let temp = tempfile::tempdir().unwrap();
    let core = AppCore::new(temp.path().join("data"), PlatformMode::Desktop).unwrap();
    (temp, core)
}

fn search(core: &mut AppCore, window: &str) -> usize {
    let (root, notes) = core.search_notes_on_disk(window).unwrap();
    let now = tw_timestamp_now();
    rag::search(&root, &notes, "getting started", 5, &now)
        .unwrap()
        .0
        .len()
}

fn open(core: &mut AppCore, path: &Path, window: &str) -> PathBuf {
    core.open_desktop_path_for_window(path.to_path_buf(), window)
        .unwrap();
    assert!(search(core, window) > 0);
    std::fs::canonicalize(path).unwrap()
}

fn cached(roots: &[&PathBuf]) -> usize {
    roots.iter().filter(|root| rag::is_cached(root)).count()
}

#[test]
fn only_the_open_wiki_keeps_its_search_data() {
    let (temp, mut core) = app();
    let a = open(&mut core, &temp.path().join("a"), "main");
    let b = open(&mut core, &temp.path().join("b"), "main");
    assert_eq!((cached(&[&a, &b]), rag::is_cached(&b)), (1, true));
    // The graph indexes each wiki that was opened, also one that is not open any more.
    core.indexed_connection().unwrap();
    assert!(!rag::is_cached(&a));
    // A search still running for a wiki that was switched away from.
    let (hits, _) = rag::search(&a, &[], "getting started", 5, &tw_timestamp_now()).unwrap();
    assert!(!hits.is_empty() && !rag::is_cached(&a));
    core.detach_window_binding("main");
    assert_eq!(cached(&[&a, &b]), 0);
    let a = open(&mut core, &temp.path().join("a"), "main");
    assert!(rag::is_cached(&a));
}

#[test]
fn a_wiki_keeps_its_data_while_one_of_its_windows_is_open() {
    let (temp, mut core) = app();
    let a = open(&mut core, &temp.path().join("a"), "main");
    // The same folder by another path.
    #[cfg(unix)]
    let other = {
        std::os::unix::fs::symlink(&a, temp.path().join("link")).unwrap();
        temp.path().join("link/")
    };
    #[cfg(not(unix))]
    let other = a.clone();
    open(&mut core, &other, "note1");
    let b = open(&mut core, &temp.path().join("b"), "w2");
    assert_eq!(cached(&[&a, &b]), 2);
    core.detach_window_binding("main");
    assert_eq!(cached(&[&a, &b]), 2);
    core.detach_window_binding("note1");
    assert_eq!((cached(&[&a, &b]), rag::is_cached(&b)), (1, true));
}

#[test]
fn a_subwiki_and_its_main_wiki_follow_the_window() {
    let (temp, mut core) = app();
    let main = open(&mut core, &temp.path().join("main"), "main");
    let part = main.join("part");
    let sub = core.subwiki_add(main.join("part"), "Part").unwrap();
    core.subwiki_switch(Some(sub.id.clone())).unwrap();
    search(&mut core, "main");
    assert_eq!(cached(&[&main, &part]), 2);
    core.subwiki_switch(None).unwrap();
    assert_eq!((cached(&[&main, &part]), rag::is_cached(&main)), (1, true));
}
