//! Files of a Native wiki that share one title. A file is removed only when the one shown holds
//! everything in it; a different one left by a format switch moves to `<wiki>/conflicts`.

use std::{
    collections::{BTreeMap, BTreeSet},
    ffi::OsStr,
    path::{Path, PathBuf},
};

use super::{
    is_note_file, markdown, meta_path, org, plugins, remove_note_files, AppResult, StoredTiddler,
    WikiStore,
};

impl WikiStore {
    /// What the last loads left out, and did about files that share a title, to show the user.
    pub(crate) fn file_warnings(&self) -> Vec<String> {
        let unreadable = self.unreadable.iter().map(|(path, error)| {
            let path = path.display();
            format!("Cannot read {path}: {error}. The file is left as it is.")
        });
        let reserved = self
            .tiddlers
            .iter()
            .filter(|(title, stored)| plugins::has_reserved_title(title, &stored.fields))
            .map(|(title, stored)| {
                let path = stored.path.display();
                format!("{path} is not loaded: the plugin name {title} is reserved for Tiddly.")
            });
        unreadable
            .chain(reserved)
            .chain(self.moved_files.iter().chain(&self.hidden_files).cloned())
            .collect()
    }

    /// Call before `path` is overwritten or removed: when it or its `.meta` cannot be read,
    /// copies the bytes to `<wiki>/conflicts` first. On an error, change nothing.
    pub(super) fn keep_unreadable(&mut self, path: &Path) -> AppResult<()> {
        let mut files = vec![path.to_path_buf(), meta_path(path)];
        files.retain(|file| self.fs.exists(file));
        if !self.unreadable.contains_key(path) && files.iter().all(|file| self.reads(file)) {
            return Ok(());
        }
        for file in files {
            let copy = self.copy_to_conflicts(&file).map_err(|error| {
                let file = file.display();
                format!("Cannot change {file}: it cannot be read or copied ({error}).")
            })?;
            let (file, copy) = (file.display(), copy.display());
            self.moved_files.push(format!(
                "{file} could not be read. Before changing it, Tiddly copied it to {copy}."
            ));
        }
        self.unreadable.remove(path); // about to be replaced
        Ok(())
    }

    /// Whether the app can read `path` now. Text files must also be UTF-8.
    pub(super) fn reads(&self, path: &Path) -> bool {
        let extension = path.extension().and_then(OsStr::to_str);
        let is_text = matches!(
            extension,
            Some("tid" | "md" | "org" | "excalidraw" | "meta")
        );
        self.fs
            .read(path)
            .is_ok_and(|bytes| !is_text || std::str::from_utf8(&bytes).is_ok())
    }

    fn copy_to_conflicts(&self, path: &Path) -> std::io::Result<PathBuf> {
        let bytes = self.fs.read(path)?;
        let dir = self.root_dir.join("conflicts");
        self.fs.create_dir_all(&dir)?;
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        for number in 1.. {
            let target = dir.join(format!("{name}.{number}.unreadable"));
            if !self.fs.exists(&target) {
                self.fs.write(&target, &bytes)?;
            }
            // An equal copy from an earlier try serves, and this checks a new one.
            if self.fs.read(&target)? == bytes {
                return Ok(target);
            }
        }
        unreachable!("an unused name")
    }

    /// Keeps one file per title in `loaded` and deals with the `others`.
    pub(super) fn keep_one_per_title(
        &mut self,
        others: Vec<StoredTiddler>,
        loaded: &mut BTreeMap<String, StoredTiddler>,
    ) {
        self.hidden_files.clear();
        let mut groups: BTreeMap<String, Vec<StoredTiddler>> = BTreeMap::new();
        for file in others {
            let title = file.fields["title"].clone();
            groups.entry(title).or_default().push(file);
        }
        for (title, mut files) in groups {
            files.extend(loaded.remove(&title));
            files.sort_by(|a, b| a.path.cmp(&b.path));
            let shown = files.remove(self.shown_index(&files));
            for other in files {
                self.settle(&title, &shown, &other);
            }
            loaded.insert(title, shown);
        }
    }

    /// The newest file decides the format. Among files of that format the shortest name wins
    /// (`Note.tid`, not `Note (conflicted copy).tid`), then the one in the fewest folders,
    /// whatever their dates or order on disk.
    fn shown_index(&self, files: &[StoredTiddler]) -> usize {
        let modified = |path: &Path| self.fs.metadata(path).ok().map(|meta| meta.modified);
        let format = files
            .iter()
            .max_by_key(|file| (modified(&file.path), &file.path))
            .and_then(|file| file.path.extension());
        let name_len = |path: &Path| path.file_name().map(OsStr::len);
        (0..files.len())
            .filter(|&index| files[index].path.extension() == format)
            .min_by_key(|&index| {
                let path = &files[index].path;
                (name_len(path), path.components().count(), path)
            })
            .unwrap_or(0)
    }

    /// A `.md` and a `.tid` or `.org` file are what an interrupted format switch leaves behind.
    /// Any other pair, or a file that cannot be removed or moved, stays where it is.
    fn settle(&mut self, title: &str, shown: &StoredTiddler, other: &StoredTiddler) {
        let relative = |path: &Path| {
            let path = path.strip_prefix(&self.root_dir).unwrap_or(path);
            path.display().to_string()
        };
        let (kept, path) = (relative(&shown.path), relative(&other.path));
        if is_note_file(&shown.path)
            && is_note_file(&other.path)
            && markdown::is_markdown_path(&shown.path) != markdown::is_markdown_path(&other.path)
        {
            // Every save sets these two, so they differ between the halves of a switch.
            let holds_all = other.fields.iter().all(|(name, value)| {
                name == "revision" || name == "modified" || shown.fields.get(name) == Some(value)
            });
            if holds_all && self.header_is_whole(&other.path) {
                if remove_note_files(self.fs.as_ref(), &other.path).is_ok() {
                    eprintln!("[tiddly] removed {path}, a copy of {kept}");
                    return;
                }
            } else if let Ok(moved) = self.move_to_conflicts(&other.path) {
                let moved = relative(&moved);
                self.moved_files.push(format!(
                    "\"{title}\" was in two files that differ. Tiddly shows {kept} and moved {path} to {moved}."
                ));
                return;
            }
        }
        self.hidden_files.push(format!(
            "Two files are titled \"{title}\". Tiddly shows {kept}. It does not show {path}."
        ));
    }

    /// Whether every header line of a note file was read as a field. A line without a colon and
    /// all but the last of a repeated name are not, so they are only in the file.
    fn header_is_whole(&self, path: &Path) -> bool {
        let header = if markdown::is_markdown_path(path) {
            meta_path(path)
        } else {
            path.to_path_buf()
        };
        if org::is_org_path(path) || !self.fs.exists(&header) {
            return true;
        }
        let Ok(contents) = self.fs.read_to_string(&header) else {
            return false;
        };
        let mut names = BTreeSet::from(["text"]); // the body replaces a `text` line
        contents
            .lines()
            .take_while(|line| !line.is_empty())
            .all(|line| {
                line.split_once(':')
                    .is_some_and(|(name, _)| names.insert(name))
            })
    }

    /// Moves a note file, and its `.meta`, to a free name in the conflicts folder.
    fn move_to_conflicts(&self, path: &Path) -> AppResult<PathBuf> {
        let dir = self.root_dir.join("conflicts");
        self.fs
            .create_dir_all(&dir)
            .map_err(|error| error.to_string())?;
        let stem = path.file_stem().unwrap_or_default().to_string_lossy();
        let extension = path.extension().unwrap_or_default().to_string_lossy();
        let target = (0_u32..)
            .map(|n| match n {
                0 => dir.join(format!("{stem}.{extension}")),
                n => dir.join(format!("{stem}_{n}.{extension}")),
            })
            .find(|to| !self.fs.exists(to) && !self.fs.exists(&meta_path(to)))
            .expect("an unused path");
        self.fs
            .rename(path, &target)
            .map_err(|error| error.to_string())?;
        let meta = meta_path(path);
        if markdown::is_markdown_path(path) && self.fs.exists(&meta) {
            self.fs
                .rename(&meta, &meta_path(&target))
                .map_err(|error| error.to_string())?;
        }
        Ok(target)
    }
}

#[cfg(test)]
mod tests {
    use std::{fs, path::Path, time::Duration, time::SystemTime};

    use tempfile::{tempdir, TempDir};

    use super::WikiStore;

    /// Writes `tiddlers/<name>`, last modified `age` seconds ago.
    fn put(temp: &TempDir, name: &str, contents: &str, age: u64) {
        let path = temp.path().join("tiddlers").join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, contents).unwrap();
        let file = fs::File::options().write(true).open(path).unwrap();
        file.set_modified(SystemTime::now() - Duration::from_secs(age))
            .unwrap();
    }

    fn open(temp: &TempDir) -> (WikiStore, String, String) {
        let store = WikiStore::new(temp.path().to_path_buf()).unwrap();
        let text = store.get_tiddler("Note").unwrap()["text"].clone();
        let warnings = store.file_warnings().join("\n");
        (store, text, warnings)
    }

    fn read(temp: &TempDir, path: &str) -> String {
        fs::read_to_string(temp.path().join(Path::new(path))).unwrap_or_default()
    }

    const TID: &str = "title: Note\ntags: a\n\nbody";
    const META: &str = "title: Note\nrevision: 2\ntags: a\n";

    #[test]
    fn a_leftover_is_removed_only_when_the_shown_file_holds_it() {
        let temp = tempdir().unwrap();
        put(&temp, "Note.tid", TID, 600);
        put(&temp, "Note.md", "body", 60);
        put(&temp, "Note.md.meta", META, 60);
        assert_eq!(open(&temp).2, "");
        assert!(!temp.path().join("tiddlers/Note.tid").exists());
        assert!(!temp.path().join("conflicts").exists());

        put(&temp, "Note.tid", "title: Note\n\nother", 600);
        let (_, text, warnings) = open(&temp);
        assert_eq!(text, "body");
        assert_eq!(read(&temp, "conflicts/Note.tid"), "title: Note\n\nother");
        assert!(warnings.contains("conflicts/Note.tid"), "{warnings}");
    }

    #[test]
    fn an_older_md_moves_with_its_meta_and_replaces_nothing() {
        let temp = tempdir().unwrap();
        put(&temp, "../conflicts/Note.md", "earlier", 0);
        put(&temp, "Note.md", "body", 600);
        put(&temp, "Note.md.meta", META, 600);
        put(&temp, "Note.org", "org", 60);
        put(&temp, "Note.tid", TID, 30);

        open(&temp);
        assert_eq!(read(&temp, "conflicts/Note.md"), "earlier");
        assert_eq!(read(&temp, "conflicts/Note_1.md"), "body");
        assert_eq!(read(&temp, "conflicts/Note_1.md.meta"), META);
        // A pair that the switch rule does not cover stays where it is.
        assert_eq!(read(&temp, "tiddlers/Note.org"), "org");
    }

    #[test]
    fn of_two_tid_files_the_shorter_name_is_shown_and_both_stay() {
        let temp = tempdir().unwrap();
        // The copy is newer and sorts first, so neither age nor walk order picks `Note.tid`.
        let copy = "Note (conflicted copy).tid";
        put(&temp, copy, "title: Note\n\ncopy", 60);
        put(&temp, "Note.tid", TID, 600);

        let (mut store, text, warnings) = open(&temp);
        assert_eq!(text, "body");
        assert!(warnings.contains(copy), "{warnings}");
        assert_eq!(
            read(&temp, &format!("tiddlers/{copy}")),
            "title: Note\n\ncopy"
        );
        store.reload_from_disk().unwrap();
        assert_eq!(store.get_tiddler("Note").unwrap()["text"], "body");
        assert_eq!(store.file_warnings().join("\n"), warnings);
    }

    #[test]
    fn a_header_line_that_the_app_cannot_keep_saves_the_leftover() {
        for header in [
            "title: Note\na line typed by hand",
            "title: Note\ntags: b\ntags: a",
            "title: Note\ntext: typed",
        ] {
            let temp = tempdir().unwrap();
            let leftover = format!("{header}\n\nbody");
            put(&temp, "Note.tid", &leftover, 600);
            put(&temp, "Note.md", "body", 60);
            put(&temp, "Note.md.meta", META, 60);
            open(&temp);
            assert_eq!(read(&temp, "conflicts/Note.tid"), leftover);
        }

        let temp = tempdir().unwrap();
        let meta = format!("{META}a line typed by hand\n");
        put(&temp, "Note.md", "body", 600);
        put(&temp, "Note.md.meta", &meta, 600);
        put(&temp, "Note.tid", TID, 60);
        open(&temp);
        assert_eq!(read(&temp, "conflicts/Note.md.meta"), meta);
    }

    #[test]
    fn a_copy_in_a_subfolder_is_not_shown_in_place_of_the_note() {
        let temp = tempdir().unwrap();
        put(&temp, "Backup/Note.tid", "title: Note\n\nbackup", 60);
        put(&temp, "Note.tid", TID, 600);
        let (_, text, warnings) = open(&temp);
        assert_eq!(text, "body");
        assert!(warnings.contains("does not show tiddlers/Backup/Note.tid"));
    }

    #[test]
    fn an_unreadable_file_does_not_stop_the_others_from_being_settled() {
        let temp = tempdir().unwrap();
        put(&temp, "Note.tid", TID, 600);
        let mut store = open(&temp).0;
        put(&temp, "Note.md", "new", 60);
        fs::write(temp.path().join("tiddlers/zz.tid"), [0xff, 0xfe]).unwrap();

        store.reload_from_disk().unwrap();
        assert_eq!(read(&temp, "conflicts/Note.tid"), TID);
        assert!(store.file_warnings().join("\n").contains("zz.tid"));
    }
}
