//! Files of a Native wiki that share one title. A file is removed only when the one shown holds
//! everything in it; a different one left by a format switch moves to `<wiki>/conflicts`.

use std::{
    collections::{BTreeMap, BTreeSet},
    ffi::OsStr,
    path::{Path, PathBuf},
};

use super::{
    is_note_file, markdown, meta_path, remove_note_files, AppResult, StoredTiddler, WikiFormat,
    WikiStore,
};

/// Where `beside` is kept, so that it holds after a restart. One `unreadable<TAB>saved` a line.
const BESIDE_FILE: &str = "conflicts/.saved-beside";

impl WikiStore {
    /// What the last loads left out, and did about files that share a title, to show the user.
    pub(crate) fn file_warnings(&self) -> Vec<String> {
        let unreadable = self.unreadable.iter().map(|(path, error)| {
            let path = path.display();
            format!("Cannot read {path}: {error}. The file is left as it is.")
        });
        unreadable
            .chain(self.moved_files.iter().chain(&self.hidden_files).cloned())
            .collect()
    }

    /// Keeps one file per title in `loaded` and deals with the `others`.
    pub(super) fn keep_one_per_title(
        &mut self,
        others: Vec<StoredTiddler>,
        loaded: &mut BTreeMap<String, StoredTiddler>,
    ) {
        self.hidden_files.clear();
        let read: BTreeSet<PathBuf> = loaded
            .values()
            .chain(&others)
            .map(|file| file.path.clone())
            .collect();
        let mut groups: BTreeMap<String, Vec<StoredTiddler>> = BTreeMap::new();
        for file in others {
            let title = file.fields["title"].clone();
            groups.entry(title).or_default().push(file);
        }
        let mut not_moved = BTreeSet::new();
        for (title, mut files) in groups {
            files.extend(loaded.remove(&title));
            files.sort_by(|a, b| a.path.cmp(&b.path));
            let gives_way = |old: &StoredTiddler, new: &StoredTiddler| {
                self.beside.contains(&(old.path.clone(), new.path.clone()))
            };
            let saved = files
                .iter()
                .position(|new| files.iter().any(|old| gives_way(old, new)));
            let shown = files.remove(saved.unwrap_or_else(|| self.shown_index(&files)));
            for other in files {
                let pair = (other.path.clone(), shown.path.clone());
                if !self.beside.contains(&pair) {
                    self.settle(&title, &shown, &other);
                } else if !self.give_way(&title, &shown.path, &other.path) {
                    not_moved.insert(pair);
                }
            }
            loaded.insert(title, shown);
        }
        // A pair ends once both files have been read and no move is left to do.
        let unreadable = std::mem::take(&mut self.unreadable);
        self.retain_beside(|pair| {
            unreadable.contains_key(&pair.0) || !read.contains(&pair.1) || not_moved.contains(pair)
        });
        self.unreadable = unreadable;
    }

    pub(super) fn retain_beside(&mut self, keep: impl Fn(&(PathBuf, PathBuf)) -> bool) {
        let before = self.beside.len();
        self.beside.retain(|pair| keep(pair));
        if self.beside.len() != before {
            self.write_beside();
        }
    }

    /// Moves `old`, which was unreadable while the app saved `shown`, to the conflicts folder.
    fn give_way(&mut self, title: &str, shown: &Path, old: &Path) -> bool {
        let relative = |path: &Path| {
            let path = path.strip_prefix(&self.root_dir).unwrap_or(path);
            path.display().to_string()
        };
        let (kept, path) = (relative(shown), relative(old));
        match self.move_to_conflicts(old) {
            Ok(moved) => {
                let moved = relative(&moved);
                self.moved_files.push(format!(
                    "\"{title}\" was saved while {path} could not be read. Tiddly shows {kept} and moved {path} to {moved}."
                ));
                true
            }
            Err(error) => {
                self.hidden_files.push(format!(
                    "Two files are titled \"{title}\". Tiddly shows {kept}. It could not move {path}: {error}."
                ));
                false
            }
        }
    }

    /// Remembers that `saved` was written while some files could not be read, one of which
    /// may turn out to hold the same note.
    pub(super) fn note_saved_beside_unreadable(&mut self, saved: &Path) {
        if self.format != WikiFormat::Native {
            return;
        }
        let before = self.beside.len();
        let unreadable = self.unreadable.keys().filter(|old| *old != saved);
        self.beside
            .extend(unreadable.map(|old| (old.clone(), saved.to_path_buf())));
        if self.beside.len() != before {
            self.write_beside();
        }
    }

    pub(super) fn read_beside(&self) -> BTreeSet<(PathBuf, PathBuf)> {
        let contents = self.fs.read_to_string(&self.root_dir.join(BESIDE_FILE));
        contents
            .unwrap_or_default()
            .lines()
            .filter_map(|line| line.split_once('\t'))
            .map(|(old, new)| (self.root_dir.join(old), self.root_dir.join(new)))
            .collect()
    }

    fn write_beside(&self) {
        let file = self.root_dir.join(BESIDE_FILE);
        let relative = |path: &Path| {
            let path = path.strip_prefix(&self.root_dir).unwrap_or(path);
            path.display().to_string()
        };
        let lines: String = self
            .beside
            .iter()
            .map(|(old, new)| format!("{}\t{}\n", relative(old), relative(new)))
            .collect();
        let written = if lines.is_empty() {
            self.fs.remove_file(&file)
        } else {
            self.fs
                .create_dir_all(&self.root_dir.join("conflicts"))
                .and_then(|()| self.fs.write(&file, lines.as_bytes()))
        };
        if let Err(error) = written {
            eprintln!("[tiddly] could not write {BESIDE_FILE}: {error}");
        }
    }

    /// The newest file decides the format. Among files of that format the shortest name wins
    /// (`Note.tid`, not `Note (conflicted copy).tid`), whatever their dates or order on disk.
    fn shown_index(&self, files: &[StoredTiddler]) -> usize {
        let modified = |path: &Path| self.fs.metadata(path).ok().map(|meta| meta.modified);
        let format = files
            .iter()
            .max_by_key(|file| (modified(&file.path), &file.path))
            .and_then(|file| file.path.extension());
        let name_len = |path: &Path| path.file_name().map(OsStr::len);
        (0..files.len())
            .filter(|&index| files[index].path.extension() == format)
            .min_by_key(|&index| (name_len(&files[index].path), &files[index].path))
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
            if holds_all {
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
        if self.fs.exists(&meta) {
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
    fn an_unreadable_file_does_not_stop_the_others_from_being_settled() {
        let temp = tempdir().unwrap();
        put(&temp, "Note.tid", TID, 600);
        let mut store = open(&temp).0;
        put(&temp, "Note.md", "new", 60);
        fs::write(temp.path().join("tiddlers/zz.tid"), [0xff, 0xfe]).unwrap();

        store.reload_from_disk().unwrap();
        assert_eq!(store.get_tiddler("Note").unwrap()["text"], "new");
        assert_eq!(read(&temp, "conflicts/Note.tid"), TID);
        let warnings = store.file_warnings().join("\n");
        assert!(warnings.contains("zz.tid"), "{warnings}");
    }
}
