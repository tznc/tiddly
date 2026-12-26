//! tiddly-docs: assembles a document from section sources and renders it
//! with Weavon (a Pandoc-compatible converter).

use std::collections::HashMap;
use std::path::Path;

use serde::{Deserialize, Serialize};
use weavon::formats::{format_spec_with_mode, text_reader_with_mode, writer_with_mode};
use weavon::{CompatMode, Context, ConversionLimits, ReaderOptions, Sources, WriterOptions};
use weavon_ast::walk::walk_inlines_mut;
use weavon_ast::{Attr, Block, Inline, MetaValue, Pandoc, Target};
use weavon_templates::{Template, Val};

/// One section of a document: the source text of one tiddler.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocSection {
    /// When set, the section starts with a level 1 heading with this text
    /// and its own headings move down one level.
    pub title: Option<String>,
    /// A Weavon reader name: `markdown`, `latex`, `typst`, `org`, `json`, or
    /// `html` (wikitext rendered by TiddlyWiki, so transclusions resolve).
    pub format: String,
    pub source: String,
    /// For `org`: a data URI for each link target that names an image tiddler.
    #[serde(default)]
    pub images: HashMap<String, String>,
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

#[derive(Debug, Clone, Serialize)]
pub struct DocTarget {
    pub id: String,
    pub extension: String,
}

pub fn targets() -> Vec<DocTarget> {
    TARGETS
        .iter()
        .map(|(id, ext)| DocTarget {
            id: id.to_string(),
            extension: ext.to_string(),
        })
        .collect()
}

/// The outcome of one export target.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub target: String,
    pub path: Option<String>,
    pub error: Option<String>,
}

impl ExportResult {
    fn new(target: &str, written: Result<String, String>) -> Self {
        let (path, error) = match written {
            Ok(path) => (Some(path), None),
            Err(error) => (None, Some(error)),
        };
        Self {
            target: target.to_string(),
            path,
            error,
        }
    }
}

/// Sent before each target renders: `done` of `total` targets are finished.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportProgress {
    pub target: String,
    pub done: usize,
    pub total: usize,
}

/// Renders each target into `dir` (created if missing) as `<file_stem>.<ext>`. A failed target
/// is reported in its result and does not stop the others.
pub fn export_to_dir(
    request: &DocRequest,
    targets: &[String],
    dir: &Path,
    file_stem: &str,
    mut progress: impl FnMut(ExportProgress),
) -> Vec<ExportResult> {
    let stem = safe_file_stem(file_stem);
    let total = targets.len();
    targets
        .iter()
        .enumerate()
        .map(|(done, target)| {
            progress(ExportProgress {
                target: target.clone(),
                done,
                total,
            });
            let written = TARGETS
                .iter()
                .find(|(name, _)| name == target)
                .ok_or_else(|| format!("unknown export target '{target}'"))
                .and_then(|(_, ext)| write_file(dir, &stem, ext, &render(request, target)?));
            ExportResult::new(target, written)
        })
        .collect()
}

/// The formats that `save_data` writes. Each is also the file extension.
const DATA_TARGETS: &[&str] = &["tid", "json", "csv"];

/// Writes `data` as `<file_stem>.<target>` into `dir`, which is created if missing.
pub fn save_data(target: &str, data: &str, dir: &Path, file_stem: &str) -> ExportResult {
    let written = if DATA_TARGETS.contains(&target) {
        write_file(dir, &safe_file_stem(file_stem), target, data.as_bytes())
    } else {
        Err(format!("unknown export target '{target}'"))
    };
    ExportResult::new(target, written)
}

fn write_file(dir: &Path, stem: &str, ext: &str, bytes: &[u8]) -> Result<String, String> {
    std::fs::create_dir_all(dir).map_err(|error| format!("{}: {error}", dir.display()))?;
    let path = dir.join(format!("{stem}.{ext}"));
    std::fs::write(&path, bytes).map_err(|error| format!("{}: {error}", path.display()))?;
    Ok(path.display().to_string())
}

/// A tiddler title as a file name: no path separators or characters that
/// Windows rejects, and never empty or hidden.
fn safe_file_stem(title: &str) -> String {
    let cleaned: String = title
        .chars()
        .map(|c| {
            if matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect();
    let cleaned = cleaned.trim().trim_start_matches('.').trim();
    if cleaned.is_empty() {
        "document".to_string()
    } else {
        cleaned.to_string()
    }
}

/// Section sources are user content, so every conversion runs with
/// Weavon's restricted limits and no file or network access.
fn context() -> Context {
    let mut context = Context::pure();
    context.set_conversion_limits(ConversionLimits::restricted());
    context
}

/// Reads each section and joins them into one document with the
/// document's title and authors as metadata, for one of [`TARGETS`].
pub fn assemble(request: &DocRequest, target: &str) -> Result<Pandoc, String> {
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
        if !section.images.is_empty() {
            let (images, others): (HashMap<_, _>, HashMap<_, _>) = section
                .images
                .clone()
                .into_iter()
                .partition(|(_, data)| holds_picture(target, data));
            walk_inlines_mut(&mut blocks, |inline| {
                // No file lies beside the export, so a picture it cannot hold is its name in words.
                if let Inline::Image(image) = inline {
                    if others.contains_key(image.2.url.as_str()) {
                        *inline = Inline::Emph(vec![Inline::Str(image.2.url.clone())]);
                    }
                }
                show_image(inline, &images);
            });
        }
        // A PDF shows the words of a picture that it cannot read by itself.
        if matches!(target, "latex" | "typst") {
            walk_inlines_mut(&mut blocks, |inline| name_picture(target, inline));
        }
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

/// Whether the exported file works with this data URI in it.
fn holds_picture(target: &str, data: &str) -> bool {
    match target {
        // LaTeX reads the URI as a file name.
        "latex" => false,
        // Typst, which also makes the PDF, does not take every picture format.
        "typst" | "pdf" => ["png", "jpeg", "jpg", "gif", "webp", "svg+xml"]
            .iter()
            .any(|kind| data.starts_with(&format!("data:image/{kind}"))),
        _ => true,
    }
}

/// Writes the alt text or title of a picture in italics where the file cannot hold its data,
/// which would stop the whole file from compiling.
fn name_picture(target: &str, inline: &mut Inline) {
    let Inline::Image(image) = inline else {
        return;
    };
    let url = image.2.url.as_str();
    if !url.starts_with("data:") || holds_picture(target, url) {
        return;
    }
    let mut words = std::mem::take(&mut image.1);
    if words.is_empty() {
        words = inlines(&image.2.title);
    }
    if words.is_empty() {
        words = inlines("[image]");
    }
    *inline = Inline::Emph(words);
}

/// Makes a link to an image tiddler a picture. The Org reader reads `[[Title]]` as a link that
/// leads nowhere (`spurious-link`), and `[[file:Title]]` as an image with no data.
fn show_image(inline: &mut Inline, images: &HashMap<String, String>) {
    match inline {
        Inline::Image(image) => {
            if let Some(data) = images.get(image.2.url.as_str()) {
                image.2.url = data.as_str().into();
            }
        }
        // A title such as "#1 tip" reads as a link to an anchor. With a description, it stays.
        Inline::Link(link) if matches!(&link.1[..], [Inline::Str(s)] if s.as_str() == link.2.url.as_str()) => {
            if let Some(data) = images.get(link.2.url.as_str()) {
                *inline = Inline::image(Attr::default(), vec![], Target::new(data.as_str(), ""));
            }
        }
        // With no description the text is the target. Words that the user wrote stay.
        Inline::Span(span) if span.0.classes.iter().any(|c| c.as_str() == "spurious-link") => {
            let target = span
                .0
                .attributes
                .iter()
                .find(|(k, _)| k.as_str() == "target");
            let (Some((_, target)), [Inline::Emph(text)]) = (target, &span.1[..]) else {
                return;
            };
            if !matches!(&text[..], [Inline::Str(s)] if s == target) {
                return;
            }
            if let Some(data) = images.get(target.as_str()) {
                *inline = Inline::image(Attr::default(), vec![], Target::new(data.as_str(), ""));
            }
        }
        _ => {}
    }
}

/// Renders the document as a standalone file for one of [`TARGETS`].
pub fn render(request: &DocRequest, target: &str) -> Result<Vec<u8>, String> {
    if !TARGETS.iter().any(|(name, _)| *name == target) {
        return Err(format!("unknown export target '{target}'"));
    }
    let doc = assemble(request, target)?;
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
            images: Default::default(),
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
    fn saves_note_data_under_a_safe_name() {
        let dir = tempfile::tempdir().expect("temp dir");
        let folder = dir.path().join("exports");
        let saved = save_data("tid", "title: a/b", &folder, "a/b");
        assert_eq!(saved.error, None);
        let text = std::fs::read_to_string(folder.join("a_b.tid")).expect("file");
        assert_eq!(text, "title: a/b");
        let refused = save_data("exe", "x", &folder, "a");
        assert_eq!(
            refused.error.as_deref(),
            Some("unknown export target 'exe'")
        );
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
    fn exports_the_image_tiddlers_of_an_org_section_as_pictures() {
        let data = "data:image/png;base64,QUJD";
        let mut note = section(
            "org",
            "[[A clip.png]]\n\n[[file:b.png]] [[file:/c.png]] and [[Other]]",
        );
        note.images = [
            ("A clip.png", data),
            ("b.png", data),
            ("file:///c.png", data),
        ]
        .map(|(name, url)| (name.to_string(), url.to_string()))
        .into();
        let markdown = render_text(&request(vec![note]), "markdown");
        assert_eq!(
            markdown.matches(&format!("![]({data})")).count(),
            3,
            "{markdown}"
        );
        assert!(markdown.contains("[*Other*]"), "{markdown}");
    }

    #[test]
    fn exports_an_org_image_link_that_reads_as_an_address() {
        let data = "data:image/png;base64,QUJD";
        let mut note = section("org", "[[#1 tip clip.png]] and [[#1 tip clip.png][words]]");
        note.images = [("#1 tip clip.png".to_string(), data.to_string())].into();
        let markdown = render_text(&request(vec![note]), "markdown");
        assert!(markdown.contains(&format!("![]({data})")), "{markdown}");
        assert!(markdown.contains("[words]"), "{markdown}");
    }

    #[test]
    fn keeps_the_words_of_a_link_to_an_org_image_tiddler() {
        let data = "data:image/png;base64,QUJD";
        let mut note = section(
            "org",
            "[[A.png]] and [[A.png][words]], [[A clip.png]] and [[A clip.png][more words]]",
        );
        note.images = [("A.png", data), ("A clip.png", data)]
            .map(|(name, url)| (name.to_string(), url.to_string()))
            .into();
        let markdown = render_text(&request(vec![note]), "markdown");
        assert_eq!(
            markdown.matches(&format!("![]({data})")).count(),
            2,
            "{markdown}"
        );
        let words = markdown.split_whitespace().collect::<Vec<_>>().join(" ");
        assert!(words.contains("[*words*]"), "{markdown}");
        assert!(words.contains("[*more words*]"), "{markdown}");
    }

    #[test]
    fn keeps_the_title_of_an_org_picture_where_a_file_cannot_hold_it() {
        let export = |kind: &str, target: &str| {
            let mut note = section("org", "[[A clip]]");
            let data = format!("data:image/{kind};base64,QUJD");
            note.images = [("A clip".to_string(), data)].into();
            render_text(&request(vec![note]), target)
        };
        let latex = export("png", "latex");
        assert!(!latex.contains("\\includegraphics{data:"), "{latex}");
        assert!(latex.contains("\\emph{A clip}"), "{latex}");
        let typst = export("bmp", "typst");
        assert!(typst.contains("#emph[A clip]"), "{typst}");
        let typst = export("png", "typst");
        assert!(typst.contains("image(bytes("), "{typst}");
        let mut note = section("org", "[[file:b.png]]");
        note.images = [("b.png", "data:image/png;base64,QUJD")]
            .map(|(name, url)| (name.to_string(), url.to_string()))
            .into();
        let latex = render_text(&request(vec![note]), "latex");
        assert!(!latex.contains("\\includegraphics"), "{latex}");
        assert!(latex.contains("\\emph{b.png}"), "{latex}");
        assert!(!holds_picture("pdf", "data:image/bmp;base64,QUJD"));
        assert!(holds_picture("pdf", "data:image/png;base64,QUJD"));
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
    fn reads_html_rendered_by_tiddlywiki() {
        let html = r##"<p>Text with <strong>bold</strong> and <a class="tc-tiddlylink" href="#Other">Other</a></p>"##;
        let md = render_text(&request(vec![section("html", html)]), "markdown");
        assert!(md.contains("**bold**"), "{md}");
        assert!(md.contains("[Other]"), "{md}");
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
    fn keeps_the_words_of_a_picture_that_latex_cannot_hold() {
        let data = "data:image/png;base64,QUJD";
        let html = format!(
            r#"<p><img src="{data}"> <img alt="A cat" src="{data}"> <img title="My dog" src="{data}"></p>"#
        );
        for (format, source) in [
            ("html", html),
            (
                "markdown",
                format!("![]({data}) ![A cat]({data}) ![]({data} \"My dog\")"),
            ),
        ] {
            let tex = render_text(&request(vec![section(format, &source)]), "latex");
            assert!(!tex.contains("data:"), "{tex}");
            assert!(tex.contains("\\emph{{[}image{]}}"), "{tex}");
            assert!(tex.contains("\\emph{A cat}"), "{tex}");
            assert!(tex.contains("\\emph{My dog}"), "{tex}");
        }
    }

    #[test]
    fn keeps_the_words_of_a_picture_that_typst_cannot_read() {
        let export = |kind: &str| {
            let source = format!("![A cat](data:image/{kind};base64,QUJD)");
            render_text(&request(vec![section("markdown", &source)]), "typst")
        };
        for kind in ["bmp", "tiff", "avif"] {
            let typst = export(kind);
            assert!(typst.contains("#emph[A cat]"), "{typst}");
            assert!(!typst.contains("image(bytes("), "{typst}");
        }
        assert!(export("png").contains("image(bytes("));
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
        let err = assemble(&request(vec![section("nope", "x")]), "html").unwrap_err();
        assert!(err.contains("nope"), "{err}");
        let err = render(&request(vec![section("markdown", "x")]), "nope").unwrap_err();
        assert!(err.contains("nope"), "{err}");
    }

    #[test]
    fn bad_section_source_names_the_section() {
        let mut s = section("json", "{not json");
        s.title = Some("Broken".into());
        let err = assemble(&request(vec![s]), "html").unwrap_err();
        assert!(err.contains("Broken"), "{err}");
    }

    fn export_all(
        stem: &str,
        targets: &[&str],
    ) -> (tempfile::TempDir, Vec<ExportResult>, Vec<ExportProgress>) {
        let dir = tempfile::tempdir().expect("tempdir");
        let mut events = Vec::new();
        let targets: Vec<String> = targets.iter().map(|t| t.to_string()).collect();
        let results = export_to_dir(
            &request(vec![section("markdown", "# Hi")]),
            &targets,
            dir.path(),
            stem,
            |event| events.push(event),
        );
        (dir, results, events)
    }

    #[test]
    fn export_writes_one_file_per_target() {
        let (dir, results, _) = export_all("My Paper", &["html", "pdf"]);
        assert!(results.iter().all(|r| r.error.is_none()), "{results:?}");
        assert!(dir.path().join("My Paper.html").is_file());
        assert!(dir.path().join("My Paper.pdf").is_file());
        assert_eq!(
            results[1].path.as_deref(),
            Some(dir.path().join("My Paper.pdf").to_str().unwrap())
        );
    }

    #[test]
    fn export_reports_failed_targets_and_keeps_going() {
        let (dir, results, _) = export_all("doc", &["nope", "markdown"]);
        assert!(results[0].error.as_deref().unwrap().contains("nope"));
        assert!(results[0].path.is_none());
        assert!(results[1].error.is_none());
        assert!(dir.path().join("doc.md").is_file());
    }

    #[test]
    fn export_file_stem_cannot_escape_the_folder() {
        let (dir, results, _) = export_all("../../etc/pa:ss/wd", &["markdown"]);
        let path = results[0].path.clone().expect("written");
        assert!(
            std::path::Path::new(&path).starts_with(dir.path()),
            "{path}"
        );
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
        assert_eq!(
            export_all("  ", &["markdown"]).1[0]
                .path
                .as_deref()
                .map(|p| p.ends_with("document.md")),
            Some(true)
        );
    }

    #[test]
    fn export_creates_the_folder() {
        let dir = tempfile::tempdir().expect("tempdir");
        let nested = dir.path().join("exports").join("deeper");
        let results = export_to_dir(
            &request(vec![section("markdown", "x")]),
            &["markdown".into()],
            &nested,
            "doc",
            |_| {},
        );
        assert!(results[0].error.is_none(), "{results:?}");
        assert!(nested.join("doc.md").is_file());
    }

    #[test]
    fn export_reports_progress_per_target() {
        let (_, _, events) = export_all("doc", &["html", "markdown"]);
        assert_eq!(
            events
                .iter()
                .map(|e| (e.target.as_str(), e.done, e.total))
                .collect::<Vec<_>>(),
            [("html", 0, 2), ("markdown", 1, 2)]
        );
    }
}
