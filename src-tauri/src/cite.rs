//! Citation library: reads BibTeX, BibLaTeX, RIS and CSL-JSON files into CSL-JSON items.
//!
//! Weavon (`weavon` with the `citeproc` feature, pinned in Cargo.toml) does the parsing,
//! so the items match what tiddly-docs feeds to the same CSL processor at export.
//! Each item is a CSL-JSON object whose `id` is the citation key.

use std::collections::{BTreeSet, HashMap};
use std::path::Path;

use serde::{Deserialize, Serialize};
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
    read_library(text, format).map(|(items, _)| items)
}

/// Like `parse_library`, and counts the entries left out because they cannot be read or have no
/// citation key.
pub(crate) fn read_library(text: &str, format: BibFormat) -> AppResult<(Vec<Value>, usize)> {
    let text = text.trim_start_matches('\u{feff}');
    let (mut items, skipped) = match format {
        BibFormat::CslJson => read_csl_json(text)?,
        _ => match parse(text, format) {
            Ok(items) => (items, 0),
            Err(error) => read_by_entry(text, format).ok_or(error)?,
        },
    };
    let read = items.len();
    items.retain(|item| item["id"].as_str().is_some_and(|id| !id.is_empty()));
    let keyless = read - items.len();
    Ok((items, skipped + keyless))
}

/// CSL-JSON, keyed by the citation key where an item names one (Zotero's own `id` is a URI).
fn read_csl_json(text: &str) -> AppResult<(Vec<Value>, usize)> {
    let as_is = || Ok((parse(text, BibFormat::CslJson)?, 0));
    let Ok(mut json) = serde_json::from_str::<Value>(text) else {
        return as_is();
    };
    let list = match &mut json {
        Value::Array(list) => list,
        Value::Object(object) => match object.get_mut("items") {
            Some(Value::Array(list)) => list,
            _ => return as_is(),
        },
        _ => return as_is(),
    };
    let mut list = std::mem::take(list);
    let total = list.len();
    // Zotero's own formats, such as "BetterBibTeX JSON", are not CSL-JSON: authors and dates
    // would be lost.
    list.retain(|item| item.get("itemType").is_none());
    for item in &mut list {
        let key = ["citation-key", "citekey", "citationKey"]
            .iter()
            .find_map(|field| item.get(*field)?.as_str().filter(|key| !key.is_empty()))
            .map(str::to_owned);
        if let (Some(key), Some(item)) = (key, item.as_object_mut()) {
            item.insert("id".into(), Value::String(key));
        }
    }
    let read = |list: &[Value]| parse(&Value::from(list.to_vec()).to_string(), BibFormat::CslJson);
    let items = match read(&list) {
        Ok(items) => items,
        Err(error) => {
            list.retain(|item| read(std::slice::from_ref(item)).is_ok());
            if list.is_empty() {
                return Err(error);
            }
            read(&list)?
        }
    };
    Ok((items, total - list.len()))
}

/// Reads a BibTeX or RIS file that fails as a whole one entry at a time, without the entries
/// that fail. `None` when no entry can be read.
fn read_by_entry(text: &str, format: BibFormat) -> Option<(Vec<Value>, usize)> {
    let mut entries = Vec::new();
    let (mut start, mut offset) = (0, 0);
    for line in text.split_inclusive('\n') {
        // A RIS record ends with its `ER` line; a BibTeX entry starts with a line `@type{`.
        let cut = if format == BibFormat::Ris {
            line.starts_with("ER ").then_some(offset + line.len())
        } else {
            line.trim_start()
                .strip_prefix('@')
                .and_then(|rest| rest.split_once('{'))
                .filter(|(kind, _)| kind.trim().chars().all(|c| c.is_ascii_alphabetic()))
                .map(|_| offset)
        };
        offset += line.len();
        if let Some(cut) = cut.filter(|&cut| cut >= start) {
            entries.push(&text[start..cut]);
            // A comment is left out whole, so that the entries inside it stay out.
            start = match format {
                BibFormat::Ris => cut,
                _ => cut + comment_length(&text[cut..]).unwrap_or(0),
            };
        }
    }
    entries.push(&text[start..]);

    let (mut macros, mut good, mut skipped) = (Macros::default(), String::new(), 0);
    for entry in entries {
        let entry = entry.trim_start();
        // Each entry is tried with the `@string` macros it names, so that they still expand.
        if parse(&format!("{}{entry}", macros.needed_by(entry)), format).is_err() {
            skipped += 1;
            continue;
        }
        good.push_str(entry);
        if entry
            .get(..7)
            .is_some_and(|kind| kind.eq_ignore_ascii_case("@string"))
        {
            macros.define(entry);
        }
    }
    let items = parse(&good, format).ok()?;
    (!items.is_empty()).then_some((items, skipped))
}

/// The length of the `@comment{...}` at the start of `text`. `None` when `text` does not start
/// with a comment, or its brace never closes.
fn comment_length(text: &str) -> Option<usize> {
    let (kind, _) = text.trim_start().strip_prefix('@')?.split_once('{')?;
    if !kind.trim().eq_ignore_ascii_case("comment") {
        return None;
    }
    let mut depth = 0;
    let mut chars = text.char_indices();
    while let Some((at, c)) = chars.next() {
        match c {
            // Weavon does not count an escaped brace.
            '\\' => _ = chars.next(),
            '{' => depth += 1,
            '}' if depth == 1 => return Some(at + 1),
            '}' => depth -= 1,
            _ => {}
        }
    }
    None
}

/// The `@string` definitions read so far. An entry is tried with the ones it names only: all of
/// them before each entry takes time that grows with entries times strings.
#[derive(Default)]
struct Macros<'a> {
    /// Each definition's text, and the earlier definitions that it names.
    defined: Vec<(&'a str, Vec<usize>)>,
    /// The latest definition of each name.
    latest: HashMap<String, usize>,
}

/// The words of `text` that can be a macro name, as Weavon splits and compares them.
fn words(text: &str) -> impl Iterator<Item = String> + '_ {
    text.split(|c: char| c.is_whitespace() || "{},=#()\"%@".contains(c))
        .filter(|word| !word.is_empty())
        .map(str::to_lowercase)
}

impl<'a> Macros<'a> {
    fn named_in(&self, text: &str) -> Vec<usize> {
        words(text)
            .filter_map(|word| self.latest.get(&word).copied())
            .collect()
    }

    /// The text of the definitions that `entry` names, and of those that they name, in file order.
    fn needed_by(&self, entry: &str) -> String {
        let mut needed = BTreeSet::new();
        let mut next = self.named_in(entry);
        while let Some(index) = next.pop() {
            if needed.insert(index) {
                next.extend_from_slice(&self.defined[index].1);
            }
        }
        needed
            .into_iter()
            .map(|index| self.defined[index].0)
            .collect()
    }

    fn define(&mut self, text: &'a str) {
        let named = self.named_in(text);
        // One line can hold more than one `@string`.
        for (kind, body) in text.split('@').filter_map(|part| part.split_once('{')) {
            if !kind.trim().eq_ignore_ascii_case("string") {
                continue;
            }
            let mut lines = body
                .lines()
                .map(|line| line.split('%').next().unwrap_or(""));
            if let Some(name) = lines.find_map(|line| words(line).next()) {
                self.latest.insert(name, self.defined.len());
            }
        }
        self.defined.push((text, named));
    }
}

/// Parses bibliography text as a whole.
fn parse(text: &str, format: BibFormat) -> AppResult<Vec<Value>> {
    use weavon::ast::{Meta, MetaValue, Pandoc};
    use weavon::citeproc::{csljson, filter::BibFormat as WeavonFormat};
    use weavon::{Context, ConversionLimits, Writer, WriterOptions};

    // Library files come from other apps, so parse them with Weavon's limits for untrusted input.
    let mut context = Context::pure();
    context.set_conversion_limits(ConversionLimits::restricted());
    let failed = |error: weavon::Error| format!("Could not read the bibliography: {error}");

    let doc = match format {
        BibFormat::CslJson => {
            csljson::read_document_unpadded(text, context.limits.max_nesting_depth)
                .map_err(failed)?
        }
        BibFormat::BibTeX | BibFormat::BibLaTeX | BibFormat::Ris => {
            let weavon_format = match format {
                BibFormat::BibTeX => WeavonFormat::BibTeX,
                BibFormat::Ris => WeavonFormat::Ris,
                _ => WeavonFormat::BibLaTeX,
            };
            let references =
                weavon::bibliography_references(&mut context, text, "library", weavon_format)
                    .map_err(failed)?;
            let mut meta = Meta::default();
            meta.0
                .insert("references".into(), MetaValue::MetaList(references));
            Pandoc {
                meta,
                blocks: Vec::new(),
            }
        }
    };

    let Some(Writer::Text(writer)) = csljson::writer("csljson") else {
        return Err("Weavon has no CSL-JSON writer".into());
    };
    let json = writer
        .write(&doc, &WriterOptions::default(), &mut context)
        .map_err(failed)?;
    if json.trim().is_empty() {
        return Ok(Vec::new());
    }
    serde_json::from_str(&json).map_err(|error| format!("Weavon wrote invalid CSL-JSON: {error}"))
}

/// One cited source inside a citation group, as the iframe parser sends it.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CiteItem {
    pub key: String,
    #[serde(default)]
    pub prefix: String,
    /// Locator and suffix text, for example `, p. 12`.
    #[serde(default)]
    pub suffix: String,
    /// `[-@key]`: show the year without the author.
    #[serde(default)]
    pub suppress_author: bool,
    /// Bare `@key` in running text: the author is part of the sentence.
    #[serde(default)]
    pub author_in_text: bool,
}

/// A formatted bibliography entry.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub(crate) struct BibEntry {
    pub key: String,
    pub html: String,
}

/// The citations of one tiddler, formatted with one style.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub(crate) struct Rendered {
    /// HTML for each citation group, in the order given.
    pub citations: Vec<String>,
    /// The bibliography entries of the cited sources, in style order.
    pub bibliography: Vec<BibEntry>,
    /// Cited keys that are not in the library.
    pub missing: Vec<String>,
    /// Set when Zotero could not be asked and saved copies were used instead.
    pub warning: Option<String>,
}

/// Formats citation groups and their bibliography with a CSL style.
///
/// `style` is CSL XML text; `None` uses Weavon's built-in author-date style.
pub(crate) fn render(
    groups: &[Vec<CiteItem>],
    references: &[Value],
    style: Option<&str>,
) -> AppResult<Rendered> {
    use weavon::ast::{Attr, Block, Citation, CitationMode, Inline, MetaValue, Pandoc};
    use weavon::citeproc::{csljson, filter};
    use weavon::{Context, ConversionLimits, PureHost};

    if groups.is_empty() {
        return Ok(Rendered::default());
    }
    const STYLE_FILE: &str = "style.csl";
    let failed = |error: weavon::Error| format!("Could not format citations: {error}");

    // The style lives in an in-memory host: the CSL processor never touches the disk or network.
    let mut host = PureHost::default();
    if let Some(style) = style {
        host.files
            .insert(STYLE_FILE.into(), style.as_bytes().to_vec());
    }
    let mut context = Context::new(Box::new(host));
    context.set_conversion_limits(ConversionLimits::restricted());

    let known: std::collections::HashSet<&str> = references
        .iter()
        .filter_map(|item| item["id"].as_str())
        .collect();
    let mut missing: Vec<String> = Vec::new();
    for item in groups.iter().flatten() {
        if !known.contains(item.key.as_str()) && !missing.contains(&item.key) {
            missing.push(item.key.clone());
        }
    }

    let library_json = serde_json::to_string(references).map_err(|error| error.to_string())?;
    let library = csljson::read_document_unpadded(&library_json, context.limits.max_nesting_depth)
        .map_err(failed)?;
    let mut doc = Pandoc {
        meta: library.meta,
        blocks: Vec::new(),
    };
    doc.meta.0.remove("nocite");
    if style.is_some() {
        doc.meta
            .0
            .insert("csl".into(), MetaValue::MetaString(STYLE_FILE.into()));
    }

    let words = |text: &str| -> Vec<Inline> {
        let mut inlines = Vec::new();
        for (index, word) in text.split(' ').enumerate() {
            if index > 0 {
                inlines.push(Inline::Space);
            }
            if !word.is_empty() {
                inlines.push(Inline::Str(word.into()));
            }
        }
        inlines
    };
    for (index, group) in groups.iter().enumerate() {
        let citations = group
            .iter()
            .map(|item| Citation {
                id: item.key.as_str().into(),
                prefix: words(&item.prefix),
                suffix: words(&item.suffix),
                mode: if item.suppress_author {
                    CitationMode::SuppressAuthor
                } else if item.author_in_text {
                    CitationMode::AuthorInText
                } else {
                    CitationMode::NormalCitation
                },
                note_num: index as i64 + 1,
                hash: 0,
            })
            .collect();
        doc.blocks.push(Block::Para(vec![Inline::Cite(Box::new((
            citations,
            Vec::new(),
        )))]));
    }
    let refs_attr = Attr {
        id: "refs".into(),
        classes: Vec::new(),
        attributes: Vec::new(),
    };
    doc.blocks
        .push(Block::Div(Box::new((refs_attr, Vec::new()))));

    let mut find_resource = |context: &mut Context, name: &str| {
        context.host().file_exists(name).then(|| name.to_owned())
    };
    let mut yaml_references = |_: &mut Context, _: &str, _: &str| Ok(Vec::new());
    let hooks = filter::Hooks {
        find_resource: &mut find_resource,
        yaml_references: &mut yaml_references,
        bib_references: None,
    };
    filter::process_citations(&mut context, &mut doc, hooks).map_err(failed)?;

    let Some(weavon::Writer::Text(html)) = weavon::formats::writer("html") else {
        return Err("Weavon has no HTML writer".into());
    };
    let write = |blocks: Vec<Block>, context: &mut Context| -> AppResult<String> {
        let part = Pandoc {
            meta: Default::default(),
            blocks,
        };
        let mut options = weavon::WriterOptions::default();
        options.wrap_text = weavon::WrapOption::WrapNone;
        Ok(html
            .write(&part, &options, context)
            .map_err(failed)?
            .to_string())
    };

    let mut rendered = Rendered {
        missing,
        ..Rendered::default()
    };
    for block in doc.blocks.iter().take(groups.len()) {
        let Block::Para(inlines) = block else {
            continue;
        };
        let text = write(vec![Block::Plain(inlines.clone())], &mut context)?;
        rendered.citations.push(text.trim().to_owned());
    }
    for block in &doc.blocks[groups.len()..] {
        let Block::Div(div) = block else { continue };
        if div.0.id != "refs" {
            continue;
        }
        for entry in &div.1 {
            let Block::Div(entry) = entry else { continue };
            let key = entry
                .0
                .id
                .strip_prefix("ref-")
                .unwrap_or(&entry.0.id)
                .to_owned();
            let html = write(entry.1.clone(), &mut context)?;
            rendered.bibliography.push(BibEntry {
                key,
                html: html.trim().to_owned(),
            });
        }
    }
    Ok(rendered)
}

/// A CSL style that ships with the app (`src-tauri/styles/`, vendored from the CSL project).
#[derive(Debug, Clone, Copy, Serialize)]
pub(crate) struct BundledStyle {
    pub id: &'static str,
    pub title: &'static str,
    #[serde(skip)]
    pub text: &'static str,
}

pub(crate) const DEFAULT_STYLE: &str = "apa";

pub(crate) const BUNDLED_STYLES: &[BundledStyle] = &[
    BundledStyle {
        id: "apa",
        title: "APA 7th edition",
        text: include_str!("../styles/apa.csl"),
    },
    BundledStyle {
        id: "chicago-author-date",
        title: "Chicago (author-date)",
        text: include_str!("../styles/chicago-author-date.csl"),
    },
    BundledStyle {
        id: "harvard-cite-them-right",
        title: "Harvard (Cite Them Right)",
        text: include_str!("../styles/harvard-cite-them-right.csl"),
    },
    BundledStyle {
        id: "ieee",
        title: "IEEE",
        text: include_str!("../styles/ieee.csl"),
    },
    BundledStyle {
        id: "nlm-citation-sequence",
        title: "Vancouver (NLM)",
        text: include_str!("../styles/nlm-citation-sequence.csl"),
    },
];

/// The CSL text for a style setting: a bundled style id, a `.csl` file path, or nothing for APA 7.
pub(crate) fn resolve_style(style: Option<&str>) -> AppResult<String> {
    let style = style
        .map(str::trim)
        .filter(|style| !style.is_empty())
        .unwrap_or(DEFAULT_STYLE);
    if let Some(bundled) = BUNDLED_STYLES.iter().find(|bundled| bundled.id == style) {
        return Ok(bundled.text.to_owned());
    }
    if style.to_ascii_lowercase().ends_with(".csl") {
        return std::fs::read_to_string(style)
            .map_err(|error| format!("Cannot read style {style}: {error}"));
    }
    Err(format!("Unknown citation style: {style}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn library() -> Vec<Value> {
        parse_library(&fixture("biblatex.bib"), BibFormat::BibLaTeX).unwrap()
    }

    fn cite(key: &str) -> CiteItem {
        CiteItem {
            key: key.into(),
            ..CiteItem::default()
        }
    }

    #[test]
    fn default_style_formats_author_date_citations_and_bibliography() {
        let out = render(&[vec![cite("smith2024")]], &library(), None).unwrap();
        assert_eq!(out.citations.len(), 1);
        assert!(
            out.citations[0].contains("Smith") && out.citations[0].contains("2024"),
            "{:?}",
            out.citations
        );
        assert_eq!(out.bibliography.len(), 1, "only cited sources are listed");
        assert_eq!(out.bibliography[0].key, "smith2024");
        assert!(
            out.bibliography[0]
                .html
                .contains("“Spaced Repetition at Scale.”"),
            "{:?}",
            out.bibliography
        );
        assert!(out.missing.is_empty());
    }

    #[test]
    fn groups_keep_their_order_and_locators() {
        let located = CiteItem {
            suffix: ", p. 12".into(),
            ..cite("lee2020")
        };
        let out = render(&[vec![cite("smith2024")], vec![located]], &library(), None).unwrap();
        assert!(out.citations[0].contains("Smith"));
        assert!(
            out.citations[1].contains("Lee") && out.citations[1].contains("12"),
            "{:?}",
            out.citations
        );
        assert_eq!(out.bibliography.len(), 2);
    }

    #[test]
    fn suppress_author_shows_only_the_year() {
        let out = render(
            &[vec![CiteItem {
                suppress_author: true,
                ..cite("lee2020")
            }]],
            &library(),
            None,
        )
        .unwrap();
        assert!(
            out.citations[0].contains("2020") && !out.citations[0].contains("Lee"),
            "{:?}",
            out.citations
        );
    }

    #[test]
    fn unknown_keys_are_reported_as_missing() {
        let out = render(&[vec![cite("smith2024"), cite("nope")]], &library(), None).unwrap();
        assert_eq!(out.missing, vec!["nope".to_string()]);
        assert_eq!(out.bibliography.len(), 1);
    }

    #[test]
    fn a_given_csl_style_is_used() {
        let style = fixture("numeric.csl");
        let out = render(
            &[vec![cite("lee2020")], vec![cite("smith2024")]],
            &library(),
            Some(&style),
        )
        .unwrap();
        assert_eq!(
            out.citations[0],
            r#"<span class="citation" data-cites="lee2020">[1]</span>"#
        );
        assert!(out.citations[1].contains("[2]"), "{:?}", out.citations);
        assert!(
            out.bibliography[0].html.contains("[1]"),
            "{:?}",
            out.bibliography
        );
    }

    #[test]
    fn a_broken_style_is_an_error() {
        assert!(render(&[vec![cite("lee2020")]], &library(), Some("<style")).is_err());
    }

    #[test]
    fn no_groups_render_nothing() {
        assert_eq!(render(&[], &library(), None).unwrap(), Rendered::default());
    }

    fn fixture(name: &str) -> String {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/cite")
            .join(name);
        std::fs::read_to_string(path).unwrap()
    }

    fn item<'a>(items: &'a [Value], id: &str) -> &'a Value {
        items
            .iter()
            .find(|item| item["id"] == id)
            .unwrap_or_else(|| panic!("no item {id} in {items:?}"))
    }

    #[test]
    fn commented_out_entries_stay_out_of_a_file_read_by_entry() {
        let text = "@book{bad, title={Unclosed {brace}, year={2001}}\n\
                    @Comment{\n@article{smith, title={Draft \\} {one}}}\n}\n\
                    @article{smith, title={Final}}\n";
        let (items, skipped) = read_library(text, BibFormat::BibLaTeX).unwrap();
        assert_eq!((items.len(), skipped), (1, 1), "{items:?}");
        assert_eq!(items[0]["title"], "Final");

        // A comment that never closes does not take the rest of the file with it.
        let text = "@comment{ open\n@book{kept, title={Kept}}\n";
        let (items, skipped) = read_library(text, BibFormat::BibLaTeX).unwrap();
        assert_eq!((items.len(), skipped), (1, 1), "{items:?}");
    }

    #[test]
    fn strings_expand_in_a_file_read_by_entry() {
        let text = "@string{a = {Nature}}\n@String{ B = a # { Physics}}\n\
                    @article{one, title={One}, journal = b}\n\
                    @book{bad, title={Unclosed {brace}, year={2001}}\n\
                    @string{a = {Science}}\n@string{b = b # { and } # a}\n\
                    @article{two, title={Two}, journal = B}\n";
        let (items, skipped) = read_library(text, BibFormat::BibLaTeX).unwrap();
        assert_eq!(skipped, 1);
        assert_eq!(item(&items, "one")["container-title"], "Nature Physics");
        assert_eq!(
            item(&items, "two")["container-title"],
            "Nature Physics and Science"
        );
    }

    #[test]
    fn format_follows_the_extension() {
        assert_eq!(
            format_for_path(Path::new("lib.bib")),
            Some(BibFormat::BibLaTeX)
        );
        assert_eq!(
            format_for_path(Path::new("lib.bibtex")),
            Some(BibFormat::BibTeX)
        );
        assert_eq!(format_for_path(Path::new("lib.RIS")), Some(BibFormat::Ris));
        assert_eq!(
            format_for_path(Path::new("My Library.json")),
            Some(BibFormat::CslJson)
        );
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
        assert_eq!(
            smith["author"][1],
            json!({ "family": "Müller", "given": "Jörg" }),
            "LaTeX accents decode"
        );
        assert_eq!(item(&items, "lee2020")["type"], "book");
    }

    #[test]
    fn biblatex_crossref_inherits_parent_fields() {
        let items = parse_library(&fixture("biblatex.bib"), BibFormat::BibLaTeX).unwrap();
        let chen = item(&items, "chen2021");
        assert_eq!(
            chen["container-title"],
            "Proceedings of the knowledge workshop"
        );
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
        assert_eq!(
            parse_library("", BibFormat::BibLaTeX).unwrap(),
            Vec::<Value>::new()
        );
    }

    #[test]
    fn every_bundled_style_formats_a_citation_and_an_entry() {
        assert_eq!(BUNDLED_STYLES.len(), 5);
        for style in BUNDLED_STYLES {
            let out = render(&[vec![cite("lee2020")]], &library(), Some(style.text)).unwrap();
            assert!(!out.citations[0].is_empty(), "{}", style.id);
            assert_eq!(out.bibliography.len(), 1, "{}", style.id);
        }
    }

    #[test]
    fn apa_is_the_default_style() {
        let apa = resolve_style(None).unwrap();
        let out = render(
            &[vec![CiteItem {
                suffix: ", p. 12".into(),
                ..cite("lee2020")
            }]],
            &library(),
            Some(&apa),
        )
        .unwrap();
        assert!(
            out.citations[0].contains("(Lee, 2020, p. 12)"),
            "{:?}",
            out.citations
        );
        assert_eq!(resolve_style(Some("")).unwrap(), apa);
    }

    #[test]
    fn styles_resolve_by_bundled_id_or_csl_path() {
        assert!(resolve_style(Some("ieee")).unwrap().contains("IEEE"));
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/cite/numeric.csl");
        assert!(resolve_style(path.to_str())
            .unwrap()
            .contains("Tiddly test numeric"));
        assert!(resolve_style(Some("no-such-style"))
            .unwrap_err()
            .contains("Unknown citation style"));
        assert!(resolve_style(Some("/tmp/missing.csl"))
            .unwrap_err()
            .contains("Cannot read style"));
    }
}
