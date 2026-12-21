//! Watches the folders of open wikis and reports which windows show a wiki
//! whose files changed, so the syncer can reload at once instead of waiting
//! for its next poll. The poll stays as a fallback for missed events.

use std::{
    collections::{HashMap, HashSet},
    path::{Component, Path, PathBuf},
    sync::{
        mpsc::{channel, RecvTimeoutError, Sender},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};

use notify::{recommended_watcher, RecommendedWatcher, RecursiveMode, Watcher};

/// Longest a burst of changes can hold back a report.
const MAX_WAIT: Duration = Duration::from_secs(2);

/// Whether a change at `path` inside the wiki at `root` can change a
/// tiddler. Skips dot directories (the search index in `.tiddly/`, `.git/`,
/// the app's own state dirs) and editor lock, backup and autosave files.
pub(crate) fn is_wiki_content(root: &Path, path: &Path) -> bool {
    let Ok(relative) = path.strip_prefix(root) else {
        return false;
    };
    let mut parts = relative.components().peekable();
    if parts.peek().is_none() {
        return false;
    }
    parts.all(|part| match part {
        Component::Normal(name) => {
            let name = name.to_string_lossy();
            !name.starts_with('.')
                && !name.ends_with('~')
                && !(name.len() > 1 && name.starts_with('#') && name.ends_with('#'))
        }
        _ => false,
    })
}

/// Wiki root → labels of the windows that show it.
pub(crate) type WindowsByRoot = HashMap<PathBuf, Vec<String>>;

pub(crate) struct WikiWatch {
    watchers: HashMap<PathBuf, RecommendedWatcher>,
    windows: Arc<Mutex<WindowsByRoot>>,
    changed: Sender<PathBuf>,
}

impl WikiWatch {
    /// Calls `report` with the window labels of each wiki whose files
    /// changed, once the changes have paused for `quiet`.
    pub(crate) fn new(quiet: Duration, report: impl Fn(Vec<String>) + Send + 'static) -> Self {
        let (changed, roots) = channel::<PathBuf>();
        let windows = Arc::new(Mutex::new(WindowsByRoot::new()));
        let lookup = windows.clone();
        thread::spawn(move || {
            while let Ok(first) = roots.recv() {
                let started = Instant::now();
                let mut pending = HashSet::from([first]);
                loop {
                    match roots.recv_timeout(quiet) {
                        Ok(root) => {
                            pending.insert(root);
                            if started.elapsed() >= MAX_WAIT {
                                break;
                            }
                        }
                        Err(RecvTimeoutError::Timeout) => break,
                        Err(RecvTimeoutError::Disconnected) => return,
                    }
                }
                let Ok(windows) = lookup.lock() else { return };
                for root in pending {
                    if let Some(labels) = windows.get(&root) {
                        report(labels.clone());
                    }
                }
            }
        });
        Self {
            watchers: HashMap::new(),
            windows,
            changed,
        }
    }

    /// Watches exactly the roots in `wanted` and remembers their windows.
    pub(crate) fn reconcile(&mut self, wanted: WindowsByRoot) {
        self.watchers.retain(|root, _| wanted.contains_key(root));
        for root in wanted.keys() {
            if self.watchers.contains_key(root) {
                continue;
            }
            if let Some(watcher) = self.watch(root) {
                self.watchers.insert(root.clone(), watcher);
            }
        }
        if let Ok(mut windows) = self.windows.lock() {
            *windows = wanted;
        }
    }

    fn watch(&self, root: &Path) -> Option<RecommendedWatcher> {
        let changed = self.changed.clone();
        let owned_root = root.to_path_buf();
        let mut watcher = recommended_watcher(move |event: notify::Result<notify::Event>| {
            let Ok(event) = event else { return };
            if event
                .paths
                .iter()
                .any(|path| is_wiki_content(&owned_root, path))
            {
                let _ = changed.send(owned_root.clone());
            }
        })
        .map_err(|error| eprintln!("[tiddly] cannot watch {}: {error}", root.display()))
        .ok()?;
        watcher
            .watch(root, RecursiveMode::Recursive)
            .map_err(|error| eprintln!("[tiddly] cannot watch {}: {error}", root.display()))
            .ok()?;
        Some(watcher)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    #[test]
    fn note_files_are_content() {
        let root = Path::new("/w");
        assert!(is_wiki_content(root, Path::new("/w/tiddlers/Note.tid")));
        assert!(is_wiki_content(root, Path::new("/w/pages/Page.md")));
    }

    #[test]
    fn index_state_and_editor_files_are_not_content() {
        let root = Path::new("/w");
        for path in [
            "/w",
            "/w/.tiddly/rag-index.json",
            "/w/.git/index",
            "/w/.obsidian/tiddly/$__StoryList.tid",
            "/w/tiddlers/.#Note.org",
            "/w/tiddlers/#Note.org#",
            "/w/tiddlers/Note.org~",
            "/elsewhere/Note.tid",
        ] {
            assert!(!is_wiki_content(root, Path::new(path)), "{path}");
        }
    }

    #[test]
    fn a_burst_of_writes_reports_the_wiki_windows_once() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let (sender, reports) = mpsc::channel();
        let mut watch = WikiWatch::new(Duration::from_millis(200), move |labels| {
            let _ = sender.send(labels);
        });
        watch.reconcile(WindowsByRoot::from([(
            root.clone(),
            vec!["main".to_string()],
        )]));
        thread::sleep(Duration::from_millis(200));

        for n in 0..5 {
            std::fs::write(root.join(format!("Note {n}.tid")), "title: x\n\nbody").unwrap();
        }
        let labels = reports.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(labels, vec!["main".to_string()]);
        assert!(reports.recv_timeout(Duration::from_millis(600)).is_err());

        std::fs::create_dir_all(root.join(".tiddly")).unwrap();
        std::fs::write(root.join(".tiddly").join("rag-index.json"), "{}").unwrap();
        assert!(reports.recv_timeout(Duration::from_millis(600)).is_err());

        watch.reconcile(WindowsByRoot::new());
        std::fs::write(root.join("Later.tid"), "title: y\n\nbody").unwrap();
        assert!(reports.recv_timeout(Duration::from_millis(600)).is_err());
    }
}
