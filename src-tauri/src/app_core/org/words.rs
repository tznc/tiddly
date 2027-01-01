//! The words of Org text, for previews.

use std::{collections::HashSet, sync::LazyLock};

use regex_lite::Regex;

use super::{split_tags, stars};

fn regex(pattern: &str) -> Regex {
    Regex::new(pattern).expect("valid pattern")
}

fn is_drawer_end(line: &str) -> bool {
    line.trim().eq_ignore_ascii_case(":END:")
}

/// Removes `*bold*` and its like. As in Org, a mark touches a non-space inside, and a space,
/// punctuation or the line's end outside.
fn strip_emphasis(line: &str) -> String {
    let chars: Vec<char> = line.chars().collect();
    let pre = |c: char| c.is_whitespace() || "({'\"-".contains(c);
    let post = |c: &char| c.is_whitespace() || "-.,:;!?'\")}[".contains(*c);
    let mut out = String::new();
    let mut at = 0;
    while at < chars.len() {
        let mark = chars[at];
        let opens = "*/_=~+".contains(mark)
            && (at == 0 || pre(chars[at - 1]))
            && chars.get(at + 1).is_some_and(|c| !c.is_whitespace());
        let close = opens
            .then(|| {
                (at + 2..chars.len().min(at + 302)).find(|&end| {
                    chars[end] == mark
                        && !chars[end - 1].is_whitespace()
                        && chars.get(end + 1).is_none_or(post)
                })
            })
            .flatten();
        match close {
            Some(end) => {
                out.extend(&chars[at + 1..end]);
                at = end + 1;
            }
            None => {
                out.push(mark);
                at += 1;
            }
        }
    }
    out
}

/// The words of Org text on one line, without the marks. `states` is the wiki's own TODO
/// keywords. The same rules as `orgSnippet` in `src/wiki/plugins/lib/snippet.ts`.
pub(crate) fn org_words(text: &str, states: &str) -> String {
    static LINK: LazyLock<Regex> =
        LazyLock::new(|| regex(r"\[\[([^\[\]]*)\](?:\[([^\[\]]*)\])?\]"));
    static COOKIE: LazyLock<Regex> = LazyLock::new(|| regex(r"\[(?:\d*/\d*|\d*%)\]"));
    static STATES: LazyLock<Regex> = LazyLock::new(|| regex(r"(?i)^\s*#\+(?:SEQ_|TYP_)?TODO:(.*)"));
    static OTHER: LazyLock<Regex> = LazyLock::new(|| {
        regex(r"^(?::[\w@%+-]+:(?:\s|$)|#(?:\+|\s|$)|(?:SCHEDULED|DEADLINE|CLOSED|CLOCK):)")
    });
    static MARKER: LazyLock<Regex> =
        LazyLock::new(|| regex(r"^(?:[-+*]|\d+[.)])(?:\s+|$)(?:\[[ xX-]\](?:\s+|$))?"));

    let lines: Vec<&str> = text.lines().collect();
    let in_file = lines
        .iter()
        .filter_map(|line| Some(STATES.captures(line)?.get(1)?.as_str()));
    let todo: HashSet<&str> = ["TODO DONE", states]
        .into_iter()
        .chain(in_file)
        .flat_map(str::split_whitespace)
        .map(|word| word.split('(').next().unwrap_or_default())
        .filter(|word| *word != "|")
        .collect();

    let mut words = Vec::new();
    let mut in_block = false;
    // No drawer that opens before this line has an end.
    let mut no_end_before = 0;
    let mut at = 0;
    while at < lines.len() {
        let raw = lines[at];
        at += 1;
        let mut line = raw.trim();
        if let Some(level) = stars(raw) {
            in_block = false;
            line = raw[level..].trim();
            let first = line.split(char::is_whitespace).next().unwrap_or_default();
            if todo.contains(first) {
                line = line[first.len()..].trim();
            }
            if let [b'[', b'#', priority, b']', ..] = line.as_bytes() {
                if priority.is_ascii_alphanumeric() {
                    line = &line[4..];
                }
            }
            line = split_tags(line).0;
        } else if line.to_ascii_lowercase().starts_with("#+begin_")
            || line.to_ascii_lowercase().starts_with("#+end_")
        {
            in_block = line.as_bytes()[2].eq_ignore_ascii_case(&b'b');
            continue;
        } else if !in_block {
            let drawer = line
                .strip_prefix(':')
                .and_then(|rest| rest.strip_suffix(':'))
                .filter(|name| !name.is_empty() && !name.eq_ignore_ascii_case("END"))
                .filter(|name| {
                    name.chars()
                        .all(|c| c.is_alphanumeric() || "_-".contains(c))
                });
            if let Some(name) = drawer.filter(|_| at > no_end_before) {
                let end = lines[at..]
                    .iter()
                    .position(|line| is_drawer_end(line) || stars(line).is_some())
                    .map_or(lines.len(), |found| at + found);
                let closed = lines.get(end).is_some_and(|line| is_drawer_end(line));
                if !closed {
                    no_end_before = end;
                }
                // Without an end it is text to Org, but these two hold no words, as when a
                // preview cuts one.
                if closed || ["PROPERTIES", "LOGBOOK"].contains(&&*name.to_ascii_uppercase()) {
                    at = if closed { end + 1 } else { end };
                    continue;
                }
            }
            // Properties and drawer marks left alone, keywords, comments, planning and clocks.
            if OTHER.is_match(line) {
                continue;
            }
            if line == ":" || line.starts_with(": ") {
                line = line[1..].trim_start();
            }
            line = MARKER.find(line).map_or(line, |found| &line[found.end()..]);
        }
        words.push(if in_block {
            line.to_string()
        } else {
            let line = LINK.replace_all(line, |found: &regex_lite::Captures| {
                let label = found.get(2).map_or("", |label| label.as_str());
                if label.is_empty() {
                    found[1].to_string()
                } else {
                    label.to_string()
                }
            });
            // Twice, for one mark inside another.
            strip_emphasis(&strip_emphasis(&COOKIE.replace_all(&line, "")))
        });
    }
    let words = words.join(" ");
    words.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The cases are shared with `orgSnippet` in `src/wiki/plugins/lib/snippet.ts`.
#[cfg(test)]
mod tests {
    use super::org_words;

    #[test]
    fn previews_show_words_not_marks() {
        let cases: serde_json::Value = serde_json::from_str(include_str!(
            "../../../tests/fixtures/org/preview-cases.json"
        ))
        .unwrap();
        for case in cases.as_array().unwrap() {
            let field = |key: &str| case[key].as_str().unwrap_or_default();
            assert_eq!(
                org_words(field("text"), field("config")),
                field("words"),
                "{}",
                field("name")
            );
        }
    }

    #[test]
    fn hostile_text_is_read_in_linear_time() {
        for piece in ["*a ", ":a:\n", "[[", " \t", "#+begin_x\n"] {
            let started = std::time::Instant::now();
            org_words(&piece.repeat(100_000), "");
            assert!(started.elapsed().as_secs() < 5, "{piece}");
        }
    }
}
