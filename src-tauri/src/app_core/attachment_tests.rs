//! An image or PDF of a vault or graph keeps the fields its own file cannot hold.

use std::{fs, path::Path};

use base64::{engine::general_purpose::STANDARD, Engine as _};

use super::{btree_map, WikiStore};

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

/// Saves a new tiddler, and returns it as the app reads it after a restart.
fn save_and_reopen(root: &Path, title: &str, type_: &str, text: &str) -> crate::TwFields {
    let open = || WikiStore::new(root.to_path_buf()).unwrap();
    let fields = btree_map([("type", type_), ("text", text)]);
    open().save_tiddler(title, fields).unwrap();
    open().get_tiddler(title).unwrap()
}

#[test]
fn a_new_attachment_gets_its_own_file_and_comes_back_under_its_title() {
    const SVG: &str = "<svg xmlns=\"http://www.w3.org/2000/svg\"/>";
    let bytes = STANDARD.encode(BYTES);
    for (marker, folder) in [(".obsidian", ""), ("logseq", "assets")] {
        for (title, type_, text, file) in [
            ("garden.png", "image/png", bytes.as_str(), "garden.png"),
            ("garden_bed", "image/gif", &bytes, "garden_bed.gif"),
            ("beds.JPEG", "image/jpeg", &bytes, "beds.JPEG"),
            ("Beds", "image/jpeg", &bytes, "Beds.jpg"),
            ("v1.2", "image/webp", &bytes, "v1.2.webp"),
            ("a/b: c.png", "image/png", &bytes, "a_b_ c.png"),
            ("plan.svg", "image/svg+xml", SVG, "plan.svg"),
            ("Paper.pdf", "application/pdf", &bytes, "Paper.pdf"),
        ] {
            let dir = tempfile::tempdir().unwrap();
            fs::create_dir_all(dir.path().join(marker)).unwrap();
            let folder = dir.path().join(folder);
            fs::create_dir_all(&folder).unwrap();
            let read = save_and_reopen(dir.path(), title, type_, text);
            assert_eq!((&*read["type"], &*read["text"]), (type_, text), "{title}");
            let saved = fs::read(folder.join(file)).expect(file);
            assert_eq!(saved, if text == SVG { SVG.as_bytes() } else { BYTES });
        }
    }
}

#[test]
fn a_new_attachment_without_a_file_format_of_its_own_comes_back() {
    for (marker, _) in FOLDERS {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join(marker)).unwrap();
        let bmp = STANDARD.encode(BYTES);
        let read = save_and_reopen(dir.path(), "scan.bmp", "image/bmp", &bmp);
        assert_eq!((&*read["type"], &*read["text"]), ("image/bmp", &*bmp));

        let mut store = WikiStore::new(dir.path().to_path_buf()).unwrap();
        let web = btree_map([
            ("type", "image/png"),
            ("_canonical_uri", "https://example.com/a.png"),
        ]);
        store.save_tiddler("a.png", web).unwrap();
        let read = save_and_reopen(dir.path(), "other", "image/png", &bmp);
        assert_eq!(read["text"], bmp);
        let store = WikiStore::new(dir.path().to_path_buf()).unwrap();
        let web = store.get_tiddler("a.png").unwrap();
        assert_eq!(web["_canonical_uri"], "https://example.com/a.png");
    }
}

#[test]
fn a_new_attachment_never_takes_the_file_or_the_title_of_another() {
    for (marker, folder) in [(".obsidian", ""), ("logseq", "assets")] {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join(marker)).unwrap();
        let folder = dir.path().join(folder);
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("map.png"), b"first").unwrap();
        let second = STANDARD.encode(b"second");
        let read = save_and_reopen(dir.path(), "map.png", "image/png", &second);
        assert_eq!(read["text"], second);
        let store = WikiStore::new(dir.path().to_path_buf()).unwrap();
        let first = store.get_tiddler("map").unwrap();
        assert_eq!(first["text"], STANDARD.encode(b"first"));

        // A file renamed in another app takes its new name.
        for end in ["", ".meta"] {
            let named = |name: &str| folder.join(format!("{name}.png{end}"));
            fs::rename(named("map_1"), named("plan")).unwrap();
        }
        let store = WikiStore::new(dir.path().to_path_buf()).unwrap();
        assert_eq!(store.get_tiddler("plan").unwrap()["text"], second);
        assert!(store.get_tiddler("map.png").is_err());
    }
}
