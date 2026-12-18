//! Citation library: reads BibTeX, BibLaTeX, RIS and CSL-JSON files into CSL-JSON items.
//!
//! Weavon (`weavon` with the `citeproc` feature, pinned in Cargo.toml) does the parsing,
//! so the items match what tiddly-docs feeds to the same CSL processor at export.
//! Each item is a CSL-JSON object whose `id` is the citation key.

use std::path::Path;

use serde_json::Value;

use crate::AppResult;

/// A bibliography file format that tiddly-cite reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum BibFormat {
    BibTeX,
    BibLaTeX,
    Ris,
    CslJson,
}

/// Picks the format from the file extension. `.bib` is BibLaTeX, as in Pandoc.
pub(crate) fn format_for_path(path: &Path) -> Option<BibFormat> {
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    match extension.as_str() {
        "bib" => Some(BibFormat::BibLaTeX),
        "bibtex" => Some(BibFormat::BibTeX),
        "ris" => Some(BibFormat::Ris),
        "json" => Some(BibFormat::CslJson),
        _ => None,
    }
}

/// Parses bibliography text into CSL-JSON items, one per entry.
pub(crate) fn parse_library(text: &str, format: BibFormat) -> AppResult<Vec<Value>> {
    use weavon::ast::{Meta, MetaValue, Pandoc};
    use weavon::citeproc::{csljson, filter::BibFormat as WeavonFormat};
    use weavon::{Context, ConversionLimits, Writer, WriterOptions};

    // Library files come from other apps, so parse them with Weavon's limits for untrusted input.
    let mut context = Context::pure();
    context.set_conversion_limits(ConversionLimits::restricted());
    let failed = |error: weavon::Error| format!("Could not read the bibliography: {error}");

    let doc = match format {
        BibFormat::CslJson => {
            csljson::read_document_unpadded(text, context.limits.max_nesting_depth).map_err(failed)?
        }
        BibFormat::BibTeX | BibFormat::BibLaTeX | BibFormat::Ris => {
            let weavon_format = match format {
                BibFormat::BibTeX => WeavonFormat::BibTeX,
                BibFormat::Ris => WeavonFormat::Ris,
                _ => WeavonFormat::BibLaTeX,
            };
            let references = weavon::bibliography_references(&mut context, text, "library", weavon_format).map_err(failed)?;
            let mut meta = Meta::default();
            meta.0.insert("references".into(), MetaValue::MetaList(references));
            Pandoc { meta, blocks: Vec::new() }
        }
    };

    let Some(Writer::Text(writer)) = csljson::writer("csljson") else {
        return Err("Weavon has no CSL-JSON writer".into());
    };
    let json = writer.write(&doc, &WriterOptions::default(), &mut context).map_err(failed)?;
    if json.trim().is_empty() {
        return Ok(Vec::new());
    }
    serde_json::from_str(&json).map_err(|error| format!("Weavon wrote invalid CSL-JSON: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn fixture(name: &str) -> String {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/cite").join(name);
        std::fs::read_to_string(path).unwrap()
    }

    fn item<'a>(items: &'a [Value], id: &str) -> &'a Value {
        items.iter().find(|item| item["id"] == id).unwrap_or_else(|| panic!("no item {id} in {items:?}"))
    }

    #[test]
    fn format_follows_the_extension() {
        assert_eq!(format_for_path(Path::new("lib.bib")), Some(BibFormat::BibLaTeX));
        assert_eq!(format_for_path(Path::new("lib.bibtex")), Some(BibFormat::BibTeX));
        assert_eq!(format_for_path(Path::new("lib.RIS")), Some(BibFormat::Ris));
        assert_eq!(format_for_path(Path::new("My Library.json")), Some(BibFormat::CslJson));
        assert_eq!(format_for_path(Path::new("notes.txt")), None);
    }

    #[test]
    fn biblatex_entries_become_csl_items_keyed_by_citekey() {
        let items = parse_library(&fixture("biblatex.bib"), BibFormat::BibLaTeX).unwrap();
        let smith = item(&items, "smith2024");
        assert_eq!(smith["type"], "article-journal");
        // Pandoc's reader turns English BibTeX titles into sentence case; CSL styles re-case them.
        assert_eq!(smith["title"], "Spaced repetition at scale");
        assert_eq!(smith["container-title"], "Nature", "@string macro expands");
        assert_eq!(smith["DOI"], "10.1000/xyz123");
        assert_eq!(smith["page"], "101-120");
        assert_eq!(smith["issued"], json!({ "date-parts": [[2024, 3]] }));
        assert_eq!(smith["author"][1], json!({ "family": "Müller", "given": "Jörg" }), "LaTeX accents decode");
        assert_eq!(item(&items, "lee2020")["type"], "book");
    }

    #[test]
    fn biblatex_crossref_inherits_parent_fields() {
        let items = parse_library(&fixture("biblatex.bib"), BibFormat::BibLaTeX).unwrap();
        let chen = item(&items, "chen2021");
        assert_eq!(chen["container-title"], "Proceedings of the knowledge workshop");
        assert_eq!(chen["publisher"], "Workshop Press");
        assert_eq!(chen["issued"], json!({ "date-parts": [[2021]] }));
    }

    #[test]
    fn bibtex_entries_parse() {
        let items = parse_library(&fixture("bibtex.bib"), BibFormat::BibTeX).unwrap();
        let doe = item(&items, "doe1999");
        assert_eq!(doe["container-title"], "Journal of Tests");
        assert_eq!(doe["issued"], json!({ "date-parts": [[1999, 1]] }));
    }

    #[test]
    fn ris_records_parse() {
        let items = parse_library(&fixture("refs.ris"), BibFormat::Ris).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0]["title"], "Reading in the Wild");
        assert_eq!(items[0]["author"][0]["family"], "Garcia");
        assert_eq!(items[0]["DOI"], "10.1000/ris");
    }

    #[test]
    fn csl_json_items_keep_their_ids() {
        let items = parse_library(&fixture("better-csl.json"), BibFormat::CslJson).unwrap();
        let ito = item(&items, "bbt2023");
        assert_eq!(ito["title"], "Exported by Better BibTeX");
        assert_eq!(ito["issued"], json!({ "date-parts": [[2023, 5, 1]] }));
    }

    #[test]
    fn broken_csl_json_is_an_error() {
        assert!(parse_library("[{\"id\": ", BibFormat::CslJson).is_err());
    }

    #[test]
    fn empty_bib_file_gives_no_items() {
        assert_eq!(parse_library("", BibFormat::BibLaTeX).unwrap(), Vec::<Value>::new());
    }
}
