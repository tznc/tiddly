//! tiddly-docs: assembles a document from section sources and renders it
//! with Weavon (a Pandoc-compatible converter).

use std::collections::HashMap;
use std::path::Path;

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use weavon::formats::{format_spec_with_mode, text_reader_with_mode, writer_with_mode};
use weavon::{CompatMode, Context, ConversionLimits, ReaderOptions, Sources, WriterOptions};
use weavon_ast::walk::{query_inlines, walk_blocks_mut, walk_inlines_mut};
use weavon_ast::{Attr, Block, ColWidth, Inline, MetaValue, Pandoc, Row, Table, Target, Text};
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
                .and_then(|(_, ext)| {
                    let bytes = render_beside(request, target, Some(dir))?;
                    write_file(dir, &stem, ext, &bytes)
                });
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
pub fn assemble(
    request: &DocRequest,
    target: &str,
    folder: Option<&Path>,
) -> Result<Pandoc, String> {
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
        let held = (target == "markdown" && spec.name == "markdown")
            .then(|| crate::pipe_tables::hold_cell_code(&section.source));
        let source = held.as_ref().map_or(&section.source, |(source, _)| source);
        let part = reader
            .read(&Sources::from_text(source.as_str()), &options, &mut context)
            .map_err(|error| format!("{name}: {error}"))?;
        let mut blocks = part.blocks;
        read_line_breaks(&mut blocks);
        if target == "markdown" {
            let code = held.as_ref().map(|(_, code)| code.as_slice());
            crate::pipe_tables::one_line_cells(&mut blocks, code);
        }
        if !section.images.is_empty() {
            let (images, others): (HashMap<_, _>, HashMap<_, _>) = section
                .images
                .clone()
                .into_iter()
                .partition(|(_, data)| holds_picture(target, data, folder));
            walk_inlines_mut(&mut blocks, |inline| {
                // A picture that the export cannot hold is its name in words.
                if let Inline::Image(image) = inline {
                    if others.contains_key(image.2.url.as_str()) {
                        *inline = Inline::Emph(vec![Inline::Str(image.2.url.clone())]);
                    }
                }
                show_image(inline, &images);
            });
        }
        // A .md file keeps the sizes of the note, and the LaTeX files have their own.
        if matches!(spec.name.as_str(), "markdown" | "org")
            && !matches!(target, "markdown" | "latex")
        {
            fit_pictures(&mut blocks);
        }
        // The pictures of a LaTeX note stay: its author looks after those files.
        if target == "latex" && spec.name != "latex" {
            latex_pictures(&mut blocks, folder)?;
        }
        // Typst stops at a picture format that it cannot read.
        if target == "typst" {
            walk_inlines_mut(&mut blocks, |inline| {
                let Inline::Image(image) = inline else {
                    return;
                };
                let url = image.2.url.as_str();
                if url.starts_with("data:") && !holds_picture(target, url, folder) {
                    *inline = picture_words(&image.1, &image.2);
                }
            });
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
fn holds_picture(target: &str, data: &str, folder: Option<&Path>) -> bool {
    match target {
        // LaTeX reads the URI as a file name, so `latex_pictures` writes a file for it.
        "latex" => folder.is_some() && read_picture(data).is_some(),
        // Typst, which also makes the PDF, does not take every picture format.
        "typst" | "pdf" => ["png", "jpeg", "jpg", "gif", "webp", "svg+xml"]
            .iter()
            .any(|kind| data.starts_with(&format!("data:image/{kind}"))),
        _ => true,
    }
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

/// `<br>` is how a Markdown table cell holds a line break. As raw HTML, most targets drop it.
fn read_line_breaks(blocks: &mut Vec<Block>) {
    walk_inlines_mut(blocks, |inline| {
        let Inline::RawInline(raw) = inline else {
            return;
        };
        let tag = raw.1.to_ascii_lowercase().replace([' ', '/'], "");
        if tag == "<br>" {
            *inline = Inline::LineBreak;
        }
    });
}

/// Renders the document as a standalone file for one of [`TARGETS`].
pub fn render(request: &DocRequest, target: &str) -> Result<Vec<u8>, String> {
    render_beside(request, target, None)
}

/// [`render`] for a file in `folder`. A LaTeX file reads its pictures from there; without a
/// folder it has their words.
fn render_beside(
    request: &DocRequest,
    target: &str,
    folder: Option<&Path>,
) -> Result<Vec<u8>, String> {
    if !TARGETS.iter().any(|(name, _)| *name == target) {
        return Err(format!("unknown export target '{target}'"));
    }
    let doc = assemble(request, target, folder)?;
    let mut context = context();
    let mut options = WriterOptions::default();
    if target == "pdf" {
        return weavon_pdf::write_embedded_pdf_from_writer_options(&doc, &options, &mut context)
            .map_err(|error| format!("pdf: {error}"));
    }
    // Pipe tables are the ones that GitHub, Obsidian and the editor read.
    let format = match target {
        "markdown" => "markdown-simple_tables-multiline_tables-grid_tables",
        other => other,
    };
    let spec = format_spec_with_mode(format, MODE);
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

/// The most of a page that a picture takes, in CSS pixels, as in drawings.ts.
const PAGE: (f64, f64) = (560.0, 800.0);

/// Gives each picture of a Markdown or Org note a width that fits the page or its table cell, as
/// drawings.ts does for wikitext. A width that the note asks for stays if it fits.
fn fit_pictures(blocks: &mut Vec<Block>) {
    walk_blocks_mut(blocks, |block| {
        if let Block::Table(table) = block {
            mark_cells(table);
        }
    });
    walk_inlines_mut(blocks, |inline| {
        let Inline::Image(image) = inline else {
            return;
        };
        let attributes = &mut image.0.attributes;
        let cell = attributes.iter().position(|(key, _)| key == CELL);
        let cell = cell.and_then(|at| attributes.remove(at).1.parse::<f64>().ok());
        let Some((w, h)) = picture_size(&image.2.url) else {
            return;
        };
        // Word clips a wider picture: in one of two columns it has 240 pixels.
        let limit = cell.map_or(PAGE.0, |room| (room + GAP) / COLUMN * PAGE.0 - 40.0);
        let limit = limit.min(PAGE.1 * w / h);
        let value = |name: &str| attributes.iter().find(|(key, _)| key == name);
        let asked = match value("width") {
            // `shown_width` takes a percentage of the LaTeX column.
            Some((_, width)) if width.ends_with('%') => {
                Some(shown_width(attributes, w) * PAGE.0 / COLUMN)
            }
            Some(_) => Some(shown_width(attributes, w)),
            None => value("height")
                .and_then(|(_, height)| height.trim_end_matches("px").parse::<f64>().ok())
                .map(|height| height * w / h),
        };
        if asked.is_some_and(|width| width <= limit) {
            return;
        }
        attributes.retain(|(key, _)| key != "width" && key != "height");
        let width = asked.unwrap_or(w).min(limit).floor().to_string();
        attributes.push(("width".into(), width.into()));
    });
}

/// The width and height in pixels of a PNG, JPEG, GIF or SVG data URI. The wiki redraws other
/// kinds as PNG.
fn picture_size(url: &str) -> Option<(f64, f64)> {
    let size = if let Some(svg) = url.strip_prefix("data:image/svg+xml,") {
        svg_size(svg)
    } else if let Some(data) = url.strip_prefix("data:image/gif;base64,") {
        let bytes = STANDARD.decode(data).ok()?;
        let number = |at| Some(u16::from_le_bytes([*bytes.get(at)?, *bytes.get(at + 1)?]));
        Some((f64::from(number(6)?), f64::from(number(8)?)))
    } else {
        read_picture(url).map(|(_, _, width, height)| (width, height))
    };
    size.filter(|&(w, h)| w > 0.0 && h > 0.0)
}

/// The size of a percent-encoded SVG: its width and height, or else those of its view box.
fn svg_size(encoded: &str) -> Option<(f64, f64)> {
    let mut parts = encoded.split('%');
    let mut svg = parts.next()?.to_string();
    for part in parts {
        let code = part
            .get(..2)
            .and_then(|hex| u8::from_str_radix(hex, 16).ok());
        svg.push(char::from(code?));
        svg.push_str(&part[2..]);
    }
    let tag = &svg[svg.find("<svg")?..];
    let tag = &tag[..tag.find('>')?];
    let value = |name: &str| {
        let pattern = format!("\\s{name}\\s*=\\s*[\"']([^\"']*)");
        let found = regex_lite::Regex::new(&pattern).ok()?.captures(tag)?;
        Some(found.get(1)?.as_str().to_string())
    };
    let pixels = |name| value(name)?.trim_end_matches("px").parse::<f64>().ok();
    pixels("width").zip(pixels("height")).or_else(|| {
        let view = value("viewBox")?;
        let mut sides = view.split([' ', ',']).filter(|side| !side.is_empty());
        Some((sides.nth(2)?.parse().ok()?, sides.next()?.parse().ok()?))
    })
}

/// The text column of the `.tex` that Weavon writes (`article` at 10pt: 345pt), in CSS pixels.
const COLUMN: f64 = 458.0;
/// The space between two table columns, in CSS pixels.
const GAP: f64 = 16.0;
/// Marks a picture in a table cell with the width of the cell.
const CELL: &str = "tiddly-cell";

/// LaTeX cannot hold a picture inside its file, and stops at one that it cannot read. A PNG or
/// JPEG becomes a file in `folder`, no wider than the text column or its table cell. Any other
/// picture becomes its words. Nothing is fetched.
fn latex_pictures(blocks: &mut Vec<Block>, folder: Option<&Path>) -> Result<(), String> {
    walk_blocks_mut(blocks, |block| {
        if let Block::Table(table) = block {
            mark_cells(table);
        }
    });
    walk_blocks_mut(blocks, |block| {
        if let Block::Para(inlines) | Block::Plain(inlines) = block {
            break_before_wide(inlines);
        }
    });
    let mut failed = None;
    walk_inlines_mut(blocks, |inline| {
        let Inline::Image(image) = inline else {
            return;
        };
        let picture = folder.zip(read_picture(&image.2.url));
        let Some((folder, (ext, bytes, natural, _))) = picture else {
            *inline = picture_words(&image.1, &image.2);
            return;
        };
        let hash = format!("{:x}", Sha256::digest(&bytes));
        let name = format!("picture-{}", &hash[..16]);
        if let Err(error) = write_file(folder, &name, ext, &bytes) {
            failed.get_or_insert(error);
        }
        let attributes = &mut image.0.attributes;
        let cell = attributes.iter().find(|(key, _)| key == CELL);
        let cell = cell.and_then(|(_, room)| room.parse::<f64>().ok());
        let width = shown_width(attributes, natural).min(cell.unwrap_or(COLUMN));
        // With a width alone, LaTeX keeps the proportions.
        attributes.retain(|(key, _)| key != "width" && key != "height" && key != CELL);
        // A cell takes pixels, which do not depend on how LaTeX lays out its columns. A share of
        // the line elsewhere also narrows the picture in a list or a quote.
        let width = match cell {
            Some(_) => format!("{}px", width.floor()),
            None => format!("{}%", (width / COLUMN * 1000.0).floor() / 10.0),
        };
        attributes.push(("width".into(), width.into()));
        image.2.url = format!("{name}.{ext}").into();
    });
    // A lone picture is a figure with its alt text as the caption. As words, it needs them once.
    walk_blocks_mut(blocks, |block| {
        let Block::Figure(figure) = block else {
            return;
        };
        let (Some([Block::Plain(line)]), Some([Block::Plain(caption)])) =
            (Some(figure.2.as_slice()), Some(figure.1.long.as_slice()))
        else {
            return;
        };
        let words = match line.as_slice() {
            [Inline::Emph(words)] => words,
            [Inline::Link(link)] => &link.1,
            _ => return,
        };
        if words == caption {
            *block = Block::Para(line.clone());
        }
    });
    failed.map_or(Ok(()), Err)
}

/// The extension, bytes and size in pixels of a PNG or JPEG data URI.
fn read_picture(url: &str) -> Option<(&'static str, Vec<u8>, f64, f64)> {
    let (kind, data) = url.strip_prefix("data:image/")?.split_once(";base64,")?;
    let bytes = STANDARD.decode(data).ok()?;
    let number = |at: usize, length: usize| -> Option<usize> {
        let digits = bytes.get(at..at + length)?;
        Some(digits.iter().fold(0, |sum, &b| sum << 8 | usize::from(b)))
    };
    let (ext, width, height) = match kind {
        "png" => ("png", number(16, 4)?, number(20, 4)?),
        "jpeg" | "jpg" => {
            // Each segment has a marker and a length. A "start of frame" one holds the size.
            let mut at = 2;
            while !matches!(bytes.get(at + 1)?, 0xc0..=0xc3) {
                at += 2 + number(at + 2, 2)?;
            }
            ("jpg", number(at + 7, 2)?, number(at + 5, 2)?)
        }
        _ => return None,
    };
    Some((ext, bytes, width as f64, height as f64))
}

/// The width that the note asks for, in CSS pixels, or else the picture's own.
fn shown_width(attributes: &[(Text, Text)], natural: f64) -> f64 {
    let asked = attributes.iter().find(|(key, _)| key == "width");
    let pixels = asked.and_then(|(_, value)| {
        let (number, unit) = match value.strip_suffix('%') {
            Some(share) => (share, COLUMN / 100.0),
            None => match value.strip_suffix("in") {
                Some(inches) => (inches, 96.0),
                None => (value.trim_end_matches("px"), 1.0),
            },
        };
        Some(number.parse::<f64>().ok()? * unit)
    });
    pixels.unwrap_or(natural)
}

/// Notes on each picture of a table the width of its cell.
fn mark_cells(table: &mut Table) {
    let columns = table.col_specs.len().max(1);
    let shares: Vec<f64> = table
        .col_specs
        .iter()
        .map(|column| match column.width {
            ColWidth::ColWidth(share) => share,
            ColWidth::ColWidthDefault => 1.0 / columns as f64,
        })
        .collect();
    let mark = |row: &mut Row| {
        let mut at = 0;
        for cell in &mut row.cells {
            let span = cell.col_span.max(1) as usize;
            let share: f64 = shares.iter().skip(at).take(span).sum();
            at += span;
            let room = (share * COLUMN - GAP).to_string();
            walk_inlines_mut(&mut cell.content, |inline| {
                if let Inline::Image(image) = inline {
                    // A table in a cell is marked first, and its cells are the narrower ones.
                    if !image.0.attributes.iter().any(|(key, _)| key == CELL) {
                        image.0.attributes.push((CELL.into(), room.as_str().into()));
                    }
                }
            });
        }
    };
    let bodies = table
        .bodies
        .iter_mut()
        .flat_map(|body| body.head.iter_mut().chain(&mut body.body));
    table
        .head
        .rows
        .iter_mut()
        .chain(bodies)
        .chain(&mut table.foot.rows)
        .for_each(mark);
}

/// LaTeX writes past the margin rather than leave a short line empty, so a picture wider than
/// half the column starts a new line where something comes before it. Not in a table cell.
fn break_before_wide(inlines: &mut Vec<Inline>) {
    let wide = |inline: &Inline| {
        let mut found = false;
        query_inlines(&vec![inline.clone()], |inner| {
            if let Inline::Image(image) = inner {
                let in_cell = image.0.attributes.iter().any(|(key, _)| key == CELL);
                found |= !in_cell
                    && read_picture(&image.2.url).is_some_and(|(_, _, natural, _)| {
                        shown_width(&image.0.attributes, natural) > COLUMN / 2.0
                    });
            }
        });
        found
    };
    let mut before = false;
    let mut at = 0;
    while at < inlines.len() {
        if before && wide(&inlines[at]) {
            inlines.insert(at, Inline::LineBreak);
            at += 1;
        }
        before = match inlines[at] {
            Inline::LineBreak => false,
            Inline::Space | Inline::SoftBreak => before,
            _ => true,
        };
        at += 1;
    }
}

/// The words of a picture that the file cannot show, as a link to a web address.
fn picture_words(alt: &[Inline], target: &Target) -> Inline {
    let url = target.url.as_str();
    let mut words = alt.to_vec();
    if words.is_empty() {
        words = inlines(&target.title);
    }
    if words.is_empty() && !url.starts_with("data:") {
        words = inlines(url);
    }
    if words.is_empty() {
        words = inlines("[image]");
    }
    let lower = url.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") {
        Inline::link(Attr::default(), words, Target::new(url, ""))
    } else {
        Inline::Emph(words)
    }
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

    /// A data URI with the header of a PNG or JPEG of this width.
    fn picture(kind: &str, width: u16) -> String {
        let [high, low] = width.to_be_bytes();
        let bytes = if kind == "png" {
            [
                &b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0"[..],
                &[high, low, 0, 0, 0, 9],
            ]
            .concat()
        } else {
            [&b"\xff\xd8\xff\xc0\0\x0b\x08\0\x09"[..], &[high, low]].concat()
        };
        format!("data:image/{kind};base64,{}", STANDARD.encode(bytes))
    }

    /// The `.tex` of a LaTeX export, with the folder that holds it.
    fn latex(format: &str, source: &str) -> (String, tempfile::TempDir) {
        let dir = tempfile::tempdir().expect("temp dir");
        let request = request(vec![section(format, source)]);
        let results = export_to_dir(&request, &["latex".into()], dir.path(), "Doc", |_| {});
        assert_eq!(results[0].error, None);
        let tex = std::fs::read_to_string(dir.path().join("Doc.tex")).expect("tex");
        // The writer indents the lines of a list item.
        (tex.replace("\n  ", "\n"), dir)
    }

    fn files(dir: &tempfile::TempDir) -> Vec<std::path::PathBuf> {
        let entries = std::fs::read_dir(dir.path()).expect("folder");
        let paths = entries.map(|entry| entry.expect("entry").path());
        paths.filter(|path| !path.ends_with("Doc.tex")).collect()
    }

    #[test]
    fn writes_the_pictures_of_a_latex_export_beside_it() {
        let source = format!(
            "![a]({0}) ![b]({1}) ![c]({0})",
            picture("png", 20),
            picture("jpeg", 30)
        );
        // The pictures of a LaTeX note stay: its author looks after those files.
        let own = "\\includegraphics{a.png}\n\n\\includegraphics[width=5cm,height=2cm]{b.png}";
        let both = request(vec![section("latex", own), section("markdown", &source)]);
        let dir = tempfile::tempdir().expect("temp dir");
        let targets = ["latex".into(), "html".into()];
        let export = || export_to_dir(&both, &targets, dir.path(), "Doc", |_| {});
        assert_eq!(export()[0].error, None);
        let tex = std::fs::read_to_string(dir.path().join("Doc.tex")).expect("tex");
        assert!(
            tex.contains("[keepaspectratio,alt={image}]{a.png}}"),
            "{tex}"
        );
        assert!(
            tex.contains("[width=5cm,height=2cm,alt={image}]{b.png}"),
            "{tex}"
        );
        std::fs::remove_file(dir.path().join("Doc.tex")).expect("remove");
        std::fs::remove_file(dir.path().join("Doc.html")).expect("remove");
        let written = files(&dir);
        assert_eq!(written.len(), 2, "{written:?}");
        for path in &written {
            let name = path.file_name().expect("name").to_string_lossy();
            assert!(name.starts_with("picture-"), "{name}");
            assert!(tex.contains(&format!("{{{name}}}")), "{tex}");
        }
        // Without a folder, nothing is written.
        let text = render_text(&request(vec![section("markdown", &source)]), "latex");
        assert!(text.contains("\\emph{a}"), "{text}");
        assert!(!text.contains("includegraphics"), "{text}");
        // A picture that cannot be written fails LaTeX alone.
        std::fs::remove_file(&written[0]).expect("remove");
        std::fs::create_dir(&written[0]).expect("folder in the way");
        let results = export();
        assert!(results[0].error.is_some() && results[0].path.is_none());
        assert_eq!(results[1].error, None);
    }

    #[test]
    fn writes_words_and_no_file_for_what_is_no_picture_in_a_latex_export() {
        let web = "![A cat](https://e.com/a_(b).png)";
        let reference = "![A cat][r]\n\n[r]: https://e.com/r.png";
        for (format, source, words) in [
            ("markdown", web, "\\href{https://e.com/a_(b).png}{A cat}"),
            ("markdown", "![A cat](<my pic.png>)", "\\emph{A cat}"),
            ("markdown", reference, "\\href{https://e.com/r.png}{A cat}"),
            ("html", "<img src=\"Missing.png\">", "\\emph{Missing.png}"),
            ("html", "<img title=Dog src=file:///a>", "\\emph{Dog}"),
            ("html", "<img src=\"\">", "\\emph{{[}image{]}}"),
            ("html", "<img src=data:image/png;base64,!>", "{[}image{]}"),
            // Raw HTML in Markdown is no picture to the writer, which leaves it out. Code stays code.
            ("markdown", "<img src=\"Missing.png\">", ""),
            ("markdown", "```\n|![](x.png)|\n```", "![](x.png)"),
            ("markdown", "Text\n\n    ![](x.png)", "![](x.png)"),
            ("markdown", "<!--\n![](x.png)\n-->", ""),
        ] {
            let (tex, dir) = latex(format, source);
            assert!(tex.contains(words), "{source}: {tex}");
            assert!(!tex.contains("\\includegraphics["), "{source}: {tex}");
            // A lone picture is no figure, which would say its words again.
            assert!(!tex.contains("\\begin{figure}"), "{source}: {tex}");
            assert!(files(&dir).is_empty());
        }
    }

    #[test]
    fn fits_each_latex_picture_to_the_column_or_its_table_cell() {
        let (wide, small) = (picture("png", 1000), picture("jpeg", 229));
        let img = |data: &str, rest: &str| format!("<img src=\"{data}\" {rest}>");
        let table = |cells: &str| format!("<table><tbody><tr>{cells}</tr></tbody></table>");
        let cell = format!("<td>{}</td>", img(&wide, "width=\"560\""));
        for (html, width) in [
            (img(&wide, ""), "1\\linewidth"),
            (img(&small, ""), "0.5\\linewidth"),
            (img(&wide, "width=\"229\" height=\"900\""), "0.5\\linewidth"),
            (img(&wide, "width=\"30%\""), "0.3\\linewidth"),
            (table(&cell), "4.60417in"),
            (table(&format!("<td>a</td>{cell}")), "2.21875in"),
            (
                table(&format!("<td colspan=\"3\">a</td>{cell}")),
                "1.02083in",
            ),
        ] {
            let (tex, _dir) = latex("html", &html);
            let options = format!("[width={width},height=\\textheight,keepaspectratio]");
            assert!(tex.contains(&options), "{html}: {tex}");
        }
        let markdown = format!("| a | b |\n|---|---|\n| ![]({wide}) | c |");
        assert!(latex("markdown", &markdown).0.contains("[width=2.21875in,"));
    }

    /// The `width` of each picture in the HTML export of these notes.
    fn widths(format: &str, source: String) -> Vec<String> {
        let html = render_text(&request(vec![section(format, &source)]), "html");
        let images = html.split("<img").skip(1);
        images
            .map(|image| {
                let tag = image.split('>').next().unwrap_or_default();
                let width = tag
                    .split("width=\"")
                    .nth(1)
                    .or_else(|| tag.split("width:").nth(1));
                let width = width.and_then(|rest| rest.split(['"', ';']).next());
                width.unwrap_or("none").trim().to_string()
            })
            .collect()
    }

    #[test]
    fn fits_each_markdown_and_org_picture_to_the_page_or_its_table_cell() {
        let (wide, small) = (picture("png", 1000), picture("jpeg", 229));
        let gif = format!(
            "data:image/gif;base64,{}",
            STANDARD.encode(b"GIF89a\xb0\x04\x09\0")
        );
        let svg = "data:image/svg+xml,%3Csvg%20viewBox%3D%220%200%20900%2030%22%2F%3E";
        for (markdown, width) in [
            (format!("![]({wide})"), "560"),
            (format!("![]({small})"), "229"),
            (format!("![]({gif})"), "560"),
            (format!("![]({svg})"), "560"),
            (format!("- item ![]({wide})"), "560"),
            (format!("![a][ref]\n\n[ref]: {wide}"), "560"),
            (format!("![]({wide}){{width=200}}"), "200"),
            (format!("![]({wide}){{width=50%}}"), "50.0%"),
            (format!("![]({wide}){{width=900px}}"), "560"),
            (format!("| a | b |\n|---|---|\n| ![]({wide}) | c |"), "240"),
            (format!("| a | b |\n|---|---|\n| ![]({small}) | c |"), "229"),
        ] {
            assert_eq!(widths("markdown", markdown.clone()), [width], "{markdown}");
        }
        let mut clips = section("org", "[[Wide.png]]");
        clips.images = [("Wide.png".into(), wide)].into();
        let html = render_text(&request(vec![clips]), "html");
        assert!(html.contains("width=\"560\""), "{html}");
    }

    #[test]
    fn leaves_the_pictures_of_a_markdown_export_as_the_note_has_them() {
        let note = request(vec![section(
            "markdown",
            &format!("![]({})", picture("png", 1000)),
        )]);
        assert!(!render_text(&note, "markdown").contains("width"));
    }

    #[test]
    fn starts_a_new_line_for_a_wide_latex_picture_after_text() {
        let wide = format!("<img src=\"{}\">", picture("png", 1000));
        let narrow = format!("<img src=\"{}\">", picture("png", 100));
        for (html, breaks) in [
            (format!("<p>one {wide}</p>"), 1),
            (format!("<ul><li>one <em>{wide}</em></li></ul>"), 1),
            (format!("<p>{wide} {wide}</p>"), 1),
            (format!("<p>{wide} and then words</p>"), 0),
            (format!("<p>one {narrow}</p>"), 0),
            (
                format!("<table><tbody><tr><td>one {wide}</td></tr></tbody></table>"),
                0,
            ),
        ] {
            let (tex, _dir) = latex("html", &html);
            let found = tex.matches("\\\\\n\\includegraphics").count()
                + tex.matches("\\\\\n\\emph{").count();
            assert_eq!(found, breaks, "{html}: {tex}");
        }
    }

    #[test]
    fn keeps_a_latex_caption_that_says_something_else() {
        let own = "<figure><img src=a.png><figcaption>Rex</figcaption></figure>";
        assert!(latex("html", own).0.contains("\\caption{Rex}"));
        let written = format!("![A cat]({})", picture("png", 20));
        assert!(latex("markdown", &written).0.contains("\\caption{A cat}"));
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
    fn keeps_a_line_break_in_a_markdown_table_cell() {
        let note = request(vec![section("markdown", "| h |\n| --- |\n| a<br>b |")]);
        let latex = render_text(&note, "latex");
        assert!(latex.contains(r"\strut b}"), "{latex}");
        let md = render_text(&note, "markdown");
        assert!(!md.contains("{=html}"), "{md}");
    }

    /// The rows of the pipe tables, without the padding that lines the columns up.
    fn rows(markdown: &str) -> Vec<String> {
        markdown
            .lines()
            .filter(|line| line.starts_with('|') && !line.starts_with("|-"))
            .map(|line| {
                let mut row = line.to_string();
                while row.contains("  |") {
                    row = row.replace("  |", " |");
                }
                row
            })
            .collect()
    }

    fn markdown(format: &str, source: &str) -> String {
        render_text(&request(vec![section(format, source)]), "markdown")
    }

    #[test]
    fn writes_a_table_with_lines_and_blocks_as_a_markdown_pipe_table() {
        let note = markdown("markdown", "| h | i |\n| --- | --- |\n| a<br>b | c |");
        assert_eq!(rows(&note), ["| h | i |", "| a<br>b | c |"], "{note}");

        // What TiddlyWiki draws, from a note of either kind.
        let html = concat!(
            "<table><tbody><tr><th>h</th><th>i</th></tr>",
            "<tr><td><ul><li><strong>x</strong><br>y<ul><li>z</li></ul></li></ul></td>",
            "<td><ol start=\"3\"><li>[ ] t</li></ol></td></tr>",
            "<tr><td><h3>T</h3><blockquote><p>q</p><p>r</p></blockquote><hr></td>",
            "<td><pre><code class=\"language-a|b\">aB|c\n  *d*</code></pre></td></tr>",
            "<tr><td><u>u</u> x<sup>2</sup> <a class=\"tc-tiddlylink\" href=\"#N\">N</a></td>",
            "<td>e<table><tr><td>1</td><td>2</td></tr></table></td></tr>",
            "</tbody></table>",
        );
        let note = markdown("html", html);
        assert_eq!(
            rows(&note),
            [
                "| h | i |",
                "| <ul><li>**x**<br>y<ul><li>z</li></ul></li></ul> | <ol start=\"3\"><li>[ ] t</li></ol> |",
                "| <h3>T</h3><blockquote>q<br>r</blockquote><hr> | <pre><code class=\"language-a-b\">a&#66;&#124;c<br>  &#42;d&#42;</code></pre> |",
                "| <u>u</u> x<sup>2</sup> [N](#N) | e<br>1 / 2 |",
            ],
            "{note}"
        );
    }

    #[test]
    fn keeps_pipe_tables_in_a_markdown_note_with_definitions() {
        let source = "| h |\n| --- |\n| <ul><li>one[^1]</li></ul> {{Other note}} {{c1::x}} `{{code}}` |\n\n[^1]: note";
        let note = markdown("markdown", source);
        assert_eq!(
            rows(&note),
            [
                "| h |",
                "| <ul><li>one[^1]</li></ul> [Other note](#Other%20note) {{c1::x}} `{{code}}` |"
            ],
            "{note}"
        );
        assert!(note.contains("[^1]: note"), "{note}");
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
    fn writes_the_pictures_of_an_org_note_beside_a_latex_export() {
        let dir = tempfile::tempdir().expect("temp dir");
        let mut note = section("org", "[[A clip]] [[file:b.png]] [[Drawing]]");
        note.images = [
            ("A clip", picture("png", 20)),
            ("b.png", picture("png", 20)),
            ("Drawing", "data:image/svg+xml,%3Csvg/%3E".into()),
        ]
        .map(|(name, url)| (name.to_string(), url))
        .into();
        export_to_dir(
            &request(vec![note]),
            &["latex".into()],
            dir.path(),
            "Doc",
            |_| {},
        );
        let tex = std::fs::read_to_string(dir.path().join("Doc.tex")).expect("tex");
        assert_eq!(tex.matches("{picture-").count(), 2, "{tex}");
        assert!(tex.contains("\\emph{Drawing}"), "{tex}");
        assert_eq!(files(&dir).len(), 1);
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
        assert!(!holds_picture("pdf", "data:image/bmp;base64,QUJD", None));
        assert!(holds_picture("pdf", "data:image/png;base64,QUJD", None));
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
    fn keeps_the_words_of_a_picture_that_typst_cannot_read() {
        let export = |format: &str, source: String| {
            render_text(&request(vec![section(format, &source)]), "typst")
        };
        for kind in ["bmp", "tiff", "avif"] {
            let data = format!("data:image/{kind};base64,QUJD");
            for typst in [
                export("markdown", format!("Before ![A cat]({data})")),
                export(
                    "html",
                    format!("<p>Before <img alt=\"A cat\" src=\"{data}\"></p>"),
                ),
            ] {
                assert!(typst.contains("#emph[A cat]"), "{typst}");
                assert!(!typst.contains("image(bytes("), "{typst}");
            }
        }
        let typst = export("markdown", "![A cat](data:image/png;base64,QUJD)".into());
        assert!(typst.contains("image(bytes("), "{typst}");
    }

    #[test]
    fn renders_pdf_with_embedded_engine() {
        let pdf = render(&request(vec![section("markdown", "# Hi\n\nText")]), "pdf").expect("pdf");
        assert!(pdf.starts_with(b"%PDF-"));
    }

    /// The page and the left, bottom, right and top edges, in points, of each picture in a PDF.
    fn drawn(request: &DocRequest) -> Vec<(u32, [f64; 4])> {
        let bytes = render(request, "pdf").expect("pdf");
        let pdf = lopdf::Document::load_mem(&bytes).expect("load");
        let mut drawn = Vec::new();
        for (number, page) in pdf.get_pages() {
            let content = lopdf::content::Content::decode(&pdf.get_page_content(page));
            let mut last = [0.0; 4];
            for operation in content.expect("content").operations {
                let n: Vec<f64> = operation
                    .operands
                    .iter()
                    .filter_map(|operand| operand.as_float().ok().map(f64::from))
                    .collect();
                match (operation.operator.as_str(), &n[..]) {
                    ("cm", &[width, _, _, height, x, y]) => {
                        // A negative height draws downwards from `y`.
                        let bottom = y + height.min(0.0);
                        last = [x, bottom, x + width, bottom + height.abs()];
                    }
                    ("Do", _) => drawn.push((number, last)),
                    _ => {}
                }
            }
        }
        drawn
    }

    #[test]
    fn draws_a_picture_in_a_pdf_table_cell_at_its_share_of_the_row_not_at_the_height_of_a_line() {
        let small = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACgAAAAeCAAAAAB7tgMBAAAAGElEQVR42mNoIBIwjCocVTiqcFThYFYIAME9WB8e3PU7AAAAAElFTkSuQmCC";
        let wide = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAABLAAAAAeCAAAAAAZE7ieAAAAY0lEQVR42u3UQREAAAzCMKQjHR27JRL6aApwRCQADAvAsADDAjAsAMMCDAvAsAAMCzAsAMMCMCzAsAAMC8CwAMMCMCwAwwIMC8CwAAwLMCwAwwIwLMCwAAwLwLAAwwIwLOC7ATlEVBuQ4YqBAAAAAElFTkSuQmCC";
        let row = |cell: String| {
            format!("<table><tbody><tr><td>{cell}</td><td>Words</td></tr></tbody></table>")
        };
        // Narrower once Markdown pictures get the width that drawings.ts gives them.
        let (icon, share) = (30.0..=40.0, 180.0..=226.0);
        let markdown = |image: String| format!("| a | b |\n|---|---|\n| {image} | c |");
        for (format, source, expected) in [
            (
                "html",
                row(format!("<img src=\"{small}\" width=\"240\">")),
                180.0..=180.0,
            ),
            ("html", row(format!("<img src=\"{wide}\">")), share.clone()),
            ("markdown", markdown(format!("![]({small})")), icon),
            ("markdown", markdown(format!("![]({wide})")), share.clone()),
            (
                "markdown",
                markdown(format!("![]({small}){{width=90%}}")),
                share,
            ),
        ] {
            let drawn = drawn(&request(vec![section(format, &source)]));
            let widths: Vec<f64> = drawn
                .iter()
                .map(|(_, at)| (at[2] - at[0]).round())
                .collect();
            assert!(
                matches!(widths[..], [width] if expected.contains(&width)),
                "{source}: {widths:?}"
            );
        }
    }

    #[test]
    fn keeps_table_pictures_large_apart_and_inside_the_margins_on_every_page() {
        let small = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACgAAAAeCAAAAAB7tgMBAAAAGElEQVR42mNoIBIwjCocVTiqcFThYFYIAME9WB8e3PU7AAAAAElFTkSuQmCC";
        let svg = "data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2240%22%20height%3D%2230%22%3E%3Crect%20width%3D%2240%22%20height%3D%2230%22%2F%3E%3C%2Fsvg%3E";
        let upright = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAASwAAAGQCAAAAAAxHgKnAAACJ0lEQVR42u3QMQEAAAwCIKMb3Qr79kAEUs6iQJYsWbJkyVIgS5YsWbJkKZAlS5YsWbIUyJIlS5YsWQpkyZIlS5YsBbJkyZIlS5YCWbJkyZIlS4EsWbJkyZKlQJYsWbJkyVIgS5YsWbJkKZAlS5YsWbIUyJIlS5YsWQpkyZIlS5YsBbJkyZIlS5YCWbJkyZIlS4EsWbJkyZKlQJYsWbJkyVIgS5YsWbJkKZAlS5YsWbIUyJIlS5YsWQpkyZIlS5YsBbJkyZIlS5YCWbJkyZIlS4EsWbJkyZKlQJYsWbJkyVIgS5YsWbJkKZAlS5YsWbIUyJIlS5YsWQpkyZIlS5YsBbJkyZIlS5YCWbJkyZIlS4EsWbJkyZKlQJYsWbJkyVIgS5YsWbJkKZAlS5YsWbIUyJIlS5YsWQpkyZIlS5YsBbJkyZIlS5YCWbJkyZIlS4EsWbJkyZKlQJYsWbJkyVIgS5YsWbJkKZAlS5YsWbIUyJIlS5YsWQpkyZIlS5YsBbJkyZIlS5YCWbJkyZIlS4EsWbJkyZKlQJYsWbJkyVIgS5YsWbJkKZAlS5YsWbIUyJIlS5YsWQpkyZIlS5YsBbJkyZIlS5YCWbJkyZIlS4EsWbJkyZKlQJYsWbJkyVIgS5YsWbJkKZAlS5YsWbIUyJIlS5YsWQpkyZIlS5YsBbJkyZIlS5YCWbJkyZIlS4EsWbJkyZKlQJYsWbJkyVIgS5YsWbJkKZAl69sA9NJtt/LFYdAAAAAASUVORK5CYII=";
        let tall = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGQAAAfQCAAAAAARdaVlAAACyElEQVR42u3NQREAAAwCIKMb3Ra7PaAA6YFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUQikUgkEolEIpFIJBKJRCKRSCQSiUTyKxlBALbb0kqrHAAAAABJRU5ErkJggg==";
        let image = |url: &str| format!("<img src=\"{url}\" width=\"240\">");
        let table = |row: String, rows: usize| format!("<table>{}</table>", row.repeat(rows));
        let captioned = format!("<td><img src=\"{upright}\"><p>A caption</p></td>");
        let text = "<p>Some words before the table.</p>".repeat(18);
        for (name, html, count, narrowest) in [
            ("rows over two pages", table(format!("<tr><td>{}</td><td>Words</td></tr>", image(small)), 6), 6, 180.0),
            ("drawings", table(format!("<tr><td>{}</td><td>Words</td></tr>", image(svg)), 6), 6, 180.0),
            ("captioned photos", table(format!("<tr>{captioned}{captioned}</tr>"), 4), 8, 180.0),
            ("photo grid", table(format!("<tr>{0}{0}{0}</tr>", format!("<td><img src=\"{upright}\"></td>")), 6), 18, 120.0),
            ("one column", table(format!("<tr><td>{}</td></tr>", image(small)), 4), 4, 180.0),
            ("foot of a page", text + &table(format!("<tr><td><img src=\"{upright}\"></td><td>Words</td></tr>"), 1), 1, 180.0),
            ("taller than the page", table(format!("<tr><td><img src=\"{tall}\"></td><td>Words</td></tr>"), 1), 1, 20.0),
            ("spans", table(format!("<tr><td rowspan=\"2\">{0}</td><td>{0}</td><td>{0}</td></tr><tr><td colspan=\"2\">{0}</td></tr>", image(small)), 4), 16, 120.0),
        ] {
            let drawn = drawn(&request(vec![section("html", &html)]));
            assert_eq!(drawn.len(), count, "{name}: {drawn:?}");
            for (at, &(page, [left, bottom, right, top])) in drawn.iter().enumerate() {
                assert!(right - left >= narrowest, "{name} is small: {drawn:?}");
                assert!(
                    left >= 71.0 && bottom >= 71.0 && right <= 541.0 && top <= 721.0,
                    "{name} leaves the margins: {drawn:?}"
                );
                for &(other, [x0, y0, x1, y1]) in &drawn[at + 1..] {
                    assert!(
                        page != other || right <= x0 + 1.0 || x1 <= left + 1.0 || top <= y0 + 1.0 || y1 <= bottom + 1.0,
                        "{name} overlaps: {drawn:?}"
                    );
                }
            }
        }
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
        let err = assemble(&request(vec![section("nope", "x")]), "html", None).unwrap_err();
        assert!(err.contains("nope"), "{err}");
        let err = render(&request(vec![section("markdown", "x")]), "nope").unwrap_err();
        assert!(err.contains("nope"), "{err}");
    }

    #[test]
    fn bad_section_source_names_the_section() {
        let mut s = section("json", "{not json");
        s.title = Some("Broken".into());
        let err = assemble(&request(vec![s]), "html", None).unwrap_err();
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
