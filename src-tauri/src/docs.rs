//! tiddly-docs: assembles a document from section sources and renders it
//! with Weavon (a Pandoc-compatible converter).

use serde::Deserialize;
use weavon::formats::{format_spec_with_mode, text_reader_with_mode, writer_with_mode};
use weavon::{CompatMode, Context, ConversionLimits, ReaderOptions, Sources, WriterOptions};
use weavon_ast::{Attr, Block, Inline, MetaValue, Pandoc};
use weavon_templates::{Template, Val};

/// One section of a document: the source text of one tiddler.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocSection {
    /// When set, the section starts with a level 1 heading with this text
    /// and its own headings move down one level.
    pub title: Option<String>,
    /// A Weavon reader name: `markdown`, `latex`, `typst`, `org` or `json`
    /// (Pandoc JSON, used for wikitext converted in the wiki).
    pub format: String,
    pub source: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocRequest {
    pub title: Option<String>,
    #[serde(default)]
    pub authors: Vec<String>,
    pub sections: Vec<DocSection>,
}

/// The export targets: (Weavon writer name, file extension).
pub const TARGETS: &[(&str, &str)] = &[
    ("pdf", "pdf"),
    ("docx", "docx"),
    ("html", "html"),
    ("latex", "tex"),
    ("markdown", "md"),
    ("typst", "typ"),
    ("odt", "odt"),
    ("epub", "epub"),
];

const MODE: CompatMode = CompatMode::Native;

/// Section sources are user content, so every conversion runs with
/// Weavon's restricted limits and no file or network access.
fn context() -> Context {
    let mut context = Context::pure();
    context.set_conversion_limits(ConversionLimits::restricted());
    context
}

/// Reads each section and joins them into one document with the
/// document's title and authors as metadata.
pub fn assemble(request: &DocRequest) -> Result<Pandoc, String> {
    let mut context = context();
    let mut doc = Pandoc {
        meta: Default::default(),
        blocks: Vec::new(),
    };
    for (index, section) in request.sections.iter().enumerate() {
        let name = section
            .title
            .clone()
            .unwrap_or_else(|| format!("section {}", index + 1));
        let unknown = || format!("{name}: unknown source format '{}'", section.format);
        let spec = format_spec_with_mode(&section.format, MODE);
        let reader = text_reader_with_mode(&spec.name, MODE).ok_or_else(unknown)?;
        let mut options = ReaderOptions::default();
        options.extensions = spec.extensions_with_mode(MODE).map_err(|_| unknown())?;
        options.native_features = true;
        let part = reader
            .read(
                &Sources::from_text(section.source.as_str()),
                &options,
                &mut context,
            )
            .map_err(|error| format!("{name}: {error}"))?;
        let mut blocks = part.blocks;
        if let Some(title) = &section.title {
            shift_headings(&mut blocks);
            doc.blocks
                .push(Block::header(1, Attr::default(), inlines(title)));
        }
        doc.blocks.extend(blocks);
    }
    if let Some(title) = &request.title {
        doc.meta
            .insert("title", MetaValue::MetaInlines(inlines(title)));
    }
    if !request.authors.is_empty() {
        let authors = request
            .authors
            .iter()
            .map(|a| MetaValue::MetaInlines(inlines(a)))
            .collect();
        doc.meta.insert("author", MetaValue::MetaList(authors));
    }
    Ok(doc)
}

/// Renders the document as a standalone file for one of [`TARGETS`].
pub fn render(request: &DocRequest, target: &str) -> Result<Vec<u8>, String> {
    if !TARGETS.iter().any(|(name, _)| *name == target) {
        return Err(format!("unknown export target '{target}'"));
    }
    let doc = assemble(request)?;
    let mut context = context();
    let mut options = WriterOptions::default();
    if target == "pdf" {
        return weavon_pdf::write_embedded_pdf_from_writer_options(&doc, &options, &mut context)
            .map_err(|error| format!("pdf: {error}"));
    }
    let spec = format_spec_with_mode(target, MODE);
    let writer = writer_with_mode(&spec.name, MODE)
        .ok_or_else(|| format!("unknown export target '{target}'"))?;
    options.extensions = spec
        .extensions_with_mode(MODE)
        .map_err(|error| format!("{target}: {error}"))?;
    options.native_features = true;
    if writer.renders_template() {
        options.template = default_template(target)?;
        options
            .variables
            .insert("pandoc-version", Val::text(weavon::PANDOC_VERSION));
    }
    writer
        .write(&doc, &options, &mut context)
        .map(|output| output.into_bytes())
        .map_err(|error| format!("{target}: {error}"))
}

/// Weavon's built-in Pandoc template for a writer (makes output standalone).
fn default_template(writer: &str) -> Result<Option<Template>, String> {
    let Some(source) = weavon_data::default_template(writer) else {
        return Ok(None);
    };
    let mut load = |path: &str| -> Result<String, String> {
        let name = path.rsplit('/').next().unwrap_or(path);
        weavon_data::data_file(&format!("templates/{name}"))
            .and_then(|bytes| std::str::from_utf8(bytes).ok())
            .map(str::to_owned)
            .ok_or_else(|| format!("missing template partial {path}"))
    };
    Template::compile(
        &format!("templates/default.{writer}"),
        source,
        128,
        &mut load,
    )
    .map(Some)
    .map_err(|error| format!("{writer} template: {error:?}"))
}

/// Plain text as Pandoc inlines: words separated by spaces.
fn inlines(text: &str) -> Vec<Inline> {
    let mut out = Vec::new();
    for word in text.split_whitespace() {
        if !out.is_empty() {
            out.push(Inline::Space);
        }
        out.push(Inline::Str(word.into()));
    }
    out
}

fn shift_headings(blocks: &mut [Block]) {
    for block in blocks {
        match block {
            Block::Header(header) => header.0 = (header.0 + 1).min(6),
            Block::Div(div) => shift_headings(&mut div.1),
            Block::BlockQuote(inner) => shift_headings(inner),
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn section(format: &str, source: &str) -> DocSection {
        DocSection {
            title: None,
            format: format.into(),
            source: source.into(),
        }
    }

    fn request(sections: Vec<DocSection>) -> DocRequest {
        DocRequest {
            sections,
            ..DocRequest::default()
        }
    }

    fn render_text(request: &DocRequest, target: &str) -> String {
        String::from_utf8(render(request, target).expect("render succeeds")).expect("utf-8")
    }

    #[test]
    fn renders_markdown_section_as_html() {
        let html = render_text(
            &request(vec![section("markdown", "# Intro\n\nHello *world*.")]),
            "html",
        );
        assert!(html.contains("<h1 id=\"intro\">Intro</h1>"), "{html}");
        assert!(html.contains("<em>world</em>"), "{html}");
    }

    #[test]
    fn joins_sections_of_mixed_formats_in_order() {
        let doc = request(vec![
            section("markdown", "First **part**."),
            section("latex", "Second \\emph{part}."),
            section("typst", "Third _part_."),
        ]);
        let html = render_text(&doc, "html");
        let first = html.find("First").expect("first");
        let second = html.find("Second").expect("second");
        let third = html.find("Third").expect("third");
        assert!(first < second && second < third, "{html}");
        assert!(html.contains("<em>part</em>"), "{html}");
    }

    #[test]
    fn reads_pandoc_json_sections() {
        let json = r#"{"pandoc-api-version":[1,23,1],"meta":{},"blocks":[{"t":"Para","c":[{"t":"Str","c":"FromWikitext"}]}]}"#;
        let html = render_text(&request(vec![section("json", json)]), "html");
        assert!(html.contains("<p>FromWikitext</p>"), "{html}");
    }

    #[test]
    fn section_title_becomes_heading_and_shifts_inner_headings() {
        let mut s = section("markdown", "# Inner\n\nBody");
        s.title = Some("Methods and data".into());
        let html = render_text(&request(vec![s]), "html");
        assert!(html.contains(">Methods and data</h1>"), "{html}");
        assert!(html.contains(">Inner</h2>"), "{html}");
    }

    #[test]
    fn standalone_html_carries_title_and_authors() {
        let doc = DocRequest {
            title: Some("My Paper".into()),
            authors: vec!["Ada Lovelace".into()],
            sections: vec![section("markdown", "Body")],
        };
        let html = render_text(&doc, "html");
        assert!(html.contains("<title>My Paper</title>"), "{html}");
        assert!(html.contains("Ada Lovelace"), "{html}");
    }

    #[test]
    fn renders_standalone_latex() {
        let tex = render_text(&request(vec![section("markdown", "Hello")]), "latex");
        assert!(tex.contains("\\documentclass"), "{tex}");
        assert!(tex.contains("Hello"), "{tex}");
    }

    #[test]
    fn renders_pdf_with_embedded_engine() {
        let pdf = render(&request(vec![section("markdown", "# Hi\n\nText")]), "pdf").expect("pdf");
        assert!(pdf.starts_with(b"%PDF-"));
    }

    #[test]
    fn renders_binary_office_and_epub_targets_as_zip() {
        for target in ["docx", "odt", "epub"] {
            let bytes = render(&request(vec![section("markdown", "Hello")]), target).expect(target);
            assert!(bytes.starts_with(b"PK"), "{target} is not a zip");
        }
    }

    #[test]
    fn every_target_renders() {
        assert_eq!(
            TARGETS.iter().map(|(name, _)| *name).collect::<Vec<_>>(),
            ["pdf", "docx", "html", "latex", "markdown", "typst", "odt", "epub"]
        );
        for (target, _) in TARGETS {
            render(&request(vec![section("markdown", "Hello")]), target).expect(target);
        }
    }

    #[test]
    fn unknown_formats_are_errors() {
        let err = assemble(&request(vec![section("nope", "x")])).unwrap_err();
        assert!(err.contains("nope"), "{err}");
        let err = render(&request(vec![section("markdown", "x")]), "nope").unwrap_err();
        assert!(err.contains("nope"), "{err}");
    }

    #[test]
    fn bad_section_source_names_the_section() {
        let mut s = section("json", "{not json");
        s.title = Some("Broken".into());
        let err = assemble(&request(vec![s])).unwrap_err();
        assert!(err.contains("Broken"), "{err}");
    }
}
