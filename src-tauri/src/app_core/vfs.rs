//! File system seam under `WikiStore`. `StdFs` is the real disk; a web
//! build can back the same trait with IndexedDB.

use std::{
    fs::{self, File},
    io::{self, Write},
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
    /// Creates or replaces `path`; its parent directory must exist.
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

/// Holds the creation date of a replaced file: the new file has a new birth time,
/// and Linux cannot set one.
#[cfg(any(target_os = "linux", target_os = "android"))]
const CREATED_ATTR: &str = "user.tiddly.created";

/// When the file at `path` was first made, however often `write_atomic` replaced it.
pub(crate) fn created(path: &Path) -> Option<SystemTime> {
    #[cfg(any(target_os = "linux", target_os = "android"))]
    {
        let mut value = [0u8; 32];
        let len = rustix::fs::getxattr(path, CREATED_ATTR, &mut value[..]).unwrap_or(0);
        let text = std::str::from_utf8(&value[..len]).ok();
        if let Some(nanos) = text.and_then(|text| text.parse().ok()) {
            return Some(SystemTime::UNIX_EPOCH + std::time::Duration::from_nanos(nanos));
        }
    }
    fs::metadata(path).ok()?.created().ok()
}

/// Gives `file`, at `temp`, the creation date of the file it will replace.
/// On Linux also its `user.*` attributes, such as file tags.
#[cfg(any(target_os = "linux", target_os = "android"))]
fn keep_metadata(old: &Path, _file: &File, temp: &Path) -> io::Result<()> {
    use rustix::fs::{getxattr, listxattr, setxattr, XattrFlags};
    // 64 KiB is the kernel's limit for the name list and for one value.
    let (mut names, mut value) = (vec![0u8; 1 << 16], vec![0u8; 1 << 16]);
    let len = listxattr(old, &mut names[..])?;
    for name in names[..len].split(|byte| *byte == 0) {
        if name.starts_with(b"user.") {
            let len = getxattr(old, name, &mut value[..])?;
            setxattr(temp, name, &value[..len], XattrFlags::empty())?;
        }
    }
    if let Some(time) = created(old) {
        let since = time.duration_since(SystemTime::UNIX_EPOCH);
        let nanos = since.unwrap_or_default().as_nanos().to_string();
        setxattr(temp, CREATED_ATTR, nanos.as_bytes(), XattrFlags::empty())?;
    }
    Ok(())
}

#[cfg(not(any(target_os = "linux", target_os = "android")))]
#[cfg_attr(not(any(target_vendor = "apple", windows)), allow(unused_variables))]
fn keep_metadata(old: &Path, file: &File, _temp: &Path) -> io::Result<()> {
    #[cfg(target_os = "ios")]
    use std::os::ios::fs::FileTimesExt;
    #[cfg(target_os = "macos")]
    use std::os::macos::fs::FileTimesExt;
    #[cfg(windows)]
    use std::os::windows::fs::FileTimesExt;
    #[cfg(any(target_vendor = "apple", windows))]
    if let Some(time) = created(old) {
        file.set_times(fs::FileTimes::new().set_created(time))?;
    }
    Ok(())
}

/// Writes a note or sidecar so that a crash or a full disk leaves the old file or
/// the new one, never a part of it. A temp file left by a crash is kept.
pub(crate) fn write_atomic(path: &Path, contents: &[u8]) -> io::Result<()> {
    replace_file(path, |file| file.write_all(contents))
}

fn replace_file(path: &Path, write: impl FnOnce(&mut File) -> io::Result<()>) -> io::Result<()> {
    // A rename onto a symlink would replace the link, so write to what it points at.
    let target = if path.is_symlink() {
        path.canonicalize()?
    } else {
        path.to_path_buf()
    };
    let exists = target.exists();
    if exists {
        // A rename ignores the file's own mode; a read-only file must still refuse.
        File::options().write(true).open(&target)?;
    }
    // Hidden, so the watcher and the loaders skip it; short, so a long name still fits.
    let temp = target.with_file_name(format!(".tiddly-{}.tmp", uuid::Uuid::new_v4().simple()));
    let result = (|| {
        if exists {
            // The copy carries over the permissions, and on macOS the Finder tags.
            fs::copy(&target, &temp)?;
        }
        let mut file = File::options()
            .write(true)
            .create(true)
            .truncate(true)
            .open(&temp)?;
        write(&mut file)?;
        if exists {
            // Some filesystems hold neither; that must not stop the save.
            if let Err(error) = keep_metadata(&target, &file, &temp) {
                log::warn!("metadata of {} not kept: {error}", target.display());
            }
        }
        file.sync_all()?;
        fs::rename(&temp, &target)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

/// The real file system, via `std::fs` and `walkdir`.
pub(crate) struct StdFs;

impl Fs for StdFs {
    fn read(&self, path: &Path) -> io::Result<Vec<u8>> {
        std::fs::read(path)
    }
    fn write(&self, path: &Path, contents: &[u8]) -> io::Result<()> {
        write_atomic(path, contents)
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
    /// The second field holds the paths changed since the last `take_changed`,
    /// repeats included: a set would slow down loading a large wiki.
    #[derive(Default)]
    pub(crate) struct MemFs(Mutex<Nodes>, Mutex<Vec<PathBuf>>);

    impl MemFs {
        /// The paths written, removed or moved since the last call.
        pub(crate) fn take_changed(&self) -> Vec<PathBuf> {
            std::mem::take(&mut self.1.lock().unwrap())
        }

        fn changed(&self, path: &Path) {
            self.1.lock().unwrap().push(path.to_path_buf());
        }
    }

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
            self.changed(path);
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
                    self.changed(path);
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
                let target = to.join(path.strip_prefix(from).expect("under from"));
                self.changed(&path);
                self.changed(&target);
                nodes.insert(target, node);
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

    mod atomic_write_tests {
        use std::{fs, io::Write, path::Path};

        use super::super::replace_file;

        fn put(path: &Path, text: &str) -> std::io::Result<()> {
            replace_file(path, |file| file.write_all(text.as_bytes()))
        }

        fn names(dir: &Path) -> Vec<std::ffi::OsString> {
            let entries = fs::read_dir(dir).unwrap();
            entries.map(|entry| entry.unwrap().file_name()).collect()
        }

        #[test]
        fn a_failed_write_keeps_the_old_file_under_a_very_long_name_too() {
            let temp = tempfile::tempdir().unwrap();
            let name = "n".repeat(251) + ".tid";
            let note = temp.path().join(&name);
            put(&note, "old").unwrap();
            let result = replace_file(&note, |file| {
                file.write_all(b"ne")?;
                Err(std::io::ErrorKind::StorageFull.into())
            });
            assert_eq!(result.unwrap_err().kind(), std::io::ErrorKind::StorageFull);
            assert_eq!(fs::read_to_string(&note).unwrap(), "old");
            assert_eq!(names(temp.path()), [name.as_str()]);
        }

        #[cfg(target_os = "linux")]
        #[test]
        fn a_file_tag_survives_a_save() {
            use rustix::fs::{getxattr, setxattr, XattrFlags};
            let temp = tempfile::tempdir().unwrap();
            let note = temp.path().join("Note.md");
            fs::write(&note, "old").unwrap();
            setxattr(&note, "user.xdg.tags", b"keep", XattrFlags::empty()).unwrap();
            put(&note, "new").unwrap();
            let mut value = [0u8; 16];
            let len = getxattr(&note, "user.xdg.tags", &mut value[..]).unwrap();
            assert_eq!(&value[..len], b"keep");
        }

        #[cfg(unix)]
        #[test]
        fn permissions_and_symlinks_survive_and_a_read_only_file_is_refused() {
            use std::os::unix::fs::{symlink, PermissionsExt};
            let temp = tempfile::tempdir().unwrap();
            let (note, link) = (temp.path().join("real.md"), temp.path().join("link.md"));
            let mode = |bits| fs::set_permissions(&note, fs::Permissions::from_mode(bits)).unwrap();
            fs::write(&note, "old").unwrap();
            mode(0o640);
            symlink(&note, &link).unwrap();
            put(&link, "new").unwrap();
            assert!(link.is_symlink());
            assert_eq!(fs::read_to_string(&note).unwrap(), "new");
            assert_eq!(
                fs::metadata(&note).unwrap().permissions().mode() & 0o777,
                0o640
            );

            mode(0o440);
            // Root may write a read-only file, as it could before.
            if fs::File::options().write(true).open(&note).is_err() {
                assert!(put(&note, "newer").is_err());
                assert_eq!(fs::read_to_string(&note).unwrap(), "new");
            }

            fs::remove_file(&note).unwrap();
            assert!(put(&link, "lost").is_err(), "a dangling link is kept");
            assert!(link.is_symlink());
        }
    }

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

        /// A hard link sees an in-place rewrite, which is what a crash or a full
        /// disk cuts short. A file that is replaced leaves the link as it was.
        #[test]
        fn no_note_or_sidecar_is_rewritten_in_place() {
            const DRAWING: &str = "application/vnd.excalidraw+json";
            for (marker, notes) in [
                (
                    None,
                    &[
                        ("Note", "text/vnd.tiddlywiki"),
                        ("Paper.pdf", "application/pdf"),
                        ("Sketch", DRAWING),
                    ][..],
                ),
                (
                    Some(".obsidian"),
                    &[("Note", "text/x-markdown"), ("Pic.png", "image/png")][..],
                ),
                (
                    Some("logseq"),
                    &[("Note", "text/x-markdown"), ("Pic.png", "image/png")][..],
                ),
            ] {
                let temp = tempfile::tempdir().unwrap();
                let (root, links) = (temp.path().join("wiki"), temp.path().join("links"));
                std::fs::create_dir_all(&links).unwrap();
                if let Some(marker) = marker {
                    std::fs::create_dir_all(root.join(marker)).unwrap();
                    std::fs::write(root.join(marker).join("config.edn"), "{}").unwrap();
                }
                let mut store = WikiStore::new(root.clone()).unwrap();
                let mut save = |text: &str| {
                    for (title, type_) in notes {
                        let fields = btree_map([("type", *type_), ("text", text)]);
                        store.save_tiddler(title, fields).unwrap();
                    }
                };
                save("b2xk");
                let old: Vec<_> = StdFs
                    .walk_files(&root, &|_| true)
                    .0
                    .into_iter()
                    .enumerate()
                    .map(|(index, path)| {
                        let link = links.join(index.to_string());
                        std::fs::hard_link(&path, &link).unwrap();
                        let bytes = StdFs.read(&link).unwrap();
                        (path, link, bytes)
                    })
                    .collect();
                save("bmV3ZXI=");
                for (path, link, bytes) in old {
                    assert_eq!(StdFs.read(&link).unwrap(), bytes, "{}", path.display());
                }
            }
        }

        /// A vault or graph note keeps `created` only as its file's birth time,
        /// which a replaced file does not inherit.
        #[test]
        fn a_vault_or_graph_note_keeps_its_created_date_across_saves() {
            for (marker, image) in [(".obsidian", "Pic.png"), ("logseq", "assets/Pic.png")] {
                let temp = tempfile::tempdir().unwrap();
                let root = temp.path().join("wiki");
                std::fs::create_dir_all(root.join(marker)).unwrap();
                std::fs::write(root.join(marker).join("config.edn"), "{}").unwrap();
                std::fs::create_dir_all(root.join("assets")).unwrap();
                std::fs::write(root.join(image), "old").unwrap();
                let save = |text: &str| {
                    let mut store = WikiStore::new(root.clone()).unwrap();
                    for (title, type_) in [("Note", "text/x-markdown"), ("Pic.png", "image/png")] {
                        let fields = btree_map([("type", type_), ("text", text)]);
                        store.save_tiddler(title, fields).unwrap();
                    }
                    let store = WikiStore::new(root.clone()).unwrap();
                    ["Note", "Pic.png"]
                        .map(|title| store.get_tiddler(title).unwrap()["created"].clone())
                };
                let first = save("b2xk");
                for text in ["bmV3ZXI=", "bmV3ZXN0"] {
                    std::thread::sleep(std::time::Duration::from_millis(20));
                    assert_eq!(save(text), first, "{marker}");
                }
            }
        }
    }
}
