//! An image or PDF of a vault or graph keeps the fields its own file cannot hold.

use std::fs;

use super::WikiStore;

const FOLDERS: [(&str, &str); 2] = [(".obsidian", "img"), ("logseq", "assets")];
const BYTES: &[u8] = b"\x89PNG\r\n\x1a\n\0\xff";

#[test]
fn tags_and_other_fields_of_an_attachment_come_back_after_a_restart() {
    for (marker, folder) in FOLDERS {
        for name in ["Map.png", "Paper.pdf"] {
            let dir = tempfile::tempdir().unwrap();
            fs::create_dir_all(dir.path().join(marker)).unwrap();
            fs::create_dir_all(dir.path().join(folder)).unwrap();
            let file = dir.path().join(folder).join(name);
            let meta = file.with_file_name(format!("{name}.meta"));
            fs::write(&file, BYTES).unwrap();
            let title = file.file_stem().unwrap().to_str().unwrap();
            let open = || WikiStore::new(dir.path().to_path_buf()).unwrap();

            let mut store = open();
            let plain = store.get_tiddler(title).unwrap();
            store.save_tiddler(title, plain.clone()).unwrap();
            assert!(!meta.exists(), "a file without such fields gets no .meta");

            let mut tagged = plain.clone();
            tagged.insert("tags".into(), "[[raised beds]] garden".into());
            tagged.insert("caption".into(), "one\ntwo".into());
            store.save_tiddler(title, tagged).unwrap();
            let mut store = open();
            let read = store.get_tiddler(title).unwrap();
            assert_eq!(read["tags"], "[[raised beds]] garden");
            assert_eq!(read["caption"], "one\ntwo");
            assert_eq!(read["type"], plain["type"]);
            assert_eq!(fs::read(&file).unwrap(), BYTES);

            fs::write(&meta, "tags: changed\ntitle: Else\n").unwrap();
            store.reload_from_disk().unwrap();
            assert_eq!(store.get_tiddler(title).unwrap()["tags"], "changed");

            store.save_tiddler(title, plain).unwrap();
            assert_eq!(fs::read_to_string(&meta).unwrap(), "title: Else\n");
            fs::write(&meta, "tags: changed\n").unwrap();
            let untagged = store.get_tiddler(title).unwrap();
            store.save_tiddler(title, untagged).unwrap();
            assert!(!meta.exists());

            let mut tagged = store.get_tiddler(title).unwrap();
            tagged.insert("tags".into(), "garden".into());
            store.save_tiddler(title, tagged).unwrap();
            assert!(meta.exists());
            store.delete_tiddler(title).unwrap();
            assert!(!file.exists() && !meta.exists());
        }
    }
}
