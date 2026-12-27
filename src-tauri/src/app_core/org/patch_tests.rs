use super::*;
use crate::app_core::org::parse;

const ROAM: &str = include_str!("../../../tests/fixtures/org/roam.org");
const DENOTE: &str =
    include_str!("../../../tests/fixtures/org/20220610T043241--project-plan__work_planning.org");

/// Every fixture, also with CRLF endings and without a final newline.
fn sources() -> Vec<String> {
    let mut out = Vec::new();
    for src in [ROAM, DENOTE, "* TODO bare", "#+title: Only"] {
        out.push(src.to_string());
        out.push(src.replace('\n', "\r\n"));
        out.push(src.trim_end().to_string());
    }
    out
}

/// Whether `new` equals `old` with only the bytes in `target` replaced.
fn only_changed(old: &str, new: &str, target: &Range<usize>) -> bool {
    let tail = &old[target.end..];
    new.len() >= target.start + tail.len()
        && new.starts_with(&old[..target.start])
        && new.ends_with(tail)
}

/// Applies `edit` and checks it only touched `target`.
fn apply_within(src: &str, edit: Option<Edit>, target: Range<usize>) -> String {
    let out = edit.expect("an edit").apply(src);
    assert!(
        only_changed(src, &out, &target),
        "changed outside {target:?} in {src:?} -> {out:?}"
    );
    out
}

#[test]
fn keyword_patches_touch_only_their_line() {
    for src in sources() {
        let doc = parse(&src);
        if let Some(title) = doc.keyword("title") {
            let out = apply_within(
                &src,
                set_keyword(&src, &doc, "TITLE", Some("New name")),
                title.line.clone(),
            );
            assert_eq!(parse(&out).keyword("title").unwrap().value, "New name");
            let out = apply_within(
                &src,
                set_keyword(&src, &doc, "TITLE", None),
                title.line.clone(),
            );
            assert!(parse(&out).keyword("title").is_none());
            assert!(
                set_keyword(&src, &doc, "TITLE", Some(&title.value)).is_none(),
                "no-op is no edit"
            );
        }
        // Adding then removing an absent keyword restores the file byte for byte.
        let added = set_keyword(&src, &doc, "AUTHOR", Some("Ada"))
            .unwrap()
            .apply(&src);
        let added_doc = parse(&added);
        assert_eq!(added_doc.keyword("author").unwrap().value, "Ada");
        assert_eq!(
            set_keyword(&added, &added_doc, "AUTHOR", None)
                .unwrap()
                .apply(&added),
            src
        );
        assert_eq!(parse(&added).headings.len(), doc.headings.len());
    }
}

#[test]
fn new_keywords_follow_the_file_case_and_the_top_drawer() {
    let doc = parse(ROAM);
    let out = set_keyword(ROAM, &doc, "AUTHOR", Some("Ada"))
        .unwrap()
        .apply(ROAM);
    assert!(out.contains("#+filetags: :hobby:outdoors:\n#+author: Ada\n"));
    let src = ":PROPERTIES:\n:ID: x\n:END:\n* H\n";
    let out = set_keyword(src, &parse(src), "TITLE", Some("T"))
        .unwrap()
        .apply(src);
    assert_eq!(out, ":PROPERTIES:\n:ID: x\n:END:\n#+TITLE: T\n* H\n");
}

#[test]
fn drawer_patches_touch_only_their_line() {
    for src in sources() {
        let doc = parse(&src);
        let Some(drawer) = doc.drawer.as_ref() else {
            continue;
        };
        let id = drawer.get("ID").unwrap();
        let out = apply_within(
            &src,
            set_file_property(&src, &doc, "ID", Some("abc")),
            id.line.clone(),
        );
        assert!(out.contains(":ID:       abc"), "keeps the alignment: {out}");
        apply_within(
            &src,
            set_file_property(&src, &doc, "ID", None),
            id.line.clone(),
        );
        let out = apply_within(
            &src,
            set_file_property(&src, &doc, "SOURCE", Some("web")),
            drawer.end_line.clone(),
        );
        assert_eq!(
            parse(&out).drawer.unwrap().get("source").unwrap().value,
            "web"
        );
    }
}

#[test]
fn a_missing_top_drawer_is_created_at_the_start() {
    for src in sources() {
        let doc = parse(&src);
        if doc.drawer.is_some() {
            continue;
        }
        let added = set_file_property(&src, &doc, "ID", Some("u-1"))
            .unwrap()
            .apply(&src);
        let added_doc = parse(&added);
        assert_eq!(
            added_doc.drawer.as_ref().unwrap().get("id").unwrap().value,
            "u-1"
        );
        assert_eq!(added_doc.keywords.len(), doc.keywords.len());
        assert!(added.ends_with(&src));
    }
}

#[test]
fn heading_todo_and_priority_patches_touch_only_the_headline() {
    for src in sources() {
        let doc = parse(&src);
        for (index, heading) in doc.headings.iter().enumerate() {
            let line = heading.line.clone();
            let next = if heading.todo.as_deref() == Some("DONE") {
                "TODO"
            } else {
                "DONE"
            };
            let out = apply_within(&src, set_todo(heading, Some(next)), line.clone());
            assert_eq!(parse(&out).headings[index].todo.as_deref(), Some(next));
            assert_eq!(parse(&out).headings[index].title, heading.title);
            if heading.todo.is_some() {
                let out = apply_within(&src, set_todo(heading, None), line.clone());
                assert_eq!(parse(&out).headings[index].todo, None);
            }
            let out = apply_within(&src, set_priority(heading, Some('A')), line.clone());
            assert_eq!(parse(&out).headings[index].priority, Some('A'));
            assert_eq!(parse(&out).headings[index].title, heading.title);
            assert_eq!(parse(&out).headings[index].tags, heading.tags);
        }
    }
}

#[test]
fn planning_patches_stay_on_the_planning_line() {
    let ts = Timestamp::parse("2026-12-27T09:00 +1w").unwrap();
    for src in sources() {
        let doc = parse(&src);
        for (index, heading) in doc.headings.iter().enumerate() {
            let target = match &heading.planning {
                Some(planning) => planning.line.clone(),
                None => heading.line.end..heading.line.end,
            };
            let out = apply_within(
                &src,
                set_planning(&src, heading, PlanningKind::Scheduled, Some(&ts)),
                target.clone(),
            );
            let reparsed = parse(&out);
            let entry = reparsed.headings[index]
                .planning
                .as_ref()
                .unwrap()
                .get(PlanningKind::Scheduled)
                .unwrap();
            assert_eq!(entry.ts.as_ref().unwrap(), &ts);
            assert_eq!(
                reparsed.headings[index].drawer.is_some(),
                heading.drawer.is_some()
            );
            // Setting then clearing a planning entry the heading lacked restores the file.
            if heading
                .planning
                .as_ref()
                .and_then(|planning| planning.get(PlanningKind::Deadline))
                .is_none()
            {
                let added = set_planning(&src, heading, PlanningKind::Deadline, Some(&ts))
                    .unwrap()
                    .apply(&src);
                let added_doc = parse(&added);
                let removed = set_planning(
                    &added,
                    &added_doc.headings[index],
                    PlanningKind::Deadline,
                    None,
                );
                assert_eq!(removed.unwrap().apply(&added), src);
            }
        }
    }
}

#[test]
fn closing_a_heading_keeps_inactive_brackets() {
    let doc = parse(ROAM);
    let ts = Timestamp::parse("2026-12-18T10:00").unwrap();
    let out = set_planning(ROAM, &doc.headings[0], PlanningKind::Closed, Some(&ts))
        .unwrap()
        .apply(ROAM);
    assert!(
        out.contains("SCHEDULED: <2026-12-20 Sun 09:00 +1w> CLOSED: [2026-12-18 Fri 10:00]\n"),
        "{out}"
    );
}

#[test]
fn heading_property_patches_stay_in_the_heading_drawer() {
    for src in sources() {
        let doc = parse(&src);
        for (index, heading) in doc.headings.iter().enumerate() {
            let target = match &heading.drawer {
                Some(drawer) => drawer.range.clone(),
                None => {
                    let at = heading
                        .planning
                        .as_ref()
                        .map_or(heading.line.end, |planning| planning.line.end);
                    at..at
                }
            };
            let edit =
                set_heading_property(&src, heading, "LAST_REPEAT", Some("[2026-12-18 Fri 10:00]"));
            let out = apply_within(&src, edit, target);
            let reparsed = parse(&out);
            let drawer = reparsed.headings[index].drawer.as_ref().unwrap();
            assert_eq!(
                drawer.get("LAST_REPEAT").unwrap().value,
                "[2026-12-18 Fri 10:00]"
            );
            assert_eq!(
                reparsed.headings[index].planning.is_some(),
                heading.planning.is_some()
            );
            assert_eq!(reparsed.headings.len(), doc.headings.len());
        }
    }
}

#[test]
fn new_top_lines_go_after_an_emacs_cookie_line() {
    const COOKIE: &str = "# -*- mode: org -*-";
    for bom in ["", "\u{feff}"] {
        for tail in ["\nText\n", "\r\nText\r\n", ""] {
            let src = format!("{bom}{COOKIE}{tail}");
            let doc = parse(&src);
            for edit in [
                add_date(&src, &doc, "[2026-12-26 Sat]"),
                set_keyword(&src, &doc, "TITLE", Some("T")),
                set_file_property(&src, &doc, "ID", Some("u-1")),
            ] {
                let out = edit.expect("an edit").apply(&src);
                assert!(out.starts_with(&format!("{bom}{COOKIE}")), "{out:?}");
            }
            let out = set_file_property(&src, &doc, "ID", Some("u-1"))
                .unwrap()
                .apply(&src);
            let drawer = parse(&out).drawer.expect("a drawer");
            assert_eq!(drawer.get("ID").unwrap().value, "u-1", "{out:?}");
        }
    }
}

#[test]
fn a_cookie_on_a_headline_or_in_text_is_not_skipped() {
    for src in ["* Head -*- x -*-\n", "Text -*- x -*-\n", "# one -*- only\n"] {
        let out = set_file_property(src, &parse(src), "ID", Some("u-1"))
            .unwrap()
            .apply(src);
        assert!(out.starts_with(":PROPERTIES:\n"), "{out:?}");
    }
}
