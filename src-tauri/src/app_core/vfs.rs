//! File system seam under `WikiStore`. `StdFs` is the real disk; a web
//! build can back the same trait with IndexedDB.

use std::{
    io,
    path::{Path, PathBuf},
    time::SystemTime,
};

/// Size and modification time of a file or directory.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct FsMetadata {
    pub(crate) len: u64,
    pub(crate) modified: SystemTime,
    pub(crate) is_dir: bool,
}

/// The file operations `WikiStore` needs, with `std::fs` semantics.
#[allow(dead_code)] // `rename`, `is_file`, `is_dir`: for the importers, which move here next.
pub(crate) trait Fs: Send + Sync {
    fn read(&self, path: &Path) -> io::Result<Vec<u8>>;
    fn read_to_string(&self, path: &Path) -> io::Result<String> {
        String::from_utf8(self.read(path)?)
            .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))
    }
    /// Creates or truncates `path`; its parent directory must exist.
    fn write(&self, path: &Path, contents: &[u8]) -> io::Result<()>;
    fn create_dir_all(&self, path: &Path) -> io::Result<()>;
    fn remove_file(&self, path: &Path) -> io::Result<()>;
    /// Removes an empty directory.
    fn remove_dir(&self, path: &Path) -> io::Result<()>;
    /// Direct children of a directory.
    fn read_dir(&self, path: &Path) -> io::Result<Vec<PathBuf>>;
    /// Every file below `root`, recursively, skipping (and not entering) entries
    /// for which `keep` is false. Unreadable entries are skipped; the second value
    /// is then an error, as it is for a missing `root`.
    fn walk_files(
        &self,
        root: &Path,
        keep: &dyn Fn(&Path) -> bool,
    ) -> (Vec<PathBuf>, io::Result<()>);
    fn metadata(&self, path: &Path) -> io::Result<FsMetadata>;
    fn rename(&self, from: &Path, to: &Path) -> io::Result<()>;
    fn exists(&self, path: &Path) -> bool {
        self.metadata(path).is_ok()
    }
    fn is_file(&self, path: &Path) -> bool {
        self.metadata(path).is_ok_and(|meta| !meta.is_dir)
    }
    fn is_dir(&self, path: &Path) -> bool {
        self.metadata(path).is_ok_and(|meta| meta.is_dir)
    }
}

/// The real file system, via `std::fs` and `walkdir`.
pub(crate) struct StdFs;

impl Fs for StdFs {
    fn read(&self, path: &Path) -> io::Result<Vec<u8>> {
        std::fs::read(path)
    }
    fn write(&self, path: &Path, contents: &[u8]) -> io::Result<()> {
        std::fs::write(path, contents)
    }
    fn create_dir_all(&self, path: &Path) -> io::Result<()> {
        std::fs::create_dir_all(path)
    }
    fn remove_file(&self, path: &Path) -> io::Result<()> {
        std::fs::remove_file(path)
    }
    fn remove_dir(&self, path: &Path) -> io::Result<()> {
        std::fs::remove_dir(path)
    }
    fn read_dir(&self, path: &Path) -> io::Result<Vec<PathBuf>> {
        std::fs::read_dir(path)?
            .map(|entry| entry.map(|entry| entry.path()))
            .collect()
    }
    fn walk_files(
        &self,
        root: &Path,
        keep: &dyn Fn(&Path) -> bool,
    ) -> (Vec<PathBuf>, io::Result<()>) {
        let mut walked = Ok(());
        let files = walkdir::WalkDir::new(root)
            .into_iter()
            .filter_entry(|entry| entry.depth() == 0 || keep(entry.path()))
            .filter_map(|entry| entry.map_err(|error| walked = Err(error.into())).ok())
            .filter(|entry| entry.file_type().is_file())
            .map(walkdir::DirEntry::into_path)
            .collect();
        (files, walked)
    }
    fn metadata(&self, path: &Path) -> io::Result<FsMetadata> {
        let meta = std::fs::metadata(path)?;
        Ok(FsMetadata {
            len: meta.len(),
            modified: meta.modified()?,
            is_dir: meta.is_dir(),
        })
    }
    fn rename(&self, from: &Path, to: &Path) -> io::Result<()> {
        std::fs::rename(from, to)
    }
}

// The web core (web.rs) keeps its wiki here; the desktop crate uses it in tests.
#[allow(unused_imports)]
pub(crate) use mem::MemFs;
#[allow(dead_code)]
mod mem {
    use super::*;
    use std::{collections::BTreeMap, io::ErrorKind, sync::Mutex};

    type Nodes = BTreeMap<PathBuf, (Option<Vec<u8>>, SystemTime)>;

    /// An in-memory file system, for the web core and tests: path -> (bytes, or `None` for a dir; mtime). `/` always exists.
    #[derive(Default)]
    pub(crate) struct MemFs(Mutex<Nodes>);

    /// The wall clock via chrono, which reads `Date.now()` on wasm, where
    /// `SystemTime::now` panics.
    fn now() -> SystemTime {
        let ms = chrono::Utc::now().timestamp_millis().max(0) as u64;
        SystemTime::UNIX_EPOCH + std::time::Duration::from_millis(ms)
    }

    fn fail<T>(kind: ErrorKind, path: &Path) -> io::Result<T> {
        Err(io::Error::new(kind, path.display().to_string()))
    }

    fn is_dir(nodes: &Nodes, path: &Path) -> bool {
        path.parent().is_none() || matches!(nodes.get(path), Some((None, _)))
    }

    fn has_parent_dir(nodes: &Nodes, path: &Path) -> bool {
        path.parent().is_some_and(|parent| is_dir(nodes, parent))
    }

    fn children<'a>(nodes: &'a Nodes, dir: &'a Path) -> impl Iterator<Item = &'a PathBuf> {
        nodes.keys().filter(move |path| path.parent() == Some(dir))
    }

    impl Fs for MemFs {
        fn read(&self, path: &Path) -> io::Result<Vec<u8>> {
            match self.0.lock().unwrap().get(path) {
                Some((Some(bytes), _)) => Ok(bytes.clone()),
                Some((None, _)) => fail(ErrorKind::IsADirectory, path),
                None => fail(ErrorKind::NotFound, path),
            }
        }
        fn write(&self, path: &Path, contents: &[u8]) -> io::Result<()> {
            let mut nodes = self.0.lock().unwrap();
            if !has_parent_dir(&nodes, path) || is_dir(&nodes, path) {
                return fail(ErrorKind::NotFound, path);
            }
            nodes.insert(path.to_path_buf(), (Some(contents.to_vec()), now()));
            Ok(())
        }
        fn create_dir_all(&self, path: &Path) -> io::Result<()> {
            let mut nodes = self.0.lock().unwrap();
            for dir in path.ancestors().filter(|dir| dir.parent().is_some()) {
                if let Some((Some(_), _)) = nodes.get(dir) {
                    return fail(ErrorKind::AlreadyExists, dir);
                }
                nodes.entry(dir.to_path_buf()).or_insert((None, now()));
            }
            Ok(())
        }
        fn remove_file(&self, path: &Path) -> io::Result<()> {
            let mut nodes = self.0.lock().unwrap();
            match nodes.get(path) {
                Some((Some(_), _)) => {
                    nodes.remove(path);
                    Ok(())
                }
                Some((None, _)) => fail(ErrorKind::IsADirectory, path),
                None => fail(ErrorKind::NotFound, path),
            }
        }
        fn remove_dir(&self, path: &Path) -> io::Result<()> {
            let mut nodes = self.0.lock().unwrap();
            match nodes.get(path) {
                Some((None, _)) if children(&nodes, path).next().is_none() => {
                    nodes.remove(path);
                    Ok(())
                }
                Some(_) => fail(ErrorKind::DirectoryNotEmpty, path),
                None => fail(ErrorKind::NotFound, path),
            }
        }
        fn read_dir(&self, path: &Path) -> io::Result<Vec<PathBuf>> {
            let nodes = self.0.lock().unwrap();
            if !is_dir(&nodes, path) {
                return fail(ErrorKind::NotFound, path);
            }
            Ok(children(&nodes, path).cloned().collect())
        }
        fn walk_files(
            &self,
            root: &Path,
            keep: &dyn Fn(&Path) -> bool,
        ) -> (Vec<PathBuf>, io::Result<()>) {
            let nodes = self.0.lock().unwrap();
            if !is_dir(&nodes, root) {
                return (Vec::new(), fail(ErrorKind::NotFound, root));
            }
            let below_root =
                |path: &Path| path.ancestors().take_while(|dir| *dir != root).all(keep);
            let files = nodes
                .iter()
                .filter(|(path, (bytes, _))| {
                    bytes.is_some() && path.starts_with(root) && below_root(path)
                })
                .map(|(path, _)| path.clone())
                .collect();
            (files, Ok(()))
        }
        fn metadata(&self, path: &Path) -> io::Result<FsMetadata> {
            let nodes = self.0.lock().unwrap();
            let (len, modified) = match nodes.get(path) {
                Some((bytes, modified)) => (bytes.as_ref().map_or(0, Vec::len) as u64, *modified),
                None if path.parent().is_none() => (0, SystemTime::UNIX_EPOCH),
                None => return fail(ErrorKind::NotFound, path),
            };
            Ok(FsMetadata {
                len,
                modified,
                is_dir: is_dir(&nodes, path),
            })
        }
        fn rename(&self, from: &Path, to: &Path) -> io::Result<()> {
            let mut nodes = self.0.lock().unwrap();
            if !nodes.contains_key(from) || !has_parent_dir(&nodes, to) {
                return fail(ErrorKind::NotFound, from);
            }
            let moved: Vec<PathBuf> = nodes
                .keys()
                .filter(|path| path.starts_with(from))
                .cloned()
                .collect();
            for path in moved {
                let node = nodes.remove(&path).expect("listed above");
                nodes.insert(to.join(path.strip_prefix(from).expect("under from")), node);
            }
            Ok(())
        }
    }
}

/// Orders walked files so shallower paths come first, then by path. Titles are
/// claimed first come, first served, so a root-level page keeps its basename and
/// a nested page with the same basename is folder-qualified, whatever order the
/// filesystem lists them in.
pub(crate) fn shallow_first(mut paths: Vec<PathBuf>) -> Vec<PathBuf> {
    paths.sort_by(|a, b| (a.components().count(), a).cmp(&(b.components().count(), b)));
    paths
}

#[cfg(test)]
mod shallow_first_tests {
    use super::*;

    #[test]
    fn shallow_first_orders_by_depth_then_path() {
        let paths = vec![
            PathBuf::from("/g/pages/Personal/Ideas.md"),
            PathBuf::from("/g/pages/b.md"),
            PathBuf::from("/g/pages/Ideas.md"),
        ];
        assert_eq!(
            shallow_first(paths),
            vec![
                PathBuf::from("/g/pages/Ideas.md"),
                PathBuf::from("/g/pages/b.md"),
                PathBuf::from("/g/pages/Personal/Ideas.md"),
            ]
        );
    }
}

#[cfg(test)]
mod tests {
    /// One conformance suite, run against every backend by `fs_conformance!`.
    mod conformance {
        use super::super::*;

        pub(super) fn write_read_round_trip(fs: &dyn Fs, root: &Path) {
            let file = root.join("a.txt");
            fs.write(&file, b"hello").unwrap();
            assert_eq!(fs.read(&file).unwrap(), b"hello");
            assert_eq!(fs.read_to_string(&file).unwrap(), "hello");
            assert!(fs.exists(&file) && fs.is_file(&file) && !fs.is_dir(&file));
            assert_eq!(fs.metadata(&file).unwrap().len, 5);
        }

        pub(super) fn overwrite(fs: &dyn Fs, root: &Path) {
            let file = root.join("a.txt");
            ["a longer body", "short"]
                .iter()
                .for_each(|body| fs.write(&file, body.as_bytes()).unwrap());
            assert_eq!(fs.read_to_string(&file).unwrap(), "short");
            assert_eq!(fs.metadata(&file).unwrap().len, 5);
        }

        pub(super) fn nested_create_dir_all(fs: &dyn Fs, root: &Path) {
            let deep = root.join("x/y/z");
            fs.create_dir_all(&deep).unwrap();
            fs.create_dir_all(&deep).unwrap();
            assert!(fs.is_dir(&root.join("x/y")) && fs.metadata(&deep).unwrap().is_dir);
            fs.write(&deep.join("f"), b"").unwrap();
            assert!(
                fs.write(&root.join("missing/f"), b"").is_err(),
                "write needs an existing parent"
            );
        }

        pub(super) fn remove_file(fs: &dyn Fs, root: &Path) {
            let file = root.join("a.txt");
            fs.write(&file, b"x").unwrap();
            fs.remove_file(&file).unwrap();
            assert!(!fs.exists(&file));
            assert!(
                fs.remove_file(root).is_err(),
                "remove_file refuses a directory"
            );
        }

        pub(super) fn remove_empty_dir(fs: &dyn Fs, root: &Path) {
            let dir = root.join("d");
            fs.create_dir_all(&dir).unwrap();
            fs.write(&dir.join("f"), b"x").unwrap();
            assert!(fs.remove_dir(&dir).is_err(), "non-empty dir is kept");
            assert_eq!(fs.read_dir(&dir).unwrap(), vec![dir.join("f")]);
            fs.remove_file(&dir.join("f")).unwrap();
            assert!(fs.read_dir(&dir).unwrap().is_empty());
            fs.remove_dir(&dir).unwrap();
            assert!(!fs.exists(&dir));
        }

        pub(super) fn walk(fs: &dyn Fs, root: &Path) {
            ["a/b", ".hidden"]
                .iter()
                .for_each(|dir| fs.create_dir_all(&root.join(dir)).unwrap());
            for file in [
                ".dot.tid",
                ".hidden/h.tid",
                "a/b/two.tid",
                "a/one.tid",
                "top.tid",
            ] {
                fs.write(&root.join(file), b"x").unwrap();
            }
            let walk = |keep: &dyn Fn(&Path) -> bool| {
                let relative =
                    |path: PathBuf| path.strip_prefix(root).unwrap().display().to_string();
                let mut found: Vec<String> = fs
                    .walk_files(root, keep)
                    .0
                    .into_iter()
                    .map(relative)
                    .collect();
                found.sort();
                found
            };
            assert_eq!(
                walk(&|_| true),
                [
                    ".dot.tid",
                    ".hidden/h.tid",
                    "a/b/two.tid",
                    "a/one.tid",
                    "top.tid"
                ]
            );
            let visible =
                |path: &Path| !path.file_name().unwrap().to_string_lossy().starts_with('.');
            assert_eq!(
                walk(&visible),
                ["a/b/two.tid", "a/one.tid", "top.tid"],
                "keep prunes dirs too"
            );
            let (files, walked) = fs.walk_files(&root.join("nope"), &|_| true);
            assert!(files.is_empty() && walked.is_err(), "a missing root");
        }

        pub(super) fn rename_file_and_dir(fs: &dyn Fs, root: &Path) {
            fs.create_dir_all(&root.join("src/inner")).unwrap();
            fs.write(&root.join("src/inner/f"), b"body").unwrap();
            fs.rename(&root.join("src/inner/f"), &root.join("src/g"))
                .unwrap();
            assert!(
                !fs.exists(&root.join("src/inner/f"))
                    && fs.read(&root.join("src/g")).unwrap() == b"body"
            );
            fs.rename(&root.join("src"), &root.join("dst")).unwrap();
            assert!(!fs.exists(&root.join("src")) && fs.is_dir(&root.join("dst/inner")));
            assert_eq!(fs.read(&root.join("dst/g")).unwrap(), b"body");
            assert!(fs.rename(&root.join("src"), &root.join("again")).is_err());
        }

        pub(super) fn missing_file_errors(fs: &dyn Fs, root: &Path) {
            let missing = root.join("missing");
            assert_eq!(
                fs.read(&missing).unwrap_err().kind(),
                io::ErrorKind::NotFound
            );
            assert_eq!(
                fs.read_to_string(&missing).unwrap_err().kind(),
                io::ErrorKind::NotFound
            );
            assert_eq!(
                fs.metadata(&missing).unwrap_err().kind(),
                io::ErrorKind::NotFound
            );
            assert_eq!(
                fs.remove_file(&missing).unwrap_err().kind(),
                io::ErrorKind::NotFound
            );
            assert!(fs.read_dir(&missing).is_err() && fs.remove_dir(&missing).is_err());
            assert!(!fs.exists(&missing) && !fs.is_file(&missing) && !fs.is_dir(&missing));
        }
    }

    /// Runs every check against one backend; `$setup` gives `(fs, root, temp dir guard)`.
    macro_rules! fs_conformance {
        ($suite:ident, $setup:expr) => {
            mod $suite {
                fs_conformance!(@tests $setup; write_read_round_trip, overwrite, nested_create_dir_all,
                    remove_file, remove_empty_dir, walk, rename_file_and_dir, missing_file_errors);
            }
        };
        (@tests $setup:expr; $($name:ident),*) => {
            $(#[test]
            fn $name() {
                let (fs, root, _guard) = $setup;
                super::conformance::$name(&fs, &root);
            })*
        };
    }

    fs_conformance!(std_fs, {
        let temp = tempfile::tempdir().unwrap();
        (super::super::StdFs, temp.path().to_path_buf(), temp)
    });

    fs_conformance!(
        mem_fs,
        (
            super::super::MemFs::default(),
            std::path::PathBuf::from("/"),
            ()
        )
    );

    mod wiki_store_tests {
        use std::{path::Path, sync::Arc};

        use super::super::{Fs, MemFs, StdFs};
        use crate::app_core::{btree_map, WikiStore};

        /// Opens a wiki, saves and deletes tiddlers, reloads and reopens it, and
        /// returns each title with its text.
        fn round_trip(fs: Arc<dyn Fs>, root: &Path) -> Vec<(String, String)> {
            let mut store = WikiStore::with_fs(root.to_path_buf(), fs.clone()).unwrap();
            store
                .save_tiddler("Note", btree_map([("text", "hello"), ("tags", "a")]))
                .unwrap();
            store.delete_tiddler("GettingStarted").unwrap();
            assert!(
                fs.is_file(&root.join("tiddlers/Note.tid"))
                    && fs.is_file(&root.join("tiddlywiki.info"))
            );
            assert!(!fs.exists(&root.join("tiddlers/GettingStarted.tid")));
            store.reload_from_disk().unwrap();
            let titles = |store: &WikiStore| -> Vec<(String, String)> {
                let titles = store
                    .get_skinny_tiddlers()
                    .into_iter()
                    .map(|fields| fields["title"].clone());
                titles
                    .map(|title| {
                        (
                            title.clone(),
                            store.get_tiddler(&title).unwrap()["text"].clone(),
                        )
                    })
                    .collect()
            };
            assert_eq!(
                titles(&store),
                titles(&WikiStore::with_fs(root.to_path_buf(), fs).unwrap())
            );
            titles(&store)
        }

        #[test]
        fn a_wiki_on_mem_fs_matches_the_same_wiki_on_disk() {
            let temp = tempfile::tempdir().unwrap();
            let on_disk = round_trip(Arc::new(StdFs), &temp.path().join("wiki"));
            let in_memory = round_trip(Arc::new(MemFs::default()), Path::new("/wiki"));
            assert_eq!(in_memory, on_disk);
            assert!(in_memory.contains(&("Note".into(), "hello".into())));
            assert!(!in_memory.iter().any(|(title, _)| title == "GettingStarted"));
        }
    }
}
