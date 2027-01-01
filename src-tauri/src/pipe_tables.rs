//! A Markdown export keeps every table as a pipe table, which GitHub, Obsidian and the editor read.
//! A row is one line there, so what a cell holds is written as the editor saves it: inline HTML
//! around inline Markdown.

use weavon_ast::walk::walk_blocks_mut;
use weavon_ast::{Attr, Block, Cell, ColWidth, Format, Inline, Row, Table, TableBody, Target};

/// Takes the code elements out of a Markdown source's table rows, and leaves a tag in the place of
/// each: reading them would decode their character references and join their spaces.
pub(crate) fn hold_cell_code(source: &str) -> (String, Vec<String>) {
    let mut held = Vec::new();
    let mut fence = None;
    let lines: Vec<String> = source
        .split('\n')
        .map(|line| {
            let start = line.trim_start();
            let marks = ["```", "~~~"]
                .into_iter()
                .find(|mark| start.starts_with(mark));
            match (fence, marks) {
                (None, Some(mark)) => fence = Some(mark),
                (Some(open), Some(mark)) if open == mark => fence = None,
                _ => {}
            }
            if fence.is_some() || !start.starts_with('|') {
                return line.to_string();
            }
            let mut out = String::new();
            let mut rest = line;
            while let Some(open) = rest.find("<pre><code") {
                let Some(length) = rest[open..].find("</code></pre>") else {
                    break;
                };
                let end = open + length + "</code></pre>".len();
                out.push_str(&rest[..open]);
                out.push_str(&format!("<tiddly-code-{}>", held.len()));
                held.push(rest[open..end].to_string());
                rest = &rest[end..];
            }
            out + rest
        })
        .collect();
    (lines.join("\n"), held)
}

/// Makes each cell of each table one line. `code` holds what [`hold_cell_code`] took from a Markdown
/// source. There `{{Note}}` is still text, while a table drawn by TiddlyWiki holds the note itself.
pub(crate) fn one_line_cells(blocks: &mut Vec<Block>, code: Option<&[String]>) {
    walk_blocks_mut(blocks, |block| {
        if let Block::Table(table) = block {
            one_line(table, code);
        }
    });
}

fn put_back(line: &mut [Inline], code: &[String]) {
    for part in line {
        match part {
            Inline::RawInline(tag) => {
                let held = tag
                    .1
                    .strip_prefix("<tiddly-code-")
                    .and_then(|rest| rest.strip_suffix('>'))
                    .and_then(|number| number.parse::<usize>().ok())
                    .and_then(|number| code.get(number));
                if let Some(held) = held {
                    *part = raw(held.clone());
                }
            }
            Inline::Emph(content) | Inline::Strong(content) | Inline::Strikeout(content) => {
                put_back(content, code);
            }
            _ => {}
        }
    }
}

/// A pipe table has one head row, one body, and no merged cells. As in the editor's own save, the
/// first row is the head: TiddlyWiki draws a header row as any other row.
fn one_line(table: &mut Table, code: Option<&[String]>) {
    let columns = table.col_specs.len();
    let mut rows = std::mem::take(&mut table.head.rows);
    for body in std::mem::take(&mut table.bodies) {
        rows.extend(body.head);
        rows.extend(body.body);
    }
    rows.extend(std::mem::take(&mut table.foot.rows));

    // The rows that the cell above still covers, for each column.
    let mut covered = vec![0; columns];
    let mut rows: Vec<Row> = rows
        .into_iter()
        .map(|row| {
            let mut cells = row.cells.into_iter();
            let mut out = Vec::with_capacity(columns);
            while out.len() < columns {
                let column = out.len();
                if covered[column] > 0 {
                    covered[column] -= 1;
                    out.push(Cell::default());
                    continue;
                }
                let Some(cell) = cells.next() else {
                    out.push(Cell::default());
                    continue;
                };
                let width = usize::try_from(cell.col_span).unwrap_or(1).max(1);
                for place in covered.iter_mut().skip(column).take(width) {
                    *place = cell.row_span - 1;
                }
                let mut line = Vec::new();
                add_blocks(cell.content, &mut line, &mut false);
                if let Some(code) = code {
                    link_embeds(&mut line);
                    put_back(&mut line, code);
                }
                keep_task_boxes(&mut line);
                out.push(Cell {
                    content: vec![Block::Plain(line)],
                    row_span: 1,
                    col_span: 1,
                    ..cell
                });
                out.resize_with((column + width).min(columns), Cell::default);
            }
            Row {
                attr: row.attr,
                cells: out,
            }
        })
        .collect();

    for spec in &mut table.col_specs {
        spec.width = ColWidth::ColWidthDefault;
    }
    let body = rows.split_off(rows.len().min(1));
    table.head.rows = rows;
    table.bodies = vec![TableBody {
        body,
        ..Default::default()
    }];
}

/// The writer escapes the brackets of a task's box, and the editor would then read them as text.
fn keep_task_boxes(line: &mut Vec<Inline>) {
    let mut start = 0;
    while start < line.len() {
        let item = matches!(&line[start], Inline::RawInline(part) if part.1.as_str() == "<li>");
        start += 1;
        if !item {
            continue;
        }
        let (length, text) = match &line[start..] {
            [Inline::Str(open), Inline::Space, Inline::Str(close), Inline::Space, ..]
                if open.as_str() == "[" && close.as_str() == "]" =>
            {
                (3, "[ ]")
            }
            [Inline::Str(mark), Inline::Space, ..] if mark.as_str() == "[x]" => (1, "[x]"),
            _ => continue,
        };
        line.splice(start..start + length, [raw(text)]);
    }
}

/// Text that the writer puts in the file as it is.
fn raw(text: impl Into<String>) -> Inline {
    Inline::RawInline(Box::new((Format::new("markdown"), text.into().into())))
}

fn element(name: &str, attributes: &str, content: Vec<Inline>, out: &mut Vec<Inline>) {
    out.push(raw(format!("<{name}{attributes}>")));
    out.extend(content);
    out.push(raw(format!("</{name}>")));
}

/// The content of an element that holds blocks, as one line.
fn line_of(blocks: Vec<Block>) -> Vec<Inline> {
    let mut line = Vec::new();
    add_blocks(blocks, &mut line, &mut false);
    line
}

/// Adds `blocks` to `out`. `after_text` is true after a paragraph, which the next one follows on a
/// new line. A block's own tags already part it from the text around it.
fn add_blocks(blocks: Vec<Block>, out: &mut Vec<Inline>, after_text: &mut bool) {
    for block in blocks {
        let mut text = |line: Vec<Inline>, out: &mut Vec<Inline>| {
            if *after_text {
                out.push(raw("<br>"));
            }
            out.extend(line);
            *after_text = true;
        };
        match block {
            Block::Plain(line) | Block::Para(line) => text(inline(line), out),
            Block::LineBlock(lines) => {
                for line in lines {
                    text(inline(line), out);
                }
            }
            Block::Div(div) => add_blocks(div.1, out, after_text),
            Block::Figure(figure) => add_blocks(figure.2, out, after_text),
            // A table in a cell, from an embedded note: a line for each row.
            Block::Table(table) => {
                let rows = table.head.rows.into_iter().chain(
                    table
                        .bodies
                        .into_iter()
                        .flat_map(|body| body.head.into_iter().chain(body.body)),
                );
                for row in rows.chain(table.foot.rows) {
                    let mut line = Vec::new();
                    for (index, cell) in row.cells.into_iter().enumerate() {
                        if index > 0 {
                            line.extend([Inline::Space, Inline::Str("/".into()), Inline::Space]);
                        }
                        line.extend(line_of(cell.content));
                    }
                    text(line, out);
                }
            }
            other => {
                add_element(other, out);
                *after_text = false;
            }
        }
    }
}

/// Adds a block that has tags of its own.
fn add_element(block: Block, out: &mut Vec<Inline>) {
    let list = |name: &str, attributes: &str, items: Vec<Vec<Block>>, out: &mut Vec<Inline>| {
        let mut content = Vec::new();
        for item in items {
            element("li", "", line_of(item), &mut content);
        }
        element(name, attributes, content, out);
    };
    match block {
        Block::Header(header) => {
            element(&format!("h{}", header.0), "", inline(header.2), out);
        }
        Block::BulletList(items) => list("ul", "", items, out),
        Block::OrderedList(ordered) => {
            let (attributes, items) = *ordered;
            let start = match attributes.start {
                1 => String::new(),
                start => format!(" start=\"{start}\""),
            };
            list("ol", &start, items, out);
        }
        Block::BlockQuote(blocks) => element("blockquote", "", line_of(blocks), out),
        Block::HorizontalRule => out.push(raw("<hr>")),
        Block::CodeBlock(code) => {
            let (attr, text) = *code;
            out.push(raw(code_element(&attr, &text)));
        }
        Block::DefinitionList(items) => {
            let mut content = Vec::new();
            for (term, definitions) in items {
                element("dt", "", inline(term), &mut content);
                for definition in definitions {
                    element("dd", "", line_of(definition), &mut content);
                }
            }
            element("dl", "", content, out);
        }
        Block::RawBlock(block) => {
            let line = block.1.replace(['\r', '\n'], " ").replace('|', "&#124;");
            out.push(raw(line));
        }
        // The other blocks are lines of text, which `add_blocks` takes.
        _ => {}
    }
}

/// Code as the editor saves it in a cell: punctuation, and a capital that would make a CamelCase
/// link, as character references, so that no reader takes anything in it as markup.
fn code_element(attr: &Attr, text: &str) -> String {
    let language = attr.classes.first().map_or("", |class| class.as_str());
    let language = language
        .split(|c: char| !(c.is_alphanumeric() || "+#._-".contains(c)))
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    let language = match language.trim_matches('_') {
        "" => String::new(),
        language => format!(" class=\"language-{language}\""),
    };
    let mut code = String::new();
    let mut lower = false;
    for c in text.trim_end_matches('\n').chars() {
        if c == '\n' {
            code.push_str("<br>");
        } else if c.is_ascii_punctuation() || (lower && c.is_uppercase()) {
            code.push_str(&format!("&#{};", u32::from(c)));
        } else {
            code.push(c);
        }
        lower = c.is_lowercase();
    }
    format!("<pre><code{language}>{code}</code></pre>")
}

/// Text in a cell. Marks that Markdown has no syntax for are HTML tags, and the classes that the
/// read view adds are left out.
fn inline(line: Vec<Inline>) -> Vec<Inline> {
    let mut out = Vec::with_capacity(line.len());
    for part in line {
        match part {
            Inline::LineBreak => out.push(raw("<br>")),
            Inline::SoftBreak => out.push(Inline::Space),
            Inline::Underline(content) => element("u", "", inline(content), &mut out),
            Inline::Superscript(content) => element("sup", "", inline(content), &mut out),
            Inline::Subscript(content) => element("sub", "", inline(content), &mut out),
            Inline::SmallCaps(content) => out.extend(inline(content)),
            Inline::Span(span) => {
                let marked = span
                    .0
                    .classes
                    .iter()
                    .any(|class| matches!(class.as_str(), "mark" | "tc-inline-style"));
                if marked {
                    element("mark", "", inline(span.1), &mut out);
                } else {
                    out.extend(inline(span.1));
                }
            }
            Inline::Emph(content) => out.push(Inline::Emph(inline(content))),
            Inline::Strong(content) => out.push(Inline::Strong(inline(content))),
            Inline::Strikeout(content) => out.push(Inline::Strikeout(inline(content))),
            Inline::Link(link) => out.push(Inline::Link(Box::new((
                Attr::default(),
                inline(link.1),
                link.2,
            )))),
            Inline::Image(image) => {
                out.push(Inline::Image(Box::new((Attr::default(), image.1, image.2))))
            }
            Inline::Code(code) => out.push(Inline::Code(Box::new((Attr::default(), code.1)))),
            Inline::RawInline(part) if matches!(part.0 .0.as_str(), "html" | "markdown") => {
                out.push(raw(part.1.replace('\n', " ")));
            }
            other => out.push(other),
        }
    }
    out
}

/// Makes each `{{Note}}` in the text of a cell a link to the note, which a Markdown reader can
/// follow. A flashcard's `{{c1::…}}` stays.
fn link_embeds(line: &mut Vec<Inline>) {
    let mut out = Vec::with_capacity(line.len());
    let mut words = String::new();
    for part in std::mem::take(line) {
        match part {
            Inline::Str(text) => words.push_str(&text),
            Inline::Space => words.push(' '),
            mut other => {
                add_words(&std::mem::take(&mut words), &mut out);
                match &mut other {
                    Inline::Emph(content)
                    | Inline::Strong(content)
                    | Inline::Strikeout(content) => {
                        link_embeds(content);
                    }
                    _ => {}
                }
                out.push(other);
            }
        }
    }
    add_words(&words, &mut out);
    *line = out;
}

fn add_words(mut words: &str, out: &mut Vec<Inline>) {
    let mut before = String::new();
    while let Some(open) = words.find("{{") {
        let inside = &words[open + 2..];
        let end = inside.find(['{', '}']);
        let title = end
            .filter(|&end| inside[end..].starts_with("}}"))
            .map(|end| {
                let title = inside[..end].split("||").next().unwrap_or_default();
                (title.split("!!").next().unwrap_or_default().trim(), end)
            })
            .filter(|(title, _)| !title.is_empty() && !is_cloze(title));
        let Some((title, end)) = title else {
            before.push_str(&words[..open + 2]);
            words = inside;
            continue;
        };
        before.push_str(&words[..open]);
        add_text(&before, out);
        before.clear();
        let mut text = Vec::new();
        add_text(title, &mut text);
        let target = Target::new(address(title), "");
        out.push(Inline::Link(Box::new((Attr::default(), text, target))));
        words = &inside[end + 2..];
    }
    before.push_str(words);
    add_text(&before, out);
}

fn is_cloze(title: &str) -> bool {
    title.strip_prefix('c').is_some_and(|rest| {
        let after = rest.trim_start_matches(|c: char| c.is_ascii_digit());
        after.len() < rest.len() && after.starts_with("::")
    })
}

fn add_text(text: &str, out: &mut Vec<Inline>) {
    for (index, word) in text.split(' ').enumerate() {
        if index > 0 {
            out.push(Inline::Space);
        }
        if !word.is_empty() {
            out.push(Inline::Str(word.into()));
        }
    }
}

/// The link the editor writes to a note.
fn address(title: &str) -> String {
    let mut address = String::from("#");
    for byte in title.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.~!*'".contains(&byte) {
            address.push(char::from(byte));
        } else {
            address.push_str(&format!("%{byte:02X}"));
        }
    }
    address
}
