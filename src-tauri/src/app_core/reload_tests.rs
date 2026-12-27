//! `reload_from_disk` reads only the files that changed since the last load,
//! and the skinny list the syncer polls leaves out every body.

use std::{
    io,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc,
    },
};

use super::{vfs::FsMetadata, Fs, MemFs, WikiStore};

#[derive(Default)]
struct CountingFs {
    inner: MemFs,
    reads: AtomicUsize,
    unreadable_folder: AtomicBool,
}

impl CountingFs {
    fn take_reads(&self) -> usize {
        self.reads.swap(0, Ordering::SeqCst)
    }
}

impl Fs for CountingFs {
    fn read(&self, path: &Path) -> io::Result<Vec<u8>> {
        self.reads.fetch_add(1, Ordering::SeqCst);
        self.inner.read(path)
    }
    fn write(&self, path: &Path, contents: &[u8]) -> io::Result<()> {
        self.inner.write(path, contents)
    }
    fn create_dir_all(&self, path: &Path) -> io::Result<()> {
        self.inner.create_dir_all(path)
    }
    fn remove_file(&self, path: &Path) -> io::Result<()> {
        self.inner.remove_file(path)
    }
    fn remove_dir(&self, path: &Path) -> io::Result<()> {
        self.inner.remove_dir(path)
    }
    fn read_dir(&self, path: &Path) -> io::Result<Vec<PathBuf>> {
        self.inner.read_dir(path)
    }
    fn walk_files(
        &self,
        root: &Path,
        keep: &dyn Fn(&Path) -> bool,
    ) -> (Vec<PathBuf>, io::Result<()>) {
        if self.unreadable_folder.load(Ordering::SeqCst) {
            return (Vec::new(), Err(io::ErrorKind::PermissionDenied.into()));
        }
        self.inner.walk_files(root, keep)
    }
    fn metadata(&self, path: &Path) -> io::Result<FsMetadata> {
        self.inner.metadata(path)
    }
    fn rename(&self, from: &Path, to: &Path) -> io::Result<()> {
        self.inner.rename(from, to)
    }
}

const ROOT: &str = "/wiki";

fn note_path(name: &str) -> PathBuf {
    Path::new(ROOT).join("tiddlers").join(format!("{name}.tid"))
}

fn write_note(fs: &CountingFs, name: &str, text: &str) {
    let body = format!("title: {name}\n\n{text}");
    fs.write(&note_path(name), body.as_bytes()).unwrap();
}

fn store_with(names: &[&str]) -> (Arc<CountingFs>, WikiStore) {
    let fs = Arc::new(CountingFs::default());
    fs.create_dir_all(&Path::new(ROOT).join("tiddlers"))
        .unwrap();
    for name in names {
        write_note(&fs, name, "first");
    }
    let mut store = WikiStore::with_fs(PathBuf::from(ROOT), fs.clone()).unwrap();
    store.reload_from_disk().unwrap();
    fs.take_reads();
    (fs, store)
}

fn edited_titles(store: &mut WikiStore) -> Vec<String> {
    let mut titles: Vec<String> = store
        .reload_with_external_edits()
        .unwrap()
        .into_iter()
        .map(|(title, _, _)| title)
        .collect();
    titles.sort();
    titles
}

#[test]
fn an_unchanged_folder_is_not_read_again() {
    let (fs, mut store) = store_with(&["A", "B", "C"]);
    store.reload_from_disk().unwrap();
    assert_eq!(fs.take_reads(), 0);
    assert_eq!(store.get_tiddler("B").unwrap()["text"], "first");
}

#[test]
fn only_the_edited_file_is_read_and_reported() {
    let (fs, mut store) = store_with(&["A", "B", "C"]);
    write_note(&fs, "B", "second, longer");
    assert_eq!(edited_titles(&mut store), vec!["B"]);
    assert_eq!(fs.take_reads(), 1);
    assert_eq!(store.get_tiddler("B").unwrap()["text"], "second, longer");
}

#[test]
fn added_and_removed_files_are_reported() {
    let (fs, mut store) = store_with(&["A", "B"]);
    fs.remove_file(&note_path("A")).unwrap();
    write_note(&fs, "New", "hello");
    assert_eq!(edited_titles(&mut store), vec!["A", "New"]);
    assert!(store.get_tiddler("A").is_err());
    assert_eq!(store.get_tiddler("New").unwrap()["text"], "hello");
}

#[test]
fn a_file_whose_title_changed_reports_both_titles() {
    let (fs, mut store) = store_with(&["A"]);
    fs.write(&note_path("A"), b"title: Renamed\n\nfirst\n")
        .unwrap();
    assert_eq!(edited_titles(&mut store), vec!["A", "Renamed"]);
    assert!(store.get_tiddler("A").is_err());
}

#[test]
fn a_save_from_the_app_is_not_reported_as_an_external_edit() {
    let (_fs, mut store) = store_with(&["A"]);
    let mut fields = store.get_tiddler("A").unwrap();
    fields.insert("text".into(), "saved in app".into());
    store.save_tiddler("A", fields).unwrap();
    assert!(edited_titles(&mut store).is_empty());
}

#[test]
fn a_failed_reload_keeps_the_tiddlers_and_reads_everything_next_time() {
    let (fs, mut store) = store_with(&["A", "B"]);
    fs.write(&note_path("Broken"), &[0xff, 0xfe]).unwrap();
    assert!(store.reload_from_disk().is_err());
    assert_eq!(store.get_tiddler("A").unwrap()["text"], "first");
    fs.remove_file(&note_path("Broken")).unwrap();
    fs.take_reads();
    store.reload_from_disk().unwrap();
    assert!(fs.take_reads() >= 2);
}

#[test]
fn changes_beside_an_unreadable_file_are_reported_once_it_is_gone() {
    let (fs, mut store) = store_with(&["A", "C"]);
    write_note(&fs, "A", "edited elsewhere");
    write_note(&fs, "Added", "hello");
    fs.write(&note_path("Broken"), &[0xff, 0xfe]).unwrap();
    assert!(store.reload_with_external_edits().is_err());
    assert_eq!(store.get_tiddler("C").unwrap()["text"], "first");
    fs.remove_file(&note_path("Broken")).unwrap();
    assert_eq!(edited_titles(&mut store), vec!["A", "Added"]);
}

#[test]
fn a_folder_that_cannot_be_walked_keeps_the_tiddlers() {
    let (fs, mut store) = store_with(&["A"]);
    fs.unreadable_folder.store(true, Ordering::SeqCst);
    assert!(store.reload_with_external_edits().is_err());
    assert!(store.get_tiddler("A").is_ok());
    fs.unreadable_folder.store(false, Ordering::SeqCst);
    assert!(edited_titles(&mut store).is_empty());
}

#[test]
fn skinny_tiddlers_keep_every_field_but_the_body_and_add_the_bag() {
    let (fs, mut store) = store_with(&[]);
    fs.write(&note_path("A"), b"title: A\ntags: x\ncustom: 1\n\nbody")
        .unwrap();
    store.reload_from_disk().unwrap();
    let skinny = store.get_skinny_tiddlers();
    let a = skinny.iter().find(|fields| fields["title"] == "A").unwrap();
    assert!(!a.contains_key("text"));
    assert_eq!(a["tags"], "x");
    assert_eq!(a["custom"], "1");
    assert_eq!(a["bag"], super::DEFAULT_BAG);
}
