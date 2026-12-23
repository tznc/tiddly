//! Watches the folders of open wikis and reports the ones whose files
//! changed, so outside edits show up at once instead of at the syncer's next
//! poll. The poll stays as a fallback for missed events.

use std::{
    collections::{HashMap, HashSet},
    path::{Component, Path, PathBuf},
    sync::mpsc::{channel, RecvTimeoutError, Sender},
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

pub(crate) struct WikiWatch {
    /// `None` for a folder that cannot be watched; its windows rely on the poll.
    watchers: HashMap<PathBuf, Option<RecommendedWatcher>>,
    changed: Sender<PathBuf>,
}

impl WikiWatch {
    /// Calls `report` with the root of each wiki whose files changed, once
    /// the changes have paused for `quiet`.
    pub(crate) fn new(quiet: Duration, report: impl Fn(&Path) + Send + 'static) -> Self {
        let (changed, roots) = channel::<PathBuf>();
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
                for root in pending {
                    report(&root);
                }
            }
        });
        Self {
            watchers: HashMap::new(),
            changed,
        }
    }

    /// Watches exactly the folders in `wanted`.
    pub(crate) fn reconcile(&mut self, wanted: HashSet<PathBuf>) {
        self.watchers.retain(|root, _| wanted.contains(root));
        for root in wanted {
            if !self.watchers.contains_key(&root) {
                let watcher = self.watch(&root);
                self.watchers.insert(root, watcher);
            }
        }
    }

    fn watch(&self, root: &Path) -> Option<RecommendedWatcher> {
        let changed = self.changed.clone();
        let owned_root = root.to_path_buf();
        let mut watcher = recommended_watcher(move |event: notify::Result<notify::Event>| {
            let Ok(event) = event else { return };
            // Linux also reports files that were only opened or read, as this app does on reload.
            if event.kind.is_access() {
                return;
            }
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

    fn watched_folder() -> (
        tempfile::TempDir,
        PathBuf,
        WikiWatch,
        mpsc::Receiver<PathBuf>,
    ) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        std::fs::write(root.join("Note.tid"), "title: x\n\nbody").unwrap();
        let (sender, reports) = mpsc::channel();
        let mut watch = WikiWatch::new(Duration::from_millis(200), move |root| {
            let _ = sender.send(root.to_path_buf());
        });
        watch.reconcile(HashSet::from([root.clone()]));
        thread::sleep(Duration::from_millis(200));
        (dir, root, watch, reports)
    }

    #[test]
    fn a_burst_of_writes_reports_the_wiki_once() {
        let (_dir, root, mut watch, reports) = watched_folder();
        for n in 0..5 {
            std::fs::write(root.join(format!("Note {n}.tid")), "title: x\n\nbody").unwrap();
        }
        assert_eq!(reports.recv_timeout(Duration::from_secs(5)).unwrap(), root);
        assert!(reports.recv_timeout(Duration::from_millis(600)).is_err());

        std::fs::create_dir_all(root.join(".tiddly")).unwrap();
        std::fs::write(root.join(".tiddly").join("rag-index.json"), "{}").unwrap();
        assert!(reports.recv_timeout(Duration::from_millis(600)).is_err());

        watch.reconcile(HashSet::new());
        std::fs::write(root.join("Later.tid"), "title: y\n\nbody").unwrap();
        assert!(reports.recv_timeout(Duration::from_millis(600)).is_err());
    }

    #[test]
    fn reading_the_folder_is_not_a_change() {
        let (_dir, root, _watch, reports) = watched_folder();
        for entry in std::fs::read_dir(&root).unwrap() {
            std::fs::read(entry.unwrap().path()).unwrap();
        }
        assert!(reports.recv_timeout(Duration::from_millis(600)).is_err());
    }
}
