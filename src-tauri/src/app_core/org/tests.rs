use super::*;

const ROAM: &str = include_str!("../../../tests/fixtures/org/roam.org");
const DENOTE: &str =
    include_str!("../../../tests/fixtures/org/20220610T043241--project-plan__work_planning.org");
const TIMESTAMPS: &str = include_str!("../../../tests/fixtures/org/timestamps.json");

fn slice(src: &str, range: &Range<usize>) -> String {
    src[range.clone()].to_string()
}

#[test]
fn timestamps_match_the_shared_fixture() {
    let cases: Vec<(String, Option<String>)> = serde_json::from_str(TIMESTAMPS).unwrap();
    for (input, expected) in cases {
        let parsed = Timestamp::parse(&input).map(|ts| ts.to_field());
        assert_eq!(parsed, expected, "input {input:?}");
    }
}

#[test]
fn timestamps_format_back_to_org() {
    let ts = Timestamp::parse("2026-12-20T09:00 +1w -2d").unwrap();
    assert_eq!(ts.to_org(true), "<2026-12-20 Sun 09:00 +1w -2d>");
    assert_eq!(
        Timestamp::parse("2026-12-01").unwrap().to_org(false),
        "[2026-12-01 Tue]"
    );
}

#[test]
fn todo_sequences_follow_org_rules() {
    let seq = TodoSequence::parse("TODO NEXT(n) WAIT(w@/!) | DONE(d!) CANCELLED(c@)");
    assert_eq!(seq.active, ["TODO", "NEXT", "WAIT"]);
    assert_eq!(seq.done, ["DONE", "CANCELLED"]);
    let seq = TodoSequence::parse("OPEN REVIEW CLOSED");
    assert_eq!(seq.active, ["OPEN", "REVIEW"]);
    assert_eq!(seq.done, ["CLOSED"]);
    assert_eq!(TodoSequence::default(), TodoSequence::parse("TODO | DONE"));
}

#[test]
fn parses_file_keywords_and_top_drawer() {
    let doc = parse(ROAM);
    assert_eq!(doc.keyword("TITLE").unwrap().value, "Gardening");
    assert_eq!(doc.keyword("filetags").unwrap().value, ":hobby:outdoors:");
    let title = doc.keyword("title").unwrap();
    assert_eq!(slice(ROAM, &title.line), "#+title: Gardening\n");
    assert_eq!(slice(ROAM, &title.value_range), "Gardening");

    let drawer = doc.drawer.as_ref().unwrap();
    assert_eq!(drawer.range.start, 0);
    assert!(slice(ROAM, &drawer.range).ends_with(":END:\n"));
    let id = drawer.get("id").unwrap();
    assert_eq!(id.value, "5b8c4a1e-2f3d-4c6b-9a7e-1d2c3b4a5f60");
    assert_eq!(slice(ROAM, &id.value_range), id.value);
    assert_eq!(
        drawer.get("CREATED").unwrap().value,
        "[2026-03-02 Mon 08:30]"
    );
}

#[test]
fn parses_headings_with_planning_and_drawers() {
    let doc = parse(ROAM);
    assert_eq!(doc.headings.len(), 3);
    let roses = &doc.headings[0];
    assert_eq!(roses.level, 1);
    assert_eq!(roses.todo.as_deref(), Some("TODO"));
    assert_eq!(roses.priority, Some('B'));
    assert_eq!(roses.title, "Prune the roses");
    assert_eq!(roses.tags, ["garden"]);
    let planning = roses.planning.as_ref().unwrap();
    let scheduled = planning.get(PlanningKind::Scheduled).unwrap();
    assert_eq!(
        slice(ROAM, &scheduled.range),
        "SCHEDULED: <2026-12-20 Sun 09:00 +1w>"
    );
    assert!(scheduled.active);
    assert_eq!(
        scheduled.ts.as_ref().unwrap().to_field(),
        "2026-12-20T09:00 +1w"
    );
    let drawer = roses.drawer.as_ref().unwrap();
    assert_eq!(
        drawer.get("ID").unwrap().value,
        "0c1d2e3f-4a5b-6c7d-8e9f-a0b1c2d3e4f5"
    );
    assert!(slice(ROAM, &roses.line).starts_with("* TODO [#B] Prune"));
    assert!(slice(ROAM, &(roses.line.start..roses.end)).ends_with("Use the sharp shears.\n"));

    let seeds = &doc.headings[1];
    assert_eq!(seeds.todo.as_deref(), Some("DONE"));
    let closed = seeds
        .planning
        .as_ref()
        .unwrap()
        .get(PlanningKind::Closed)
        .unwrap();
    assert!(!closed.active);
    assert_eq!(closed.ts.as_ref().unwrap().to_field(), "2026-12-01T10:15");
    assert_eq!(doc.headings[2].level, 2);
    assert_eq!(doc.headings[2].todo, None);
}

#[test]
fn uses_the_in_file_todo_sequence() {
    let doc = parse(DENOTE);
    assert_eq!(doc.todo.active, ["TODO", "NEXT", "WAIT"]);
    let todos: Vec<_> = doc
        .headings
        .iter()
        .map(|heading| heading.todo.clone())
        .collect();
    assert_eq!(
        todos,
        [
            Some("NEXT".into()),
            Some("WAIT".into()),
            Some("CANCELLED".into()),
            None
        ]
    );
    let outline = doc.headings[0].planning.as_ref().unwrap();
    assert_eq!(
        outline
            .get(PlanningKind::Deadline)
            .unwrap()
            .ts
            .as_ref()
            .unwrap()
            .to_field(),
        "2026-12-24 -2d"
    );
    assert_eq!(
        outline
            .get(PlanningKind::Scheduled)
            .unwrap()
            .ts
            .as_ref()
            .unwrap()
            .to_field(),
        "2026-12-21"
    );
    assert_eq!(doc.headings[1].tags, ["meeting"]);
    assert_eq!(doc.headings[1].title, "Review with team");
    let plain = doc.headings[3].planning.as_ref().unwrap();
    assert_eq!(
        plain
            .get(PlanningKind::Scheduled)
            .unwrap()
            .ts
            .as_ref()
            .unwrap()
            .to_field(),
        "2027-01-04T10:00 .+2d --1d"
    );
    // Keywords after the first heading (inside a block) are not file keywords.
    assert_eq!(doc.keyword("title").unwrap().value, "Project plan");
    assert_eq!(doc.keywords.len(), 5);
}

#[test]
fn unknown_words_are_not_todo_keywords() {
    let doc = parse("* NEXT thing\n* TODO real\n*not a heading\n");
    assert_eq!(doc.headings.len(), 2);
    assert_eq!(doc.headings[0].todo, None);
    assert_eq!(doc.headings[0].title, "NEXT thing");
    assert_eq!(doc.headings[1].todo.as_deref(), Some("TODO"));
}

#[test]
fn a_drawer_after_body_text_is_not_the_top_drawer() {
    let doc = parse("Some text\n:PROPERTIES:\n:ID: x\n:END:\n");
    assert!(doc.drawer.is_none());
    let doc = parse("# comment\n\n:PROPERTIES:\n:ID: x\n:END:\n#+title: T\n");
    assert_eq!(doc.drawer.unwrap().get("id").unwrap().value, "x");
}

#[test]
fn handles_crlf_line_endings() {
    let src = ROAM.replace('\n', "\r\n");
    let doc = parse(&src);
    assert_eq!(doc.newline, "\r\n");
    assert_eq!(doc.keyword("title").unwrap().value, "Gardening");
    assert_eq!(doc.headings[0].title, "Prune the roses");
    assert_eq!(doc.headings[0].tags, ["garden"]);
    let id = doc.drawer.as_ref().unwrap().get("ID").unwrap();
    assert_eq!(slice(&src, &id.value_range), id.value);
}
