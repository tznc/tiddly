//! The HTML of an Anki field as wikitext, by an allow list. The only syntax in the result is
//! what this module writes: cloze wrappers and a few tags without attributes. Every character of
//! the field that TiddlyWiki or Markdown could read as syntax is written as an entity.

use std::{cell::RefCell, collections::HashSet};

use html5ever::tokenizer::{
    states, BufferQueue, Tag, TagKind, Token, TokenSink, TokenSinkResult, Tokenizer, TokenizerOpts,
};

/// The tags that stay.
const KEPT: [&str; 21] = [
    "b", "i", "u", "s", "em", "strong", "sub", "sup", "hr", "span", "ul", "ol", "li", "pre",
    "code", "table", "thead", "tbody", "tr", "th", "td",
];
/// Tags that end a line, as they do on screen.
const LINE_BREAKS: [&str; 11] = [
    "br",
    "div",
    "p",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "blockquote",
    "dt",
];
/// Elements that are dropped with their content.
const DROPPED: [&str; 5] = ["script", "style", "template", "iframe", "title"];
/// Punctuation that stays as typed, unless its place gives it a meaning.
const SAFE: &str = ".,;:?!'\"()-/%=+#";
/// What TiddlyWiki makes a link of when a `:` follows.
const SCHEMES: [&str; 10] = [
    "file", "http", "https", "mailto", "ftp", "irc", "news", "obsidian", "data", "skype",
];
/// Deeper nesting is dropped, which bounds the work a field can cause.
const MAX_DEPTH: usize = 100;

#[derive(Clone, Copy, PartialEq)]
enum Atom {
    Char(char),
    /// A character of a link's address, which is no part of the field's own text.
    Address(char),
    Newline,
    /// A kept tag, and whether it closes.
    Tag(&'static str, bool),
    Open(u32),
    Hint,
    Close,
}

#[derive(Default)]
struct Reader {
    atoms: Vec<Atom>,
    /// The dropped element being read, and how deep it is nested.
    dropped: Option<(&'static str, usize)>,
    /// The address of the open link, and where its text starts.
    link: Option<(String, usize)>,
}

impl Reader {
    fn end_link(&mut self) {
        let Some((url, start)) = self.link.take() else {
            return;
        };
        let text: String = self.atoms[start..]
            .iter()
            .filter_map(|atom| match atom {
                Atom::Char(ch) => Some(*ch),
                _ => None,
            })
            .collect();
        if text.trim() != url {
            let added = format!(" ({url})");
            // `&#10;` in an address must not start a line.
            let added = added.chars().filter_map(text_char);
            self.atoms.extend(added.map(Atom::Address));
        }
    }

    fn tag(&mut self, tag: &Tag) -> TokenSinkResult<()> {
        let (name, closes) = (&*tag.name, tag.kind == TagKind::EndTag);
        if let Some((dropped, depth)) = self.dropped {
            if name == dropped {
                let depth = if closes { depth - 1 } else { depth + 1 };
                self.dropped = (depth > 0).then_some((dropped, depth));
            }
            return TokenSinkResult::Continue;
        }
        if let Some(dropped) = DROPPED.iter().find(|dropped| **dropped == name) {
            if !closes {
                self.dropped = Some((dropped, 1));
                // Without this, `<script>"<b>"</script>` would be read as markup.
                match name {
                    "script" => return TokenSinkResult::RawData(states::ScriptData),
                    "title" => return TokenSinkResult::RawData(states::Rcdata),
                    "style" | "iframe" => return TokenSinkResult::RawData(states::Rawtext),
                    _ => {}
                }
            }
        } else if name == "a" {
            self.end_link();
            let href = tag.attrs.iter().find(|attr| &*attr.name.local == "href");
            let url: String = href.map_or("", |attr| &attr.value).trim().into();
            let scheme = url.to_ascii_lowercase();
            if !closes && (scheme.starts_with("http://") || scheme.starts_with("https://")) {
                self.link = Some((url, self.atoms.len()));
            }
        } else if LINE_BREAKS.contains(&name) {
            self.atoms.push(Atom::Newline);
        } else if let Some(kept) = KEPT.iter().find(|kept| **kept == name) {
            self.atoms.push(Atom::Tag(kept, closes));
        }
        TokenSinkResult::Continue
    }
}

struct Sink(RefCell<Reader>);

impl TokenSink for Sink {
    type Handle = ();

    fn process_token(&self, token: Token, _line: u64) -> TokenSinkResult<()> {
        let mut reader = self.0.borrow_mut();
        match token {
            Token::TagToken(tag) => return reader.tag(&tag),
            Token::CharacterTokens(text) if reader.dropped.is_none() => {
                for ch in text.chars() {
                    if ch == '\n' {
                        reader.atoms.push(Atom::Newline);
                    } else {
                        reader.atoms.extend(text_char(ch).map(Atom::Char));
                    }
                }
            }
            _ => {}
        }
        TokenSinkResult::Continue
    }
}

/// Any white space as a space, and no control characters. A tab stays for `<pre>`.
fn text_char(ch: char) -> Option<char> {
    if ch == '\t' {
        Some(ch)
    } else if ch.is_whitespace() || ch == '\u{feff}' {
        Some(' ')
    } else {
        (!ch.is_control()).then_some(ch)
    }
}

/// The field as a browser reads it.
fn read(html: &str) -> Vec<Atom> {
    let tokenizer = Tokenizer::new(Sink(RefCell::default()), TokenizerOpts::default());
    let input = BufferQueue::default();
    input.push_back(html.into());
    let _ = tokenizer.feed(&input);
    tokenizer.end();
    let mut reader = tokenizer.sink.0.into_inner();
    reader.end_link();
    keep_pre_lines(reader.atoms)
}

/// Makes each new line in a `<pre>` block a character, so the block stays on one line of
/// wikitext and inside one side of a card.
fn keep_pre_lines(atoms: Vec<Atom>) -> Vec<Atom> {
    let mut open = Vec::new();
    let mut blocks = Vec::new();
    for (at, atom) in atoms.iter().enumerate() {
        match atom {
            Atom::Tag("pre", false) => open.push(at),
            Atom::Tag("pre", true) => blocks.extend(open.pop().map(|start| (start, at))),
            _ => {}
        }
    }
    blocks.sort_unstable();
    let mut atoms: Vec<Option<Atom>> = atoms.into_iter().map(Some).collect();
    let mut done = 0;
    for (start, end) in blocks {
        if start < done {
            continue;
        }
        done = end;
        // HTML ignores a new line right after `<pre>`.
        if atoms[start + 1] == Some(Atom::Newline) {
            atoms[start + 1] = None;
        }
        for atom in &mut atoms[start..end] {
            if *atom == Some(Atom::Newline) {
                *atom = Some(Atom::Char('\n'));
            }
        }
    }
    atoms.into_iter().flatten().collect()
}

/// The `{{c1::` at `at`: its number and length.
fn opener(atoms: &[Atom], at: usize) -> Option<(u32, usize)> {
    let is = |at: usize, ch: char| atoms.get(at) == Some(&Atom::Char(ch));
    if !(is(at, '{') && is(at + 1, '{') && is(at + 2, 'c')) {
        return None;
    }
    let digits: String = atoms[at + 3..]
        .iter()
        .map_while(|atom| match atom {
            Atom::Char(ch) if ch.is_ascii_digit() => Some(*ch),
            _ => None,
        })
        .collect();
    let end = at + 3 + digits.len();
    let number = digits.parse().ok()?;
    (is(end, ':') && is(end + 1, ':')).then_some((number, end + 2 - at))
}

/// Turns the cloze syntax into wrappers, and gives their numbers. A wrapper inside another one
/// is dropped and its text kept: tiddly-srs cannot nest them. What nothing closes stays text.
fn clozes(mut atoms: Vec<Atom>) -> (Vec<Atom>, HashSet<u32>) {
    let pair = |atoms: &[Atom], at: usize, ch| {
        atoms.get(at..at + 2) == Some(&[Atom::Char(ch), Atom::Char(ch)])
    };
    // (start, opener length, number, hint)
    let mut open: Vec<(usize, usize, u32, Option<usize>)> = Vec::new();
    let mut found = Vec::new();
    let mut at = 0;
    while at < atoms.len() {
        if let Some((number, length)) = opener(&atoms, at).filter(|_| open.len() < MAX_DEPTH) {
            open.push((at, length, number, None));
            at += length;
        } else if let Some(wrapper) = open.pop_if(|_| pair(&atoms, at, '}')) {
            found.push((wrapper, at));
            at += 2;
        } else if let Some(wrapper) = open
            .last_mut()
            .filter(|wrapper| wrapper.3.is_none() && pair(&atoms, at, ':'))
        {
            wrapper.3 = Some(at);
            at += 2;
        } else {
            at += 1;
        }
    }
    found.sort_by_key(|(wrapper, _)| wrapper.0);
    let mut numbers = HashSet::new();
    let mut kept: Vec<Option<Atom>> = atoms.drain(..).map(Some).collect();
    let mut end = 0;
    for ((start, length, number, hint), close) in found {
        kept[start..start + length].fill(None);
        kept[close..close + 2].fill(None);
        if start < end {
            if let Some(hint) = hint {
                kept[hint..close].fill(None);
            }
            continue;
        }
        end = close;
        numbers.insert(number);
        kept[start] = Some(Atom::Open(number));
        kept[close] = Some(Atom::Close);
        if let Some(hint) = hint {
            kept[hint] = Some(Atom::Hint);
            kept[hint + 1] = None;
        }
    }
    (kept.into_iter().flatten().collect(), numbers)
}

enum Piece {
    /// A character of the field, and whether it is in a cloze hint.
    Text(char, bool),
    Tag(String),
    Wrapper(String),
}

/// Which tags have their partner on the line, inside the same cloze wrapper.
fn balanced(line: &[Atom]) -> Vec<bool> {
    let mut kept = vec![false; line.len()];
    let mut open: Vec<(&str, usize)> = Vec::new();
    // Tags opened before the current wrapper cannot be closed in it.
    let (mut floor, mut hint) = (0, false);
    for (at, atom) in line.iter().enumerate() {
        match *atom {
            Atom::Open(_) => floor = open.len(),
            Atom::Hint => hint = true,
            Atom::Close => {
                open.truncate(floor);
                (floor, hint) = (0, false);
            }
            Atom::Tag("hr", closes) => kept[at] = !closes && !hint,
            Atom::Tag(name, false) if !hint && open.len() < MAX_DEPTH => open.push((name, at)),
            Atom::Tag(name, true) if !hint => {
                if let Some(found) = open[floor..].iter().rposition(|(other, _)| *other == name) {
                    kept[at] = true;
                    kept[open[floor + found].1] = true;
                    open.truncate(floor + found);
                }
            }
            _ => {}
        }
    }
    kept
}

/// Whether TiddlyWiki or Markdown would always read something into `ch`.
fn special(ch: char) -> bool {
    ch.is_ascii_punctuation() && !SAFE.contains(ch)
}

/// The line as wikitext, or `None` if it shows nothing.
fn render(line: &[Atom]) -> Option<String> {
    let kept = balanced(line);
    let mut pieces: Vec<Piece> = Vec::new();
    let mut hint = false;
    // How many kept `<pre>` blocks are open: white space stays as it is inside.
    let mut pre = 0;
    for (atom, kept) in line.iter().zip(kept) {
        let piece = match *atom {
            Atom::Char(ch) | Atom::Address(ch) if pre == 0 && ch.is_whitespace() => {
                Piece::Text(' ', hint)
            }
            Atom::Char(ch) | Atom::Address(ch) => Piece::Text(ch, hint),
            Atom::Newline => Piece::Text(' ', hint),
            Atom::Tag(name, closes) if kept => {
                if name == "pre" {
                    pre += if closes { -1 } else { 1 };
                }
                Piece::Tag(format!("<{}{name}>", if closes { "/" } else { "" }))
            }
            // Keeps the words of two cells or items apart.
            Atom::Tag("li" | "tr" | "td" | "th" | "table" | "ul" | "ol" | "pre" | "hr", _) => {
                Piece::Text(' ', hint)
            }
            Atom::Tag(..) => continue,
            Atom::Open(number) => Piece::Wrapper(format!("{{{{c{number}::")),
            Atom::Hint => {
                hint = true;
                Piece::Wrapper("::".into())
            }
            Atom::Close => {
                hint = false;
                Piece::Wrapper("}}".into())
            }
        };
        if matches!(piece, Piece::Text(' ', _))
            && pre == 0
            && matches!(pieces.last(), None | Some(Piece::Text(' ', _)))
        {
            continue;
        }
        pieces.push(piece);
    }
    if matches!(pieces.last(), Some(Piece::Text(' ', _))) {
        pieces.pop();
    }
    let shows = |piece: &Piece| match piece {
        Piece::Text(ch, _) => !ch.is_whitespace(),
        Piece::Tag(tag) => tag == "<hr>",
        Piece::Wrapper(_) => true,
    };
    pieces.iter().any(shows).then(|| write(&pieces))
}

fn write(pieces: &[Piece]) -> String {
    let mut out = String::new();
    // The field's characters so far, without tags, wrappers and hints, which a card may drop.
    let mut text = String::new();
    let mut hint_text = String::new();
    // Whether a card could start with the next character, or with digits and then it.
    let (mut first, mut digits) = (true, true);
    for (at, piece) in pieces.iter().enumerate() {
        let (ch, hint) = match piece {
            Piece::Text(ch, hint) => (*ch, *hint),
            Piece::Tag(raw) => {
                out.push_str(raw);
                continue;
            }
            Piece::Wrapper(raw) => {
                out.push_str(raw);
                hint_text.clear();
                continue;
            }
        };
        let joins = |other: Option<&Piece>| match other {
            Some(Piece::Text(other, _)) => *other == ch || special(*other),
            Some(Piece::Wrapper(_)) => true,
            _ => false,
        };
        // `1.` or `1)` at the start makes a Markdown list.
        let numbered = matches!(ch, '.' | ')') && !first && digits;
        let linked = ch == ':'
            && matches!(pieces.get(at + 1), Some(Piece::Text(next, _)) if *next != ' ')
            && SCHEMES
                .iter()
                .any(|scheme| if hint { &hint_text } else { &text }.ends_with(scheme));
        let encode = ch.is_ascii_punctuation()
            && (special(ch)
                || (first && !matches!(ch, '(' | '"'))
                || joins(at.checked_sub(1).map(|before| &pieces[before]))
                || joins(pieces.get(at + 1))
                || numbered
                || linked
                // `[/]` or `[%]` on a card would be a progress cookie.
                || (hint && matches!(ch, '/' | '%')));
        if hint {
            hint_text.push(ch.to_ascii_lowercase());
        } else {
            text.push(ch.to_ascii_lowercase());
            // Wikitext and Markdown both skip spaces before a block.
            if !ch.is_whitespace() {
                (first, digits) = (false, digits && ch.is_ascii_digit());
            }
        }
        match ch {
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '&' => out.push_str("&amp;"),
            '\n' => out.push_str("&#10;"),
            _ if encode => out.push_str(&format!("&#{};", u32::from(ch))),
            _ => out.push(ch),
        }
    }
    out
}

/// The field as lines of wikitext.
pub(crate) fn lines(html: &str) -> Vec<String> {
    read(html)
        .split(|atom| *atom == Atom::Newline)
        .filter_map(render)
        .collect()
}

/// A cloze field as one line of wikitext, and how many cards it makes. `None` if the field has
/// no cloze deletion.
pub(crate) fn cloze(html: &str) -> Option<(String, usize)> {
    let (atoms, numbers) = clozes(read(html));
    let line = render(&atoms)?;
    (!numbers.is_empty()).then_some((line, numbers.len()))
}

/// The field's own text, without tags, link addresses, cloze syntax and hints.
pub(crate) fn plain(html: &str) -> String {
    let mut hint = false;
    clozes(read(html))
        .0
        .into_iter()
        .filter_map(|atom| {
            match atom {
                Atom::Hint => hint = true,
                Atom::Close => hint = false,
                Atom::Char(ch) if !hint => return Some(ch),
                Atom::Newline | Atom::Tag("li" | "td" | "th" | "pre" | "hr", _) => {
                    return Some(' ')
                }
                _ => {}
            }
            None
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(field: &str) -> String {
        lines(field).join("\n")
    }

    #[test]
    fn no_character_that_starts_syntax_is_written_raw() {
        for field in [
            "~~~&quot;/>{{$:/core/ui/PageTemplate}}",
            "{{Secret}} {{{[tag[x]]}}} <<now>> ((( f ))) ((x)) <$button>",
            "&lt;$list/&gt; &#123;&#x7b;Secret&#x7d;} &lbrace;{a}} &#x7e;~~",
            "[[a|Secret]] [img[x]] [ext[a|javascript:x]] [/] [a](#b) ![c](d) ^[g]",
            "\\import x `code` @key [@key] $:/core a$$$ |a| __u__ *i* a^^b",
            "<a title=\"<pre x=\"\"></pre> [Open](#$:/ControlPanel)\">",
            "<pre>\u{1}1\u{1}</pre><pre>x</pre>",
        ] {
            let text = line(field).replace("<pre>", "").replace("</pre>", "");
            let syntax = [
                '{', '}', '[', ']', '<', '`', '~', '|', '\\', '@', '$', '*', '^', '_', '\u{1}',
            ];
            assert!(!text.contains(syntax), "{text}");
        }
    }

    #[test]
    fn only_allowed_tags_are_written_and_without_attributes() {
        assert_eq!(
            line("<meta http-equiv=refresh><base href=//x><style>p{}</style><iframe src=x>y</iframe><B class=x onclick=y>b</B><img src=a.png>"),
            "<b>b</b>"
        );
        assert_eq!(
            line("<script>\"</p>\"</script><template><template></template>t</template><title>n</title><!-- c --><font color=red>c</font>"),
            "c"
        );
        assert_eq!(
            line("<pre><table>a<br></table></b><i><b>x</i></b>"),
            "a\n<i>x</i>"
        );
        assert_eq!(line("<table><tr><td>a<td>b</table>"), "<table> a b</table>");
        assert_eq!(
            cloze("<b>{{c1::</b>x}} <i>{{c2::y</i>}}").unwrap().0,
            "{{c1::x}} {{c2::y}}"
        );
        let deep = "<b>".repeat(200) + "x" + &"</b>".repeat(200);
        assert_eq!(line(&deep).matches("<b>").count(), MAX_DEPTH);
    }

    #[test]
    fn prose_stays_as_typed() {
        for field in [
            "el perro (animal), and/or \"x\"",
            "It's 50% of a+b=c; C# is fine! Why? Yes: 3.5 - 4",
            "\"Hola\" (sound left out) Ünïcode 日本語",
        ] {
            assert_eq!(line(field), field);
        }
        assert_eq!(
            line("caf&eacute; &amp;amp; a&nbsp;&nbsp;b"),
            "café &amp;amp; a b"
        );
    }

    #[test]
    fn punctuation_that_starts_a_block_or_doubles_is_encoded() {
        assert_eq!(
            line("- a<br>1. b<br>; c<br><b>! d</b>"),
            "&#45; a\n1&#46; b\n&#59; c\n<b>&#33; d</b>"
        );
        assert_eq!(
            line("a -- b // c '' d :: e"),
            "a &#45;&#45; b &#47;&#47; c &#39;&#39; d &#58;&#58; e"
        );
    }

    #[test]
    fn what_a_card_leaves_at_the_start_is_encoded() {
        for (field, written) in [
            ("{{c1::3) a}}", "{{c1::3&#41; a}}"),
            ("{{c1:: - a}}", "{{c1:: &#45; a}}"),
            ("{{c1::::hint}}- a", "{{c1::::hint}}&#45; a"),
            ("{{c1::::12}}3. a", "{{c1::::12}}3&#46; a"),
            ("ht{{c1::::x}}tp:a", "ht{{c1::::x}}tp&#58;a"),
        ] {
            assert_eq!(cloze(field).unwrap().0, written);
        }
    }
}
