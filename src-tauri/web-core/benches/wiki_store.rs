//! Store hot paths on a wiki folder on disk, at the sizes where users report
//! slowdowns. Run from src-tauri/: `cargo bench -p tiddly-web-core`.

use std::hint::black_box;

use criterion::{criterion_group, criterion_main, BenchmarkId, Criterion};
use tiddly_web_core::bench::{write_fixture, BenchWiki};

/// (notes, PDF attachments). PDFs are 256 KiB each.
const SIZES: [(usize, usize); 3] = [(500, 0), (2000, 0), (2000, 20)];
const PDF_BYTES: usize = 256 * 1024;

fn open(notes: usize, pdfs: usize) -> (tempfile::TempDir, BenchWiki) {
    let dir = tempfile::tempdir().unwrap();
    write_fixture(dir.path(), notes, pdfs, PDF_BYTES).unwrap();
    let wiki = BenchWiki::open(dir.path()).unwrap();
    (dir, wiki)
}

fn label(notes: usize, pdfs: usize) -> String {
    format!("{notes}n_{pdfs}pdf")
}

fn poll(c: &mut Criterion) {
    let mut group = c.benchmark_group("poll_unchanged");
    group.sample_size(10);
    for (notes, pdfs) in SIZES {
        let (_dir, mut wiki) = open(notes, pdfs);
        group.bench_function(BenchmarkId::from_parameter(label(notes, pdfs)), |b| {
            b.iter(|| black_box(wiki.poll().unwrap()))
        });
    }
    group.finish();
}

fn poll_after_external_edit(c: &mut Criterion) {
    let mut group = c.benchmark_group("poll_one_external_edit");
    group.sample_size(10);
    for (notes, pdfs) in SIZES {
        let (dir, mut wiki) = open(notes, pdfs);
        let path = dir.path().join("tiddlers").join("Note 1.tid");
        let original = std::fs::read_to_string(&path).unwrap();
        let mut flip = false;
        group.bench_function(BenchmarkId::from_parameter(label(notes, pdfs)), |b| {
            b.iter(|| {
                flip = !flip;
                let text = if flip {
                    original.replace("Lorem", "Edited")
                } else {
                    original.clone()
                };
                std::fs::write(&path, text).unwrap();
                black_box(wiki.poll().unwrap())
            })
        });
    }
    group.finish();
}

fn put(c: &mut Criterion) {
    let mut group = c.benchmark_group("put_tiddler");
    group.sample_size(10);
    for (notes, pdfs) in SIZES {
        let (_dir, mut wiki) = open(notes, pdfs);
        wiki.search("warm").unwrap();
        let mut n = 0u64;
        group.bench_function(BenchmarkId::from_parameter(label(notes, pdfs)), |b| {
            b.iter(|| {
                n += 1;
                wiki.put("Note 1", &format!("edit {n}")).unwrap()
            })
        });
    }
    group.finish();
}

fn search(c: &mut Criterion) {
    let mut group = c.benchmark_group("semantic_search");
    group.sample_size(10);
    for (notes, pdfs) in SIZES {
        let (_dir, mut wiki) = open(notes, pdfs);
        wiki.search("warm").unwrap();
        group.bench_function(BenchmarkId::from_parameter(label(notes, pdfs)), |b| {
            b.iter(|| black_box(wiki.search("consectetur topic7").unwrap()))
        });
    }
    group.finish();
}

criterion_group!(benches, poll, poll_after_external_edit, put, search);
criterion_main!(benches);
