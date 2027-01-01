use std::collections::BTreeMap;

use uuid::Uuid;

use super::change::*;
use crate::TwFields;

fn device(n: u128) -> Uuid {
    Uuid::from_u128(n)
}

fn fields(pairs: &[(&str, &str)]) -> TwFields {
    pairs
        .iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
}

#[test]
fn hlc_orders_by_wall_then_counter_then_device() {
    let a = Hlc {
        wall_ms: 1,
        counter: 9,
        device: device(9),
    };
    let b = Hlc {
        wall_ms: 2,
        counter: 0,
        device: device(0),
    };
    let c = Hlc {
        wall_ms: 2,
        counter: 1,
        device: device(0),
    };
    let d = Hlc {
        wall_ms: 2,
        counter: 1,
        device: device(1),
    };
    assert!(a < b && b < c && c < d);
}

#[test]
fn clock_ticks_monotonically_even_if_wall_clock_goes_back() {
    let mut clock = HlcClock::new(device(1));
    let t1 = clock.now(100);
    let t2 = clock.now(100);
    let t3 = clock.now(50);
    let t4 = clock.now(200);
    assert!(t1 < t2 && t2 < t3 && t3 < t4);
    assert_eq!((t2.wall_ms, t2.counter), (100, 1));
    assert_eq!((t4.wall_ms, t4.counter), (200, 0));
}

#[test]
fn clock_moves_past_observed_remote_time() {
    let mut clock = HlcClock::new(device(1));
    clock.now(100);
    let remote = Hlc {
        wall_ms: 500,
        counter: 3,
        device: device(2),
    };
    clock.observe(remote, 100);
    let next = clock.now(100);
    assert!(next > remote);
    assert_eq!((next.wall_ms, next.counter), (500, 5));
}

#[test]
fn diff_of_new_tiddler_lists_all_synced_fields() {
    let new = fields(&[
        ("title", "A"),
        ("text", "hi"),
        ("tags", "x"),
        ("revision", "3"),
        ("bag", "default"),
    ]);
    let expected: BTreeMap<_, _> = [
        ("tags".to_string(), Some("x".to_string())),
        ("text".to_string(), Some("hi".to_string())),
    ]
    .into();
    assert_eq!(diff_fields(None, &new), expected);
}

#[test]
fn diff_lists_changed_and_removed_fields_only() {
    let old = fields(&[
        ("title", "A"),
        ("text", "hi"),
        ("tags", "x"),
        ("caption", "c"),
        ("revision", "1"),
    ]);
    let new = fields(&[
        ("title", "A"),
        ("text", "hello"),
        ("tags", "x"),
        ("revision", "2"),
    ]);
    let expected: BTreeMap<_, _> = [
        ("caption".to_string(), None),
        ("text".to_string(), Some("hello".to_string())),
    ]
    .into();
    assert_eq!(diff_fields(Some(&old), &new), expected);
}

#[test]
fn the_place_of_an_org_file_stays_on_this_device() {
    let old = fields(&[("org-path", "Trip.org")]);
    let new = fields(&[("org-path", "sub/Trip.org")]);
    assert!(diff_fields(Some(&old), &new).is_empty());
}

#[test]
fn per_device_and_draft_tiddlers_are_not_synced() {
    for title in [
        "$:/StoryList",
        "$:/HistoryList",
        "$:/state/sidebar",
        "$:/temp/search",
        "$:/status/UserName",
    ] {
        assert!(!is_synced(title, &fields(&[])), "{title} should not sync");
    }
    assert!(!is_synced("Note 2", &fields(&[("draft.of", "Note")])));
    assert!(is_synced("Note", &fields(&[])));
    assert!(is_synced("Draft of 'Note'", &fields(&[("text", "a note")])));
    assert!(is_synced("$:/SiteTitle", &fields(&[])));
    assert!(
        is_synced("$:/config/tiddly-excalidraw/library", &fields(&[])),
        "the drawing library syncs"
    );
}

#[test]
fn change_round_trips_through_bytes() {
    let change = Change {
        title: "Note".into(),
        hlc: Hlc {
            wall_ms: 7,
            counter: 1,
            device: device(3),
        },
        op: Op::Put {
            fields: [
                ("text".to_string(), Some("hi".to_string())),
                ("caption".to_string(), None),
            ]
            .into(),
            text: None,
            asset: None,
            text_asset: None,
            entries: Default::default(),
        },
    };
    assert_eq!(Change::from_bytes(&change.to_bytes()).unwrap(), change);
    let delete = Change {
        op: Op::Delete,
        ..change
    };
    assert_eq!(Change::from_bytes(&delete.to_bytes()).unwrap(), delete);
    assert!(Change::from_bytes(b"not json").is_err());
}

#[test]
fn text_updates_round_trip_and_payloads_without_one_still_parse() {
    let change = Change {
        title: "A".into(),
        hlc: Hlc {
            wall_ms: 1,
            counter: 0,
            device: device(1),
        },
        op: Op::Put {
            fields: BTreeMap::new(),
            text: Some(vec![0, 1, 2, 255]),
            asset: None,
            text_asset: None,
            entries: Default::default(),
        },
    };
    let bytes = change.to_bytes();
    assert!(String::from_utf8_lossy(&bytes).contains("\"text\":\"AAEC/w==\""));
    assert_eq!(Change::from_bytes(&bytes).unwrap(), change);

    let without = br#"{"title":"A","hlc":{"wall_ms":1,"counter":0,"device":"00000000-0000-0000-0000-000000000001"},"op":{"kind":"put","fields":{}}}"#;
    let Op::Put { text, .. } = Change::from_bytes(without).unwrap().op else {
        panic!("expected a put");
    };
    assert_eq!(text, None);
}

#[test]
fn base64_content_types_have_binary_text() {
    let typed = |t: &str| -> TwFields { [("type".to_string(), t.to_string())].into() };
    assert!(has_binary_text(&typed("image/png")));
    assert!(has_binary_text(&typed("application/pdf")));
    assert!(
        !has_binary_text(&typed("image/svg+xml")),
        "SVG is stored as text"
    );
    assert!(!has_binary_text(&typed("text/vnd.tiddlywiki")));
    assert!(!has_binary_text(&TwFields::new()));
}

#[test]
fn a_put_with_a_field_this_version_does_not_know_still_parses() {
    // Older versions read `text_asset` this way: the change applies, without the moved text.
    let json = br#"{"title":"D","hlc":{"wall_ms":1,"counter":0,"device":"00000000-0000-0000-0000-000000000001"},
        "op":{"kind":"put","fields":{"tags":"x"},"future_field":{"object":"w/0","bytes":1}}}"#;
    let change: Change = serde_json::from_slice(json).unwrap();
    assert!(
        matches!(change.op, Op::Put { ref fields, .. } if fields.get("tags") == Some(&Some("x".to_string())))
    );
}

#[test]
fn a_full_counter_moves_the_clock_on_a_millisecond() {
    let full = Hlc {
        wall_ms: 10,
        counter: u32::MAX,
        device: device(2),
    };
    let mut clock = HlcClock::new(device(1));
    clock.observe(full, 0);
    assert!(clock.last() > full);
    let observed = clock.last();
    assert!(clock.now(5) > observed);
}
