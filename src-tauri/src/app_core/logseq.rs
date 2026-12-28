//! Logseq graph compatibility: block-outline markdown + `key:: value` page
//! properties, graph detection, journal date<->title mapping, asset
//! (image/PDF) handling, and title<->path mapping for graph-backed
//! `WikiStore`s.
//!
//! Unlike Obsidian's flat vault, a Logseq graph has a rigid two-folder
//! layout (`pages/`, `journals/`) plus an `assets/` folder for attachments
//! and a `logseq/` config folder holding `config.edn`. Only those folders
//! are ever read or written; everything else at the graph root (`.git/`,
//! `logseq/bak/`, `logseq/version-files/`, custom files, …) is left alone.

use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    time::SystemTime,
};

use base64::{engine::general_purpose::STANDARD, Engine as _};
use chrono::{DateTime, Datelike, NaiveDate, Utc};

use super::{
    line_breaks,
    obsidian::{titles, write_like},
    vfs::{created, write_atomic},
    AppResult,
};
use crate::TwFields;

const LOGSEQ_MARKER_DIR: &str = "logseq";
pub(crate) const PAGES_DIR: &str = "pages";
pub(crate) const JOURNALS_DIR: &str = "journals";
pub(crate) const ASSETS_DIR: &str = "assets";
const CONFIG_FILE: &str = "config.edn";

const DEFAULT_JOURNAL_FILE_NAME_FORMAT: &str = "yyyy_MM_dd";
const DEFAULT_JOURNAL_PAGE_TITLE_FORMAT: &str = "MMM do, yyyy";

const WINDOWS_RESERVED_NAMES: [&str; 22] = [
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// Tiddler fields that are TW-internal bookkeeping and must never leak into
/// a page's visible `key:: value` properties block.
const BOOKKEEPING_FIELDS: [&str; 7] = [
    "title", "text", "bag", "revision", "type", "created", "modified",
];

/// A folder is treated as a Logseq graph iff it has a `logseq/` config
/// directory — deterministic, no content sniffing, no false positives on
/// arbitrary markdown folders.
pub(crate) fn is_graph(root_dir: &Path) -> bool {
    root_dir.join(LOGSEQ_MARKER_DIR).is_dir()
}

pub(crate) fn is_state_title(title: &str) -> bool {
    title.starts_with("$:/")
}

pub(crate) fn is_binary_type(type_: &str) -> bool {
    type_.starts_with("image/") || type_ == "application/pdf"
}

pub(crate) fn is_attachment_extension(ext: &str) -> Option<&'static str> {
    match ext.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "svg" => Some("image/svg+xml"),
        "webp" => Some("image/webp"),
        "pdf" => Some("application/pdf"),
        _ => None,
    }
}

fn format_tw_timestamp(time: SystemTime) -> String {
    let datetime: DateTime<Utc> = time.into();
    datetime.format("%Y%m%d%H%M%S%3f").to_string()
}

/// The two journal date-format settings read from `logseq/config.edn`,
/// falling back to Logseq's own defaults when the key is absent or the
/// config file doesn't exist yet.
pub(crate) struct JournalFormats {
    pub(crate) file_name_format: String,
    pub(crate) page_title_format: String,
}

pub(crate) fn read_journal_formats(graph_root: &Path) -> JournalFormats {
    let source = read_config(graph_root);
    JournalFormats {
        file_name_format: extract_edn_string(&source, ":journal/file-name-format")
            .unwrap_or_else(|| DEFAULT_JOURNAL_FILE_NAME_FORMAT.to_string()),
        page_title_format: extract_edn_string(&source, ":journal/page-title-format")
            .unwrap_or_else(|| DEFAULT_JOURNAL_PAGE_TITLE_FORMAT.to_string()),
    }
}

fn read_config(graph_root: &Path) -> String {
    let config_path = graph_root.join(LOGSEQ_MARKER_DIR).join(CONFIG_FILE);
    fs::read_to_string(config_path).unwrap_or_default()
}

/// Whether `config.edn` sets `:file/name-format :triple-lowbar`, as Logseq does
/// for each new graph. A `;` starts a comment.
pub(crate) fn uses_triple_lowbar(graph_root: &Path) -> bool {
    let source = read_config(graph_root);
    let code: Vec<&str> = source
        .lines()
        .map(|line| line.split_once(';').map_or(line, |(code, _)| code))
        .collect();
    code.join("\n")
        .split_once(":file/name-format")
        .is_some_and(|(_, value)| {
            value
                .trim_start_matches(|c: char| c.is_whitespace() || c == ',')
                .starts_with(":triple-lowbar")
        })
}

/// Best-effort single-key string lookup in a `.edn` map — not a real EDN
/// parser, just enough to pull `:some/key "a string value"` out of Logseq's
/// config file, which is all `config.edn` ever needs here.
fn extract_edn_string(source: &str, key: &str) -> Option<String> {
    let key_at = source.find(key)?;
    let after_key = &source[key_at + key.len()..];
    let quote_start = after_key.find('"')?;
    let after_quote = &after_key[quote_start + 1..];
    let quote_end = after_quote.find('"')?;
    Some(after_quote[..quote_end].to_string())
}

// ---------- Date <-> string formatting (subset of Logseq's format tokens) ----------

/// Recognized format tokens, longest-first so `MMM` is tried before `MM`.
const DATE_TOKENS: [&str; 5] = ["yyyy", "MMM", "MM", "dd", "do"];

const MONTH_NAMES: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

fn ordinal_suffix(day: u32) -> &'static str {
    if (11..=13).contains(&(day % 100)) {
        return "th";
    }
    match day % 10 {
        1 => "st",
        2 => "nd",
        3 => "rd",
        _ => "th",
    }
}

/// Renders a date as a display title using a Logseq-style format string
/// (supports the `yyyy`/`MMM`/`MM`/`dd`/`do` tokens used by both of
/// Logseq's own default formats; other characters pass through literally).
fn format_date(date: NaiveDate, format: &str) -> String {
    let mut out = String::new();
    let chars: Vec<char> = format.chars().collect();
    let mut i = 0;
    'outer: while i < chars.len() {
        for token in DATE_TOKENS {
            let token_chars: Vec<char> = token.chars().collect();
            if chars[i..].starts_with(&token_chars[..]) {
                match token {
                    "yyyy" => out.push_str(&date.year().to_string()),
                    "MMM" => out.push_str(MONTH_NAMES[(date.month0()) as usize]),
                    "MM" => out.push_str(&format!("{:02}", date.month())),
                    "dd" => out.push_str(&format!("{:02}", date.day())),
                    "do" => out.push_str(&format!("{}{}", date.day(), ordinal_suffix(date.day()))),
                    _ => unreachable!(),
                }
                i += token_chars.len();
                continue 'outer;
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

/// Parses a journal filename stem against a Logseq-style format string.
/// Only the numeric tokens (`yyyy`/`MM`/`dd`) are needed here — journal
/// *filenames* never use `MMM`/`do` in practice — everything else in the
/// format string must match the stem literally.
fn parse_date(stem: &str, format: &str) -> Option<NaiveDate> {
    let stem_chars: Vec<char> = stem.chars().collect();
    let format_chars: Vec<char> = format.chars().collect();
    let mut si = 0;
    let mut fi = 0;
    let mut year: Option<i32> = None;
    let mut month: Option<u32> = None;
    let mut day: Option<u32> = None;

    while fi < format_chars.len() {
        if format_chars[fi..].starts_with(&['y', 'y', 'y', 'y']) {
            let digits = take_digits(&stem_chars, si, 4)?;
            year = Some(digits.parse().ok()?);
            si += 4;
            fi += 4;
        } else if format_chars[fi..].starts_with(&['M', 'M']) {
            let digits = take_digits(&stem_chars, si, 2)?;
            month = Some(digits.parse().ok()?);
            si += 2;
            fi += 2;
        } else if format_chars[fi..].starts_with(&['d', 'd']) {
            let digits = take_digits(&stem_chars, si, 2)?;
            day = Some(digits.parse().ok()?);
            si += 2;
            fi += 2;
        } else {
            if si >= stem_chars.len() || stem_chars[si] != format_chars[fi] {
                return None;
            }
            si += 1;
            fi += 1;
        }
    }
    if si != stem_chars.len() {
        return None;
    }
    NaiveDate::from_ymd_opt(year?, month?, day?)
}

fn take_digits(chars: &[char], start: usize, count: usize) -> Option<String> {
    let slice = chars.get(start..start + count)?;
    if slice.iter().all(|c| c.is_ascii_digit()) {
        Some(slice.iter().collect())
    } else {
        None
    }
}

/// Title for a journal file: parses the filename stem against
/// `file_name_format`, then renders it with `page_title_format`. Returns
/// `None` for a journal filename that doesn't match the configured
/// format (falls back to basename handling by the caller).
pub(crate) fn journal_title_from_stem(stem: &str, formats: &JournalFormats) -> Option<String> {
    let date = parse_date(stem, &formats.file_name_format)?;
    Some(format_date(date, &formats.page_title_format))
}

// ---------- Title <-> path mapping ----------

const UNSAFE_FILENAME_CHARS: [char; 9] = ['/', '\\', ':', '*', '?', '"', '<', '>', '|'];

/// Percent-encodes filesystem-unsafe characters in a page title for use as
/// a filename, matching Logseq's own convention of encoding a namespace
/// separator as `Parent%2FChild.md`. The file name is either the title itself
/// or fully encoded: a `%` that would read back as an escape becomes `%25`, as
/// in Logseq.
fn percent_encode_unsafe(title: &str) -> String {
    if !title.contains(UNSAFE_FILENAME_CHARS) && percent_decode(title) == title {
        return title.to_string();
    }
    let mut out = String::with_capacity(title.len());
    for ch in title.chars() {
        if ch == '%' || UNSAFE_FILENAME_CHARS.contains(&ch) {
            let mut buf = [0u8; 4];
            for byte in ch.encode_utf8(&mut buf).bytes() {
                out.push('%');
                out.push_str(&format!("{byte:02X}"));
            }
        } else {
            out.push(ch);
        }
    }
    out
}

/// Reverses `percent_encode_unsafe` (and decodes any other `%XX` sequence a
/// user's own filenames happen to contain).
fn percent_decode(input: &str) -> String {
    percent_decode_up_to(input, u8::MAX)
}

/// Decodes the `%XX` sequences whose byte is at most `max`.
fn percent_decode_up_to(input: &str, max: u8) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            // `from_str_radix` alone also takes a sign, as in `%+1`.
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3])
                .ok()
                .filter(|hex| hex.bytes().all(|byte| byte.is_ascii_hexdigit()));
            let value = hex.and_then(|hex| u8::from_str_radix(hex, 16).ok());
            if let Some(value) = value.filter(|value| *value <= max) {
                out.push(value);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// The file name, without `.md`, that Logseq 0.10.9 gives a page under
/// `:triple-lowbar` (`tri-lb-file-name-sanity`).
fn triple_lowbar_name(title: &str) -> String {
    const RESERVED: [char; 9] = [':', '*', '?', '"', '<', '>', '|', '#', '\\'];
    let mut name = String::with_capacity(title.len());
    for (at, ch) in title.char_indices() {
        let escape_follows = || {
            let hex = title.as_bytes().get(at + 1..at + 3);
            hex.is_some_and(|hex| hex.iter().all(u8::is_ascii_hexdigit))
        };
        if RESERVED.contains(&ch) || (ch == '%' && escape_follows()) {
            name.push_str(&format!("%{:02X}", u32::from(ch)));
        } else {
            name.push(ch);
        }
    }
    if name.starts_with('.') {
        name.replace_range(..1, "%2E");
    }
    let suffix = if name.ends_with('.') || WINDOWS_RESERVED_NAMES.contains(&name.as_str()) {
        "___"
    } else {
        ""
    };
    name = name.replace("___", "%5F%5F%5F");
    // Logseq drops an empty namespace, so only an escaped slash keeps it.
    name = if title.split('/').any(str::is_empty) {
        name.replace('/', "%2F")
    } else {
        name.replace("_/", "%5F/")
            .replace("/_", "/%5F")
            .replace('/', "___")
    };
    name + suffix
}

/// `triple_lowbar_name` of the title with `suffix`, in at most `room` bytes. A
/// `_1` added to the finished name could complete a `___`.
fn suffixed_triple_lowbar_name(title: &str, suffix: &str, room: usize) -> String {
    let mut end = title.floor_char_boundary(room);
    loop {
        let name = triple_lowbar_name(&format!("{}{suffix}", &title[..end]));
        if name.len() <= room || end == 0 {
            return name;
        }
        end = title.floor_char_boundary(end - 1);
    }
}

/// Reverses `triple_lowbar_name` as Logseq does (`tri-lb-title-parsing`), except
/// that an escaped slash never leaves an empty namespace to drop. Logseq decodes
/// one `%XX` at a time, so the bytes of a non-ASCII character stay as written.
fn triple_lowbar_title(stem: &str) -> String {
    let namespaces: Vec<&str> = stem.split("___").filter(|name| !name.is_empty()).collect();
    if namespaces.is_empty() {
        return stem.to_string();
    }
    percent_decode_up_to(&namespaces.join("/"), 0x7F)
}

/// Title for a `pages/` note already on disk: percent-decoded basename by
/// default (so `[[Namespace/Page]]` links, stored on disk as
/// `Namespace%2FPage.md`, resolve directly against tiddler titles),
/// folder-qualified on collision with an already-claimed title (a user
/// organizing `pages/` into real subfolders, rather than relying on the
/// `%2F` namespace convention). With `triple_lowbar`, `___` separates namespaces.
pub(crate) fn title_from_page_path(
    pages_root: &Path,
    path: &Path,
    existing_titles: &HashSet<String>,
    triple_lowbar: bool,
) -> String {
    let decode = if triple_lowbar {
        triple_lowbar_title
    } else {
        percent_decode
    };
    let basename = path
        .file_stem()
        .and_then(|stem| stem.to_str())
        .map(decode)
        .unwrap_or_else(|| "Untitled".to_string());
    if !existing_titles.contains(&basename) {
        return basename;
    }

    let parent_name = path
        .parent()
        .and_then(|parent| parent.strip_prefix(pages_root).ok())
        .and_then(|rel| rel.file_name())
        .and_then(|name| name.to_str());
    if let Some(parent_name) = parent_name {
        let qualified = format!("{parent_name}/{basename}");
        if !existing_titles.contains(&qualified) {
            return qualified;
        }
    }

    path.strip_prefix(pages_root)
        .ok()
        .map(|rel| rel.with_extension(""))
        .and_then(|rel| rel.to_str().map(str::to_string))
        .unwrap_or(basename)
}

/// Title for an `assets/` attachment already on disk: same basename +
/// folder-qualify-on-collision scheme as pages, without percent-decoding
/// (asset filenames aren't namespace-encoded).
pub(crate) fn title_from_asset_path(
    assets_root: &Path,
    path: &Path,
    existing_titles: &HashSet<String>,
) -> String {
    let basename = path
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or("Untitled")
        .to_string();
    if !existing_titles.contains(&basename) {
        return basename;
    }

    let parent_name = path
        .parent()
        .and_then(|parent| parent.strip_prefix(assets_root).ok())
        .and_then(|rel| rel.file_name())
        .and_then(|name| name.to_str());
    if let Some(parent_name) = parent_name {
        let qualified = format!("{parent_name}/{basename}");
        if !existing_titles.contains(&qualified) {
            return qualified;
        }
    }

    path.strip_prefix(assets_root)
        .ok()
        .map(|rel| rel.with_extension(""))
        .and_then(|rel| rel.to_str().map(str::to_string))
        .unwrap_or(basename)
}

/// Path for a brand-new page created in-app: lands directly in `pages/`
/// (mirrors Logseq's own "new page" default location — journal entries are
/// Logseq's own concept of "today's page" and aren't synthesized here),
/// with numeric suffix collision handling identical to the native `.tid`
/// allocator. A title too long for a file name (255 bytes) loses its end.
pub(crate) fn allocate_page_path(
    graph_root: &Path,
    title: &str,
    taken: &dyn Fn(&Path) -> bool,
) -> PathBuf {
    let pages_dir = graph_root.join(PAGES_DIR);
    let triple_lowbar = uses_triple_lowbar(graph_root);
    let base_name = if triple_lowbar {
        triple_lowbar_name(title)
    } else {
        percent_encode_unsafe(title)
    };
    let mut counter = 0_u32;
    loop {
        let suffix = if counter == 0 {
            String::new()
        } else {
            format!("_{counter}")
        };
        let room = 255 - ".md".len();
        let stem = if triple_lowbar && counter > 0 {
            suffixed_triple_lowbar_name(title, &suffix, room)
        } else {
            let end = base_name.floor_char_boundary(room - suffix.len());
            format!("{}{suffix}", &base_name[..end])
        };
        let candidate = pages_dir.join(format!("{stem}.md"));
        if !taken(&candidate) {
            return candidate;
        }
        counter += 1;
    }
}

// ---------- Page properties (`key:: value`) ----------

pub(crate) fn read_page_file(
    path: &Path,
    heads: &mut HashMap<PathBuf, String>,
) -> AppResult<TwFields> {
    let contents = fs::read_to_string(path).map_err(|error| error.to_string())?;
    let normalized = contents.replace("\r\n", "\n");
    let (properties, body) = split_properties(&normalized);

    let mut fields: TwFields = TwFields::new();
    for (key, value) in properties {
        if key == "title" {
            // Cosmetic in Logseq (pages are addressed by filename); TW's
            // `title` is load-bearing (map key + filename source), so it
            // isn't round-tripped.
            continue;
        }
        if key == "tags" {
            if let Some(tags_field) = properties_tags_to_tw_tags(&value) {
                fields.insert("tags".to_string(), tags_field);
            }
            continue;
        }
        fields.insert(key, value);
    }

    let metadata = fs::metadata(path).ok();
    if let Some(created) = created(path) {
        fields
            .entry("created".to_string())
            .or_insert_with(|| format_tw_timestamp(created));
    }
    if let Some(modified) = metadata.as_ref().and_then(|meta| meta.modified().ok()) {
        fields
            .entry("modified".to_string())
            .or_insert_with(|| format_tw_timestamp(modified));
    }

    let head = &normalized[..normalized.len() - body.len()];
    heads.insert(path.to_path_buf(), head.to_string());
    fields.insert("text".to_string(), body.to_string());
    line_breaks::unfold(&mut fields);
    Ok(fields)
}

/// Saves `head`, the property lines the store last read or wrote, edited, then the body as sent.
pub(crate) fn write_page_file(path: &Path, fields: &TwFields, head: &mut String) -> AppResult<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    // `tags` become a list, and the bookkeeping fields are not written.
    let skip = [&BOOKKEEPING_FIELDS[..], &["tags"]].concat();
    let sent = fields;
    let fields = &*line_breaks::fold(sent, &skip);
    let (properties, _) = split_properties(head);
    let old: Vec<_> = head.split_inclusive('\n').zip(properties).collect();

    // The last line of a repeated key is the one the app shows.
    let shown: TwFields = old.iter().map(|(_, property)| property.clone()).collect();
    // The last `tags` line that names any gives the tags, and no tags means no line.
    let named = |tags: &String| Some(parse_tw_tags_field(tags)).filter(|tags| !tags.is_empty());
    let shown_tags = old.iter().rev().filter(|(_, (key, _))| key == "tags");
    let shown_tags = shown_tags
        .filter_map(|(_, (_, value))| properties_tags_to_tw_tags(value))
        .find_map(|tags| named(&tags));
    let tags = fields.get("tags").and_then(named);
    let mut block = String::new();
    for (index, (line, (key, _))) in old.iter().enumerate() {
        let repeated = old[index + 1..].iter().any(|(_, (later, _))| later == key);
        let incoming = fields
            .get(key)
            .filter(|_| key != "title" && (key != "tags" || tags.is_some()));
        let unchanged = if key == "title" || BOOKKEEPING_FIELDS.contains(&key.as_str()) {
            true
        } else if key == "tags" {
            shown_tags == tags
        } else {
            let same = |new: &String| {
                *new == shown[key] || key == "list" && titles(new) == titles(&shown[key])
            };
            incoming.map_or(shown[key].is_empty() && !sent.contains_key(key), same)
        };
        if unchanged || (repeated && incoming.is_some()) {
            block += line;
        } else if let Some(new) = incoming {
            if let Some(new) = property_line(key, new) {
                block += &new;
                block += &line[line.trim_end_matches('\n').len()..];
            }
        }
    }
    for (name, value) in fields {
        if BOOKKEEPING_FIELDS.contains(&name.as_str())
            || shown.contains_key(name)
            || value.is_empty()
        {
            continue;
        }
        if let Some(line) = property_line(name, value) {
            if !block.is_empty() && !block.ends_with('\n') {
                block.push('\n');
            }
            block += &line;
            block.push('\n');
        }
    }

    let body = fields.get("text").map(String::as_str).unwrap_or_default();
    if !block.is_empty() {
        if !block.ends_with('\n') && !body.is_empty() {
            block.push('\n');
        }
        // An empty line keeps the body from reading as properties, and its own first line.
        let first = body.lines().next().unwrap_or_default();
        if old.is_empty()
            || head.ends_with("\n\n")
            || body.starts_with('\n')
            || parse_property_line(first).is_some()
        {
            block.push('\n');
        }
    }
    write_like(path, format!("{block}{body}"))?;
    *head = block;
    Ok(())
}

fn property_line(name: &str, value: &str) -> Option<String> {
    if name == "tags" {
        return tw_tags_field_to_properties(value).map(|tags| format!("tags:: {tags}"));
    }
    Some(format!("{name}:: {value}"))
}

/// Splits a page's leading contiguous run of `key:: value` lines (page
/// properties, no bullet prefix) from the rest of the file. A single blank
/// separator line right after the properties block, if present, is
/// consumed too. Multi-line property values aren't supported — same shallow
/// scope as the Obsidian layer's YAML frontmatter handling.
fn split_properties(normalized: &str) -> (Vec<(String, String)>, &str) {
    let mut properties = Vec::new();
    let mut rest = normalized;
    loop {
        let (line, remainder) = match rest.find('\n') {
            Some(newline_idx) => (&rest[..newline_idx], &rest[newline_idx + 1..]),
            None => (rest, ""),
        };
        let Some((key, value)) = parse_property_line(line) else {
            break;
        };
        properties.push((key, value));
        rest = remainder;
    }
    if !properties.is_empty() {
        if let Some(stripped) = rest.strip_prefix('\n') {
            rest = stripped;
        }
    }
    (properties, rest)
}

fn parse_property_line(line: &str) -> Option<(String, String)> {
    let (key, rest) = line.split_once("::")?;
    if !key
        .chars()
        .next()
        .map(|c| c.is_ascii_alphabetic())
        .unwrap_or(false)
    {
        return None;
    }
    if !key
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return None;
    }
    let value = rest.strip_prefix(' ').unwrap_or(rest);
    Some((key.to_string(), value.to_string()))
}

fn properties_tags_to_tw_tags(value: &str) -> Option<String> {
    let raw_tags: Vec<String> = value
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect();
    if raw_tags.is_empty() {
        return None;
    }
    Some(tw_tags_field_from_list(&raw_tags))
}

fn tw_tags_field_from_list(tags: &[String]) -> String {
    tags.iter()
        .map(|tag| {
            if tag.chars().any(char::is_whitespace) {
                format!("[[{tag}]]")
            } else {
                tag.clone()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn tw_tags_field_to_properties(field: &str) -> Option<String> {
    let tags = parse_tw_tags_field(field);
    if tags.is_empty() {
        return None;
    }
    Some(tags.join(", "))
}

/// Parses TW's space-separated tags field, honoring `[[tag with spaces]]`
/// bracket groups.
fn parse_tw_tags_field(field: &str) -> Vec<String> {
    let mut tags = Vec::new();
    let mut rest = field;
    loop {
        rest = rest.trim_start();
        if rest.is_empty() {
            break;
        }
        if let Some(after_open) = rest.strip_prefix("[[") {
            if let Some(end) = after_open.find("]]") {
                let tag = after_open[..end].trim();
                if !tag.is_empty() {
                    tags.push(tag.to_string());
                }
                rest = &after_open[end + 2..];
                continue;
            }
        }
        let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
        let (tag, remainder) = rest.split_at(end);
        if !tag.is_empty() {
            tags.push(tag.to_string());
        }
        rest = remainder;
    }
    tags
}

// ---------- Attachments (images, PDFs) ----------

pub(crate) fn read_attachment_file(path: &Path, mime: &str) -> AppResult<TwFields> {
    let bytes = fs::read(path).map_err(|error| error.to_string())?;
    let mut fields = TwFields::new();
    fields.insert("type".to_string(), mime.to_string());
    fields.insert("text".to_string(), STANDARD.encode(bytes));

    let metadata = fs::metadata(path).ok();
    if let Some(created) = created(path) {
        fields.insert("created".to_string(), format_tw_timestamp(created));
    }
    if let Some(modified) = metadata.as_ref().and_then(|meta| meta.modified().ok()) {
        fields.insert("modified".to_string(), format_tw_timestamp(modified));
    }
    Ok(fields)
}

pub(crate) fn write_attachment_file(path: &Path, fields: &TwFields) -> AppResult<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let encoded = fields.get("text").cloned().unwrap_or_default();
    let bytes = STANDARD
        .decode(encoded.as_bytes())
        .map_err(|error| error.to_string())?;
    write_atomic(path, &bytes).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_core::WikiStore;

    fn fields<const N: usize>(pairs: [(&str, &str); N]) -> TwFields {
        pairs
            .into_iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    #[test]
    fn is_graph_requires_logseq_dir() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!is_graph(dir.path()));
        fs::create_dir_all(dir.path().join("logseq")).unwrap();
        assert!(is_graph(dir.path()));
    }

    #[test]
    fn properties_round_trip_preserves_custom_fields_and_drops_title() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Note.md");
        fs::write(
            &path,
            "title:: Ignored Cosmetic Title\ntags:: alpha, beta gamma\nstatus:: draft\n\n- First block with [[World]].\n- Second block.",
        )
        .unwrap();

        let read = read_page_file(&path, &mut Default::default()).unwrap();
        assert_eq!(read.get("status").map(String::as_str), Some("draft"));
        assert_eq!(
            read.get("title"),
            None,
            "properties title must not become a field"
        );
        assert_eq!(
            read.get("text").map(String::as_str),
            Some("- First block with [[World]].\n- Second block.")
        );
        assert_eq!(
            read.get("tags").map(String::as_str),
            Some("alpha [[beta gamma]]")
        );

        let mut to_write = read.clone();
        to_write.insert("title".to_string(), "Note".to_string());
        to_write.insert("type".to_string(), "text/x-markdown".to_string());
        to_write.insert("revision".to_string(), "2".to_string());
        write_page_file(&path, &to_write, &mut String::new()).unwrap();

        let rewritten = fs::read_to_string(&path).unwrap();
        assert!(
            !rewritten.contains("title::"),
            "bookkeeping title must never be re-emitted"
        );
        assert!(!rewritten.contains("revision::"));
        assert!(rewritten.contains("status:: draft"));
        assert!(rewritten.ends_with("- First block with [[World]].\n- Second block."));

        let reread = read_page_file(&path, &mut Default::default()).unwrap();
        assert_eq!(reread.get("status").map(String::as_str), Some("draft"));
        assert_eq!(
            reread.get("tags").map(String::as_str),
            Some("alpha [[beta gamma]]")
        );
    }

    #[test]
    fn page_without_properties_stays_properties_free() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Plain.md");
        fs::write(&path, "- Just a plain block.").unwrap();

        let read = read_page_file(&path, &mut Default::default()).unwrap();
        assert_eq!(
            read.get("text").map(String::as_str),
            Some("- Just a plain block.")
        );

        let mut to_write = fields([
            ("title", "Plain"),
            ("text", "- Just a plain block."),
            ("type", "text/x-markdown"),
        ]);
        to_write.remove("title");
        to_write.insert("title".to_string(), "Plain".to_string());
        write_page_file(&path, &to_write, &mut String::new()).unwrap();

        let rewritten = fs::read_to_string(&path).unwrap();
        assert_eq!(rewritten, "- Just a plain block.");
    }

    #[test]
    fn title_from_page_path_decodes_namespace_encoding_and_disambiguates_on_collision() {
        let dir = tempfile::tempdir().unwrap();
        let pages_root = dir.path().join("pages");
        fs::create_dir_all(&pages_root).unwrap();

        let namespaced = pages_root.join("Project%2FTasks.md");
        let mut existing = HashSet::new();
        assert_eq!(
            title_from_page_path(&pages_root, &namespaced, &existing, false),
            "Project/Tasks"
        );

        let work = pages_root.join("Work").join("Ideas.md");
        let personal = pages_root.join("Personal").join("Ideas.md");
        let first = title_from_page_path(&pages_root, &work, &existing, false);
        assert_eq!(first, "Ideas");
        existing.insert(first);
        let second = title_from_page_path(&pages_root, &personal, &existing, false);
        assert_eq!(second, "Personal/Ideas");
    }

    #[test]
    fn allocate_page_path_lands_in_pages_dir_with_suffix_on_collision_and_encodes_namespaces() {
        let dir = tempfile::tempdir().unwrap();
        let pages_dir = dir.path().join("pages");
        fs::create_dir_all(&pages_dir).unwrap();

        let first = allocate_page_path(dir.path(), "Project/Tasks", &Path::exists);
        assert_eq!(first, pages_dir.join("Project%2FTasks.md"));
        fs::write(&first, "x").unwrap();

        let second = allocate_page_path(dir.path(), "Project/Tasks", &Path::exists);
        assert_eq!(second, pages_dir.join("Project%2FTasks_1.md"));
    }

    #[test]
    fn journal_formats_fall_back_to_logseq_defaults_when_config_is_absent() {
        let dir = tempfile::tempdir().unwrap();
        let formats = read_journal_formats(dir.path());
        assert_eq!(formats.file_name_format, DEFAULT_JOURNAL_FILE_NAME_FORMAT);
        assert_eq!(formats.page_title_format, DEFAULT_JOURNAL_PAGE_TITLE_FORMAT);
    }

    #[test]
    fn journal_formats_read_overrides_from_config_edn() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("logseq")).unwrap();
        fs::write(
            dir.path().join("logseq").join("config.edn"),
            "{:journal/file-name-format \"yyyy-MM-dd\"\n :journal/page-title-format \"yyyy-MM-dd\"}",
        )
        .unwrap();

        let formats = read_journal_formats(dir.path());
        assert_eq!(formats.file_name_format, "yyyy-MM-dd");
        assert_eq!(formats.page_title_format, "yyyy-MM-dd");
    }

    #[test]
    fn journal_title_from_stem_uses_default_formats() {
        let formats = JournalFormats {
            file_name_format: DEFAULT_JOURNAL_FILE_NAME_FORMAT.to_string(),
            page_title_format: DEFAULT_JOURNAL_PAGE_TITLE_FORMAT.to_string(),
        };
        assert_eq!(
            journal_title_from_stem("2026_08_14", &formats),
            Some("Aug 14th, 2026".to_string())
        );
        assert_eq!(
            journal_title_from_stem("2026_08_01", &formats),
            Some("Aug 1st, 2026".to_string())
        );
        assert_eq!(
            journal_title_from_stem("2026_08_11", &formats),
            Some("Aug 11th, 2026".to_string())
        );
        assert_eq!(journal_title_from_stem("not-a-date", &formats), None);
    }

    #[test]
    fn journal_title_from_stem_supports_custom_formats() {
        let formats = JournalFormats {
            file_name_format: "yyyy-MM-dd".to_string(),
            page_title_format: "dd/MM/yyyy".to_string(),
        };
        assert_eq!(
            journal_title_from_stem("2026-08-14", &formats),
            Some("14/08/2026".to_string())
        );
    }

    #[test]
    fn attachment_round_trips_bytes_identically() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("pixel.png");
        let original_bytes = vec![0u8, 1, 2, 3, 255, 254, 253];
        fs::write(&path, &original_bytes).unwrap();

        let read = read_attachment_file(&path, "image/png").unwrap();
        assert_eq!(read.get("type").map(String::as_str), Some("image/png"));

        let out_path = dir.path().join("pixel_out.png");
        write_attachment_file(&out_path, &read).unwrap();
        let round_tripped = fs::read(&out_path).unwrap();
        assert_eq!(round_tripped, original_bytes);
    }

    #[test]
    fn mime_table_and_binary_type_checks() {
        assert_eq!(is_attachment_extension("PNG"), Some("image/png"));
        assert_eq!(is_attachment_extension("pdf"), Some("application/pdf"));
        assert_eq!(is_attachment_extension("canvas"), None);
        assert!(is_binary_type("image/png"));
        assert!(!is_binary_type("text/x-markdown"));
    }

    #[test]
    fn is_state_title_matches_dollar_colon_prefix() {
        assert!(is_state_title("$:/StoryList"));
        assert!(!is_state_title("GettingStarted"));
    }

    /// Opens the graph as a restarted app does.
    fn open_graph(root: &Path) -> WikiStore {
        fs::create_dir_all(root.join("logseq")).unwrap();
        WikiStore::new(root.to_path_buf()).unwrap()
    }

    fn page_names(root: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(root.join(PAGES_DIR))
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    fn text_of(store: &WikiStore, title: &str) -> Option<String> {
        store.get_tiddler(title).ok()?.get("text").cloned()
    }

    #[test]
    fn new_pages_with_a_percent_sign_read_back_under_their_title() {
        // Title and file name. Logseq shows the same title for each name.
        let cases = [
            ("100%", "100%.md"),
            ("100%25", "100%2525.md"),
            ("50% off", "50% off.md"),
            ("%47ettingStarted", "%2547ettingStarted.md"),
            (
                "%24:/core/ui/PageTemplate",
                "%2524%3A%2Fcore%2Fui%2FPageTemplate.md",
            ),
            ("a%2fb", "a%252fb.md"),
            ("100%+1", "100%+1.md"),
            ("%47 is 50%", "%2547 is 50%25.md"),
            ("50%: done", "50%25%3A done.md"),
        ];
        let dir = tempfile::tempdir().unwrap();
        let mut store = open_graph(dir.path());
        for (title, _) in cases {
            store
                .save_tiddler(title, fields([("text", title)]))
                .unwrap();
        }

        let store = open_graph(dir.path());
        for (title, _) in cases {
            assert_eq!(
                text_of(&store, title).as_deref(),
                Some(title),
                "{title} must read back under its own title, files: {:?}",
                page_names(dir.path())
            );
        }
        let mut expected: Vec<&str> = cases.iter().map(|(_, name)| *name).collect();
        expected.push("GettingStarted.md"); // seeded into a new graph
        expected.sort();
        assert_eq!(page_names(dir.path()), expected);
        // No two titles share a file on a file system that ignores case.
        let folded: HashSet<String> = expected.iter().map(|name| name.to_lowercase()).collect();
        assert_eq!(folded.len(), expected.len());
    }

    #[test]
    fn existing_percent_named_pages_keep_their_title_and_file() {
        // File name and title, as made by Logseq or an older Tiddly. The last pair is an older
        // Tiddly's "100%" and "100%25".
        for files in [
            [("100%.md", "100%"), ("50% off.md", "50% off")],
            [("100%25.md", "100%"), ("50%25 off.md", "50% off")],
            [("100%.md", "100%"), ("100%25.md", "100%25")],
        ] {
            let dir = tempfile::tempdir().unwrap();
            fs::create_dir_all(dir.path().join(PAGES_DIR)).unwrap();
            for (name, title) in files {
                fs::write(dir.path().join(PAGES_DIR).join(name), title).unwrap();
            }
            let names = files.map(|(name, _)| name);

            let mut store = open_graph(dir.path());
            for (_, title) in files {
                assert_eq!(text_of(&store, title).as_deref(), Some(title));
                store
                    .save_tiddler(title, fields([("text", "edited")]))
                    .unwrap();
            }
            assert_eq!(page_names(dir.path()), names, "saving keeps the file");

            // Rename as the app does it: save under the new title, delete the old.
            let mut store = open_graph(dir.path());
            let [(first_name, first), (second_name, second)] = files;
            assert_eq!(text_of(&store, second).as_deref(), Some("edited"));
            store
                .save_tiddler("%41 renamed", fields([("text", "renamed")]))
                .unwrap();
            store.delete_tiddler(second).unwrap();
            assert_eq!(page_names(dir.path()), ["%2541 renamed.md", first_name]);
            assert!(!dir.path().join(PAGES_DIR).join(second_name).exists());

            let mut store = open_graph(dir.path());
            assert_eq!(text_of(&store, "%41 renamed").as_deref(), Some("renamed"));
            assert_eq!(text_of(&store, second), None);
            store.delete_tiddler(first).unwrap();
            store.delete_tiddler("%41 renamed").unwrap();
            assert_eq!(page_names(dir.path()), Vec::<String>::new());
        }
    }

    fn triple_lowbar_graph(root: &Path, config: &str) -> WikiStore {
        fs::create_dir_all(root.join("logseq")).unwrap();
        fs::create_dir_all(root.join(PAGES_DIR)).unwrap();
        fs::write(root.join("logseq").join("config.edn"), config).unwrap();
        open_graph(root)
    }

    const TRIPLE_LOWBAR: &str = "{:file/name-format :triple-lowbar}";

    #[test]
    fn triple_lowbar_pages_are_named_as_logseq_names_them_and_read_back() {
        let cases = [
            ("a/b", "a___b.md"),
            ("a/b/c", "a___b___c.md"),
            ("snake_case__x", "snake_case__x.md"),
            ("x___y", "x%5F%5F%5Fy.md"),
            ("p_/q", "p%5F___q.md"),
            ("p/_q", "p___%5Fq.md"),
            ("m_/_n", "m%5F___%5Fn.md"),
            ("100% 100%25", "100% 100%2525.md"),
            ("%%41", "%%2541.md"),
            ("C# \"<x>\"?*|\\", "C%23 %22%3Cx%3E%22%3F%2A%7C%5C.md"),
            ("T: a/b", "T%3A a___b.md"),
            (".env", "%2Eenv.md"),
            ("CON", "CON___.md"),
            ("LPT9", "LPT9___.md"),
            ("wait.", "wait.___.md"),
            ("é/ü", "é___ü.md"),
            // Logseq drops an empty namespace, so these keep an escaped slash.
            ("/lead", "%2Flead.md"),
            ("trail_/", "trail_%2F.md"),
            ("two//slashes", "two%2F%2Fslashes.md"),
            ("/etc.", "%2Fetc.___.md"),
        ];
        let dir = tempfile::tempdir().unwrap();
        let mut store = triple_lowbar_graph(dir.path(), TRIPLE_LOWBAR);
        for (title, _) in cases {
            store
                .save_tiddler(title, fields([("text", title)]))
                .unwrap();
        }

        let store = open_graph(dir.path());
        for (title, name) in cases {
            assert!(
                dir.path().join(PAGES_DIR).join(name).exists(),
                "{title} must be written to {name}, files: {:?}",
                page_names(dir.path())
            );
            assert_eq!(text_of(&store, title).as_deref(), Some(title));
        }
    }

    #[test]
    fn triple_lowbar_pages_from_logseq_and_older_tiddly_keep_title_and_file() {
        // File name and the title Logseq shows. `%2F` is from an older Tiddly or Logseq.
        let files = [
            ("a___b.md", "a/b"),
            ("c%2Fd.md", "c/d"),
            ("e____f.md", "e/_f"),
            ("CON___.md", "CON"),
            ("g___.md", "g"),
            ("%C3%A9%3F.md", "%C3%A9?"),
            ("___.md", "___"),
        ];
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join(PAGES_DIR)).unwrap();
        for (name, title) in files {
            fs::write(dir.path().join(PAGES_DIR).join(name), title).unwrap();
        }
        fs::create_dir_all(dir.path().join(JOURNALS_DIR)).unwrap();
        fs::write(dir.path().join(JOURNALS_DIR).join("j___k.md"), "j").unwrap();

        let mut store = triple_lowbar_graph(dir.path(), TRIPLE_LOWBAR);
        assert_eq!(text_of(&store, "j___k").as_deref(), Some("j"));
        for (_, title) in files {
            assert_eq!(text_of(&store, title).as_deref(), Some(title));
            store
                .save_tiddler(title, fields([("text", "edited")]))
                .unwrap();
        }
        let mut names = files.map(|(name, _)| name);
        names.sort();
        assert_eq!(page_names(dir.path()), names);
    }

    #[test]
    fn pages_keep_percent_names_without_the_triple_lowbar_setting() {
        for config in [
            "{}",
            ";; :file/name-format :triple-lowbar\n{}",
            "{:file/name-format :legacy ; :triple-lowbar\n}",
        ] {
            let dir = tempfile::tempdir().unwrap();
            fs::create_dir_all(dir.path().join(PAGES_DIR)).unwrap();
            fs::write(dir.path().join(PAGES_DIR).join("c___d.md"), "cd").unwrap();

            let mut store = triple_lowbar_graph(dir.path(), config);
            store.save_tiddler("a/b", fields([("text", "ab")])).unwrap();

            let store = open_graph(dir.path());
            assert_eq!(text_of(&store, "c___d").as_deref(), Some("cd"), "{config}");
            assert_eq!(text_of(&store, "a/b").as_deref(), Some("ab"), "{config}");
            assert!(dir.path().join(PAGES_DIR).join("a%2Fb.md").exists());
        }
    }

    #[test]
    fn triple_lowbar_counter_reads_back_as_part_of_the_title() {
        let dir = tempfile::tempdir().unwrap();
        triple_lowbar_graph(dir.path(), TRIPLE_LOWBAR);
        let pages = dir.path().join(PAGES_DIR);
        let long = "a".repeat(300);
        let long_namespaces = "é/".repeat(200);
        for title in ["notes__", "Wait.", "CON", "a/", &long, &long_namespaces] {
            let mut in_use = HashSet::new();
            in_use.insert(allocate_page_path(dir.path(), title, &Path::exists));
            for counter in 1..=11 {
                let path = allocate_page_path(dir.path(), title, &|path| in_use.contains(path));
                assert!(path.file_name().unwrap().len() <= 255, "{path:?}");
                let read = title_from_page_path(&pages, &path, &HashSet::new(), true);
                let kept = read.strip_suffix(&format!("_{counter}"));
                if title.len() < 200 {
                    assert_eq!(kept, Some(title), "{path:?}");
                } else {
                    assert!(kept.is_some_and(|kept| title.starts_with(kept)), "{path:?}");
                }
                assert!(in_use.insert(path));
            }
        }
    }
}
