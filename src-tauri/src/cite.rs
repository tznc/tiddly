//! Citation library: reads BibTeX, BibLaTeX, RIS and CSL-JSON files into CSL-JSON items.
//!
//! Weavon (`weavon` with the `citeproc` feature, pinned in Cargo.toml) does the parsing,
//! so the items match what tiddly-docs feeds to the same CSL processor at export.
//! Each item is a CSL-JSON object whose `id` is the citation key.

use std::{
    borrow::Cow,
    collections::{BTreeSet, HashMap},
    path::Path,
    sync::OnceLock,
};

use regex_lite::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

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
        _ => {
            let read = |text: &str| match parse(text, format) {
                Ok(items) => Ok((items, 0)),
                Err(error) => read_by_entry(text, format).ok_or(error),
            };
            if format == BibFormat::Ris {
                read(&add_ris_ids(text))?
            } else {
                let prepared = keep_case_beside_maths(text);
                let (mut items, skipped) = read(&prepared)?;
                if matches!(prepared, Cow::Owned(_)) && !items.iter().all(has_title) {
                    // A dollar that was taken for a price by mistake can empty a title.
                    if let Ok((plain, _)) = read(text) {
                        fill_titles(&mut items, plain);
                    }
                }
                (items, skipped)
            }
        }
    };
    let read = items.len();
    items.retain(|item| item["id"].as_str().is_some_and(|id| !id.is_empty()));
    let keyless = read - items.len();
    Ok((items, skipped + keyless))
}

fn has_title(item: &Value) -> bool {
    item["title"]
        .as_str()
        .is_some_and(|title| !title.is_empty())
}

/// Gives the items without a title the one that the same entry has in `plain`.
fn fill_titles(items: &mut [Value], plain: Vec<Value>) {
    if items.len() != plain.len() {
        return;
    }
    for (item, plain) in items.iter_mut().zip(plain) {
        if !has_title(item) && has_title(&plain) && item["id"] == plain["id"] {
            item["title"] = plain["title"].clone();
        }
    }
}

/// Gives each RIS record without an `ID` a key made from its content. Weavon would number records
/// with the same author and year in file order, so a new record could take an older one's key.
fn add_ris_ids(text: &str) -> String {
    let lines: Vec<&str> = text.split_inclusive('\n').collect();
    let mut out = String::new();
    for record in lines.split_inclusive(|line| line.starts_with("ER ")) {
        let values = |tags: &'static [&str]| {
            record.iter().filter_map(move |line| {
                let (tag, rest) = line.split_at_checked(2)?;
                let value = rest.trim_start().strip_prefix('-')?.trim();
                (tags.contains(&tag) && !value.is_empty()).then_some(value)
            })
        };
        let ended = record.last().is_some_and(|line| line.starts_with("ER "));
        let start = record.iter().position(|line| !line.trim().is_empty());
        for (index, line) in record.iter().enumerate() {
            if ended && Some(index) == start && values(&["ID"]).next().is_none() {
                // Only the fields that tell one work from another, so that the key outlives an
                // added abstract or note.
                let mut hash = Sha256::new();
                for tags in [
                    &["TY"][..],
                    &["AU", "A1"],
                    &["PY", "Y1"],
                    &["TI", "T1"],
                    &["T2", "JO", "JF", "BT"],
                    &["PB"],
                    &["ET"],
                    &["VL"],
                    &["IS"],
                    &["SP"],
                    &["EP"],
                    &["DO"],
                    &["UR"],
                ] {
                    for value in values(tags) {
                        hash.update(value);
                        hash.update([0]);
                    }
                    hash.update([1]);
                }
                // The citation parser reads ASCII keys only.
                let ascii = |part: &str| -> String {
                    part.chars().filter(char::is_ascii_alphanumeric).collect()
                };
                let author = values(&["AU", "A1"])
                    .next()
                    .and_then(|name| name.split([',', ' ']).next())
                    .map(ascii);
                let year = values(&["PY", "Y1"])
                    .next()
                    .and_then(|date| date.split('/').next())
                    .map(ascii);
                let mut id: Vec<String> = [author, year]
                    .into_iter()
                    .flatten()
                    .filter(|part| !part.is_empty())
                    .collect();
                if id.is_empty() {
                    id.push("ref".into());
                }
                let hash = hash.finalize();
                id.push(format!("{:02x}{:02x}{:02x}", hash[0], hash[1], hash[2]));
                out.push_str(&format!("ID  - {}\n", id.join("_")));
            }
            out.push_str(line);
        }
    }
    out
}

/// Braces a capitalized word that touches maths, as in `$^{14}$C` or `$10^{-3}$\,K`, so that the
/// BibTeX reader's sentence casing leaves a unit or an element symbol as it is. Escapes the dollars
/// of prices, such as `US$5 to US$10`: read as maths they lose their spaces, and an odd one empties
/// the field. A URL, DOI or file path is not text, so it stays as it is.
fn keep_case_beside_maths(text: &str) -> Cow<'_, str> {
    static MATHS: OnceLock<Regex> = OnceLock::new();
    let word = "[A-Za-z]*[A-Z][A-Za-z]*";
    let maths = MATHS.get_or_init(|| {
        let value = r#"(?:\{(?:[^{}]|\{[^{}]*\})*\}|"[^"]*")"#;
        // Maths can go over a line, but not out of its field: its braces are balanced, and it has
        // no quote.
        let plain = r#"\\(?:.|\n)|[^$\\{}"]"#;
        let group = format!(r"\{{(?:{plain}|\{{(?:{plain}|\{{(?:{plain})*\}})*\}})*\}}");
        // The first branch steps over URL, DOI and file values, the next two over TeX commands,
        // `\$` and `$$` maths, and the last finds a dollar with no partner.
        Regex::new(&format!(
            r"(?i:\b(?:url|doi|file)\s*=\s*|\\url){value}|\\(?:[A-Za-z]+|.)|\$\$(?:{plain}|{group})+\$\$|({word})?(\$(?:{plain}|{group})+\$)((?:\\[,;:! ]|~)?)({word})?|(\$)"
        ))
        .expect("a valid pattern")
    });
    let (mut out, mut copied, mut from) = (String::new(), 0, 0);
    // Where the closing dollar of the last price is.
    let mut after_price = None;
    while let Some(found) = maths.captures_at(text, from) {
        let all = found.get(0).expect("group 0 is the match");
        from = all.end();
        let price = match (found.get(2), found.get(5)) {
            (Some(math), _) => {
                let body = &math.as_str()[1..math.len() - 1];
                is_price(&text[..math.start()], body, &text[math.end()..]).then_some(math)
            }
            (None, Some(lone)) => {
                let amount = text[lone.end()..].trim_start_matches([' ', '~']);
                let escaped = after_price == Some(lone.start())
                    || amount.starts_with(|c: char| c.is_ascii_digit() || c == '/')
                    || ends_with_currency(&text[..lone.start()]);
                escaped.then_some(lone)
            }
            _ => continue,
        };
        if let Some(price) = price {
            // The currency, such as the `R` of `R$ 10`, keeps its case too.
            let before = &text[copied..price.start()];
            let (start, currency) =
                before.split_at(before.trim_end_matches(char::is_alphabetic).len());
            out.push_str(start);
            if currency.contains(char::is_uppercase) && !start.ends_with('\\') {
                out.push_str(&format!("{{{currency}}}"));
            } else {
                out.push_str(currency);
            }
            out.push_str(r"\$");
            copied = price.start() + 1;
            // The second dollar is another price, or opens maths of its own.
            if price.len() > 1 {
                from = price.end() - 1;
                after_price = Some(from);
            }
            continue;
        }
        let Some(math) = found.get(2) else {
            continue;
        };
        let braced = |group| match found.get(group) {
            Some(word) => format!("{{{}}}", word.as_str()),
            None => String::new(),
        };
        out.push_str(&text[copied..all.start()]);
        out.push_str(&(braced(1) + math.as_str() + &found[3] + &braced(4)));
        copied = all.end();
    }
    if copied == 0 {
        return Cow::Borrowed(text);
    }
    out.push_str(&text[copied..]);
    Cow::Owned(out)
}

/// Whether `text` ends with the letters before a dollar sign, as in `US$`.
fn ends_with_currency(text: &str) -> bool {
    let word = &text[text.trim_end_matches(char::is_alphanumeric).len()..];
    ["US", "A", "AU", "C", "CA", "NZ", "HK", "S", "R"].contains(&word)
}

/// Whether the text between two dollars is an amount and the words after it, such as the `5 to US`
/// of `US$5 to US$10`, or goes from one currency to the next, as in `A$/US$`. `before` and `after`
/// are the text around the dollars.
fn is_price(before: &str, body: &str, after: &str) -> bool {
    let amount = body.trim_start();
    let number = |c: char| c.is_ascii_digit() || ".,".contains(c);
    let rest = amount.trim_start_matches(number);
    if rest.replace(r"\%", "").contains(['\\', '^', '_']) {
        return false;
    }
    // In `C$60$` the number is maths. In `$10$^{*}$` the second dollar opens the maths.
    let opens = after.starts_with(['^', '_']);
    if rest.is_empty() && body.len() == amount.len() && !opens {
        return false;
    }
    let digits = amount.starts_with(|c: char| c.is_ascii_digit());
    if ends_with_currency(before) && (digits || ends_with_currency(body)) {
        return true;
    }
    if !digits {
        return false;
    }
    if opens {
        return true;
    }
    if rest.trim().is_empty() {
        return false;
    }
    let words = rest
        .split(|c: char| !c.is_alphabetic())
        .filter(|word| word.len() > 1);
    let spaced = body.ends_with(char::is_whitespace);
    (body.len() > amount.len() && !spaced)
        || (spaced && after.starts_with(|c: char| !c.is_whitespace()))
        || (after
            .trim_start_matches(' ')
            .starts_with(|c: char| c.is_ascii_digit())
            && (spaced || !after.starts_with(' '))
            && (rest.contains(char::is_whitespace) || rest.ends_with(['-', '–', '—', '/'])))
        || (rest.contains(char::is_whitespace) && words.count() > 1)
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
    use weavon::ast::{walk::walk_inlines_mut, Block, Inline, Meta, MetaValue, Pandoc};
    use weavon::citeproc::{csljson, filter::BibFormat as WeavonFormat};
    use weavon::{Context, ConversionLimits, Writer, WriterOptions};

    // Library files come from other apps, so parse them with Weavon's limits for untrusted input.
    let mut context = Context::pure();
    context.set_conversion_limits(ConversionLimits::restricted());
    let failed = |error: weavon::Error| format!("Could not read the bibliography: {error}");

    let mut doc = match format {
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

    // CSL has no maths, so write it as Unicode where Weavon can, and as TeX where it cannot.
    let Some(weavon::Writer::Text(plain)) = weavon::formats::writer("plain") else {
        return Err("Weavon has no plain text writer".into());
    };
    let mut dates = Vec::new();
    if let Some(references) = doc.meta.0.get_mut("references") {
        walk_inlines_mut(references, |inline| {
            let Inline::Math(_, tex) = inline else {
                return;
            };
            *tex = tex.replace(r"^\circ", "°").replace(r"^{\circ}", "°").into();
            let math = Pandoc {
                meta: Meta::default(),
                blocks: vec![Block::Plain(vec![inline.clone()])],
            };
            if let Ok(text) = plain.write(&math, &WriterOptions::default(), &mut context) {
                let text = text.trim();
                // `^(` and `_(` are Weavon's stand-ins for a missing superscript or subscript.
                if !(text.starts_with('$') || text.contains("^(") || text.contains("_(")) {
                    // A title-case style must not turn x or α into X or Α. Weavon's writer drops
                    // a `nocase` span, so write the CSL markup for it as text.
                    *inline = Inline::Str(if text.contains(char::is_lowercase) {
                        format!(r#"<span class="nocase">{text}</span>"#).into()
                    } else {
                        text.into()
                    });
                }
            }
        });
        if let MetaValue::MetaList(references) = references {
            for reference in references {
                dates.push(match reference {
                    MetaValue::MetaMap(map) => match map.get("issued") {
                        Some(MetaValue::MetaString(date)) => Some(date.to_string()),
                        _ => None,
                    },
                    _ => None,
                });
            }
        }
    }

    let Some(Writer::Text(writer)) = csljson::writer("csljson") else {
        return Err("Weavon has no CSL-JSON writer".into());
    };
    let json = writer
        .write(&doc, &WriterOptions::default(), &mut context)
        .map_err(failed)?;
    if json.trim().is_empty() {
        return Ok(Vec::new());
    }
    let mut items: Vec<Value> = serde_json::from_str(&json)
        .map_err(|error| format!("Weavon wrote invalid CSL-JSON: {error}"))?;
    // By place and not by key: two entries can have the same key.
    if items.len() == dates.len() {
        for (item, date) in items.iter_mut().zip(&dates) {
            if let Some(date) = date {
                keep_date_text(item, date, format);
            }
        }
    }
    Ok(items)
}

/// Weavon writes a date that is not a number, such as `in press` or `Spring 2018`, with no parts.
/// Puts the text back as a literal date, which every style prints. Reads the numbers of a RIS date.
fn keep_date_text(item: &mut Value, date: &str, format: BibFormat) {
    if let (BibFormat::Ris, Some(parts)) = (format, ris_date_parts(date)) {
        item["issued"] = json!({ "date-parts": [parts] });
    } else if item["issued"]["date-parts"][0].is_null() {
        // `{\noopsort{a}}1973` sorts as `a` and prints 1973. Other TeX is not printed.
        static HIDDEN: OnceLock<Regex> = OnceLock::new();
        let hidden = HIDDEN.get_or_init(|| {
            Regex::new(r"(?i)\\(?:noopsort|sortnoop)\s*\{[^{}]*\}|[{}]").expect("a valid pattern")
        });
        let date = hidden.replace_all(date, "");
        let date = date.trim();
        if let Ok(year) = date.parse::<u32>() {
            item["issued"] = json!({ "date-parts": [[year]] });
        } else if !date.is_empty() && !date.contains('\\') {
            item["issued"] = json!({ "literal": date });
        }
    }
}

/// RIS writes a date as `YYYY/MM/DD/other`, where each part after the year can be empty.
fn ris_date_parts(date: &str) -> Option<Vec<u32>> {
    let mut fields = date.split('/').map(str::trim);
    let year = fields.next().filter(|year| year.len() == 4)?.parse().ok()?;
    let mut parts = vec![year];
    for max in [12, 31] {
        match fields.next().and_then(|field| field.parse().ok()) {
            Some(number) if (1..=max).contains(&number) => parts.push(number),
            _ => break,
        }
    }
    Some(parts)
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
    if let Some(MetaValue::MetaList(list)) = doc.meta.0.get_mut("references") {
        for (reference, item) in list.iter_mut().zip(references) {
            // Reading CSL-JSON keeps a literal date as plain text, which the processor drops.
            if let MetaValue::MetaMap(map) = reference {
                if let (true, Some(literal)) = (
                    item["issued"]["date-parts"][0].is_null(),
                    item["issued"]["literal"].as_str(),
                ) {
                    let mut date = std::collections::BTreeMap::new();
                    date.insert("literal".into(), MetaValue::MetaString(literal.into()));
                    map.insert("issued".into(), MetaValue::MetaMap(date));
                }
            }
        }
    }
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
    fn a_ris_record_without_an_id_keeps_its_key_when_records_move() {
        let record = |title: &str| {
            format!("TY  - JOUR\nAU  - Smith, A\nPY  - 2024///\nTI  - {title}\nER  - \n\n")
        };
        let keys = |text: String| -> Vec<(String, String)> {
            let items = parse_library(&text, BibFormat::Ris).unwrap();
            let text = |v: &Value| v.as_str().unwrap().to_owned();
            items
                .iter()
                .map(|item| (text(&item["title"]), text(&item["id"])))
                .collect()
        };
        let old = keys(record("Sleep and memory"));
        let new = keys(record("Caffeine does nothing") + &record("Sleep and memory"));
        assert_eq!(new[1], old[0]);
        assert_ne!(new[0].1, old[0].1);
        // Readable, and only characters that the citation parser accepts in a key.
        let key = &old[0].1;
        assert!(key.starts_with("Smith_2024_"), "{key}");
        assert!(
            key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'),
            "{key}"
        );
        let empty_id = keys("TY  - BOOK\nID  - \nTI  - No author\nER  - \n".into());
        assert!(empty_id[0].1.starts_with("ref_"), "{empty_id:?}");
        let own = keys("TY  - BOOK\nID  - mine\nTI  - T\nER  - \n".into());
        assert_eq!(own[0].1, "mine");
    }

    /// Each source formatted alone in APA: its citation and its reference list entry.
    fn formatted(items: &[Value], key: &str) -> String {
        let style = resolve_style(None).unwrap();
        let out = render(&[vec![cite(key)]], items, Some(&style)).unwrap();
        format!("{} {}", out.citations[0], out.bibliography[0].html)
    }

    #[test]
    fn a_date_that_is_not_a_number_is_still_printed() {
        let bib = "@book{a, author={Fir, L.}, title={A}, year={in press}}\n\
                   @book{b, author={Moe, L.}, title={B}, year={Spring 2018}}\n\
                   @book{c, author={Oak, L.}, title={C}, year={Forthcoming}}\n";
        let json = r#"[{"id":"d","type":"book","title":"D","issued":{"literal":"Spring 2018"}},
                       {"id":"e","type":"book","title":"E","issued":{"raw":"in press"}}]"#;
        let mut items = parse_library(bib, BibFormat::BibLaTeX).unwrap();
        items.extend(parse_library(json, BibFormat::CslJson).unwrap());
        for (key, date) in [
            ("a", "in press"),
            ("b", "Spring 2018"),
            ("c", "Forthcoming"),
            ("d", "Spring 2018"),
            ("e", "in press"),
        ] {
            for style in BUNDLED_STYLES {
                let out = render(&[vec![cite(key)]], &items, Some(style.text)).unwrap();
                let entry = &out.bibliography[0].html;
                // Chicago capitalizes "In press".
                let found = entry.to_lowercase().contains(&date.to_lowercase());
                assert!(found, "{key} {}: {entry}", style.id);
            }
            // In the citation too.
            let text = formatted(&items, key);
            assert_eq!(text.matches(date).count(), 2, "{key}: {text}");
        }
    }

    #[test]
    fn a_ris_date_is_read_as_year_month_and_day() {
        for (date, parts) in [
            ("2024/03/12", json!([[2024, 3, 12]])),
            ("2024/03/12/", json!([[2024, 3, 12]])),
            ("2024///", json!([[2024]])),
            ("2024/03//Spring", json!([[2024, 3]])),
        ] {
            let ris = format!("TY  - BOOK\nID  - k\nAU  - Smith, A\nY1  - {date}\nER  - \n");
            let items = parse_library(&ris, BibFormat::Ris).unwrap();
            assert_eq!(items[0]["issued"]["date-parts"], parts, "{date}");
            let text = formatted(&items, "k");
            assert!(text.contains(">(Smith, 2024)<"), "{date}: {text}");
        }
    }

    #[test]
    fn maths_in_a_title_is_unicode_and_keeps_its_capitals() {
        let bib = "@article{m, author={Ada, B.}, year={2021}, journal={Test Physics},\n\
                   title={$\\alpha$-decay of $^{14}$C at $10^{-3}$\\,K costs \\$5 in C$_{60}$ for $x^2+y^2$}}";
        let items = parse_library(bib, BibFormat::BibLaTeX).unwrap();
        let title = items[0]["title"].as_str().unwrap();
        let title = title
            .replace(r#"<span class="nocase">"#, "")
            .replace("</span>", "");
        for part in ["α-decay", "¹⁴C", "10⁻³", "K costs $5", "C₆₀"] {
            assert!(title.contains(part), "{part}: {title}");
        }
        for style in BUNDLED_STYLES {
            let out = render(&[vec![cite("m")]], &items, Some(style.text)).unwrap();
            let html = &out.bibliography[0].html;
            // No title case inside maths.
            assert!(
                html.contains("x²") && html.contains("y²"),
                "{}: {html}",
                style.id
            );
            assert!(
                out.bibliography[0].html.contains("¹⁴C"),
                "{}: {html}",
                style.id
            );
            assert!(
                out.bibliography[0].html.contains('α'),
                "{}: {html}",
                style.id
            );
        }
    }

    #[test]
    fn ris_records_that_differ_in_one_field_have_keys_of_their_own() {
        for tag in ["UR", "PB", "ET", "EP"] {
            let record = |value| format!("TY  - ELEC\nTI  - Home\n{tag}  - {value}\nER  - \n");
            let id = |text: String| parse_library(&text, BibFormat::Ris).unwrap()[0]["id"].clone();
            let (one, two) = (record("1"), record("2"));
            assert_ne!(id(one.clone()), id(two.clone()), "{tag}");
            assert_eq!(id(two.clone() + &one), id(two), "{tag}");
        }
    }

    fn bib_title(title: &str) -> String {
        let bib = format!("@book{{k, title={{{title}}}, author={{Fir, L.}}, year={{2000}}}}");
        let items = parse_library(&bib, BibFormat::BibLaTeX).unwrap();
        let title = items[0]["title"].as_str().unwrap_or_default();
        title
            .replace(r#"<span class="nocase">"#, "")
            .replace("</span>", "")
    }

    #[test]
    fn maths_without_a_unicode_form_stays_tex_and_a_degree_is_a_sign() {
        for tex in [r"$T_\mathrm{c}$", r"$H_\infty$", r"$M_\odot$"] {
            let title = bib_title(&format!("At {tex}"));
            assert!(title.contains(tex), "{title}");
        }
        for (tex, shown) in [
            (r"100$^\circ$C", "100°C"),
            (r"100$^{\circ}$C", "100°C"),
            (r"$90^\circ$", "90°"),
        ] {
            assert!(bib_title(tex).contains(shown), "{}", bib_title(tex));
        }
    }

    #[test]
    fn dollars_of_prices_are_not_maths() {
        for title in [
            "From US$5 to US$10",
            "From $5 to $10",
            "From $5 and up to US$ each",
        ] {
            assert_eq!(bib_title(title), title);
        }
        // A dollar that is left over does not empty the title, also after a third price or maths.
        let three = "From US$5, US$10 or US$20";
        assert_eq!(bib_title(three), three);
        assert_eq!(
            bib_title("Over $x^2$ and $5 to $10"),
            "Over x² and $5 to $10"
        );
        assert_eq!(bib_title("Of $5 mm$ and $10$ km"), "Of 5mm and 10 km");
        for (tex, shown) in [
            ("Budget US$ 5 and US$ 10", "Budget US$ 5 and US$ 10"),
            ("De R$ 10 a R$ 20 por dia", "De R$ 10 a R$ 20 por dia"),
            (r"Between US$5\% and US$10", "Between US$5% and US$10"),
            ("$5 (US) vs. A$ 10", "$5 (US) vs. A$ 10"),
            ("A US$5 note", "A US$5 note"),
            ("On $x$ and US$5", "On x and US$5"),
            (
                "Living on US$ 5, US$ 10 or US$ 20",
                "Living on US$ 5, US$ 10 or US$ 20",
            ),
            ("From $5-$10 a day", "From $5-$10 a day"),
        ] {
            assert_eq!(bib_title(tex), shown);
        }
        for title in [
            "Forecasting the A$/US$ exchange rate",
            "The US$/£ and US$/€ exchange rates",
            "SMEs and US$1M-US$5M loans",
            "From US$100-US$200",
            "US$-denominated and A$-denominated debt",
            "Pricing of US$-denominated debt",
            "US$ 20,000 a year",
            "From $ 5 to $ 10",
            "The $/£ exchange rate",
        ] {
            assert_eq!(bib_title(title), title);
        }
        assert_eq!(bib_title("The US$ 1,000 $n$-gram"), "The US$ 1,000 n-gram");
        assert_eq!(bib_title("Carbon at $50/tCO$_2$"), "Carbon at $50/tCO₂");
        // Maths that pads a number or goes over a line.
        for (tex, kept) in [
            (
                r"Solutions of the $ 2 $-D equations in $ \mathbb{R}^2 $",
                "equations in",
            ),
            ("On $ 2 $D and $ 3 $D flows", "D flows"),
            (
                "Graphs of girth $5 $, $6 $ and $7 $",
                "Graphs of girth 5, 6 and 7",
            ),
            ("Rank of $2\n\\times 2$ matrices", "Rank of 2"),
            ("Flux of $10^{-3}\n\\pm 1$ and $x$", "and x"),
            ("The $$K$$3 case", "3 case"),
            ("C$60$ and C$70$ films", "C60 and C70 films"),
            ("Receptors A$1$ and A$2$ in mice", "A1 and A2 in"),
            ("Structure of A$3$B with $x$ = 2", "A3B with x ="),
            ("Studies of $p p\n\\to X$ 7 TeV and $b$ jets", "and b jets"),
        ] {
            let title = bib_title(tex);
            assert!(title.contains(kept), "{tex}: {title}");
        }
        // Real maths, also before a digit or around a number.
        for (tex, shown) in [
            ("Mutant $p$53$^{+}$ Cells", "Mutant p53<sup>+</sup> cells"),
            (r"Maps $K$3$\times$E", "Maps K3×E"),
            ("On $K$3 surfaces", "On K3 surfaces"),
            ("With $2p$3 and $10$ fold", "With 2p3 and 10 fold"),
            (r"For $5 \text{ for all } x$", r"For 5 for all x"),
            ("From $5 to $10$^{*}$ a day", "From $5 to $10$^{*}$ a day"),
        ] {
            assert_eq!(bib_title(tex), shown);
        }
        let mixed = bib_title("At $5 and $x^2$");
        assert_eq!(mixed, "At $5 and x²");
        // TeX commands mark real maths, also before a digit.
        assert_eq!(bib_title(r"Of $\sim$10 km"), "Of ∼10 km");
    }

    #[test]
    fn a_year_with_a_sorting_hint_or_braces_is_read() {
        let year = |year: &str| {
            let bib = format!("@book{{k, title={{T}}, year={{{year}}}}}");
            parse_library(&bib, BibFormat::BibLaTeX).unwrap()[0]["issued"].clone()
        };
        for text in [r"{\noopsort{a}}1973", r"{\noopsort{b}{1973}}", "{1973}"] {
            assert_eq!(year(text), json!({ "date-parts": [[1973]] }), "{text}");
        }
        assert_eq!(year("{in press}"), json!({ "literal": "in press" }));
        assert!(year(r"\emph{in press}")["literal"].is_null());
    }

    #[test]
    fn a_repeated_key_does_not_change_the_date_of_the_first_entry() {
        let bib = r"@book{k, title={A}} @book{k, title={B}, year={\noopsort{a} 1973}}
            @book{k, title={C}, year={{\SortNoop{a}}1999}}";
        let items = parse_library(bib, BibFormat::BibLaTeX).unwrap();
        let years = items
            .iter()
            .map(|item| item["issued"]["date-parts"][0][0].clone());
        let expected = [Value::Null, json!(1973), json!(1999)];
        assert_eq!(years.collect::<Vec<_>>(), expected);
    }

    #[test]
    fn dollars_that_cannot_be_told_apart_do_not_empty_the_title() {
        let title = bib_title("Images at $0.5\"$ resolution");
        assert!(title.contains("resolution"), "{title}");
    }

    #[test]
    fn url_doi_and_file_values_are_left_as_they_are() {
        let value = "https://e.org/A$b$C";
        let bib = format!(
            "@online{{u, title={{T}}, url={{{value}}}, DOI = \"{value}\", file={{{{A}}$b$C.pdf}},\n\
             howpublished={{\\url{{{value}}}}}, note={{$x$C}}}}"
        );
        let kept = bib.replace("$x$C", "$x${C}");
        assert_eq!(keep_case_beside_maths(&bib), kept);
        let items = parse_library(&bib, BibFormat::BibLaTeX).unwrap();
        assert_eq!(items[0]["URL"], value);
        assert_eq!(items[0]["DOI"], value);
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
