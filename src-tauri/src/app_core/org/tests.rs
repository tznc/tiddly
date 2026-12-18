use super::*;

const TIMESTAMPS: &str = include_str!("../../../tests/fixtures/org/timestamps.json");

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
    assert_eq!(Timestamp::parse("2026-12-01").unwrap().to_org(false), "[2026-12-01 Tue]");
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
