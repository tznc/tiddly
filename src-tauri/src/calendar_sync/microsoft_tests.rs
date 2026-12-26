use std::collections::BTreeMap;
use std::sync::Arc;

use serde_json::{json, Value};

use super::api::{Access, Api};
use super::api_tests::Script;
use super::microsoft::*;
use super::ms_event_tests::{graph, tea};
use super::sides::*;

struct Signed;

impl Access for Signed {
    fn header(&self, _: Option<&str>) -> Result<String, RemoteError> {
        Ok("Bearer a".into())
    }
}

fn calendar(http: &Arc<Script>) -> MicrosoftCalendar {
    MicrosoftCalendar {
        api: Api::new(http.clone(), Arc::new(Signed)),
        calendar: "cal/1".into(),
        since: "2026-01-01T00:00:00+01:00".into(),
    }
}

fn body(http: &Script, index: usize) -> Value {
    serde_json::from_slice(&http.sent.lock().unwrap()[index].body).unwrap()
}

fn sent(http: &Script, index: usize) -> (&'static str, String) {
    let sent = http.sent.lock().unwrap();
    (sent[index].method, sent[index].url.clone())
}

#[test]
fn the_calendars_of_every_page_are_listed() {
    let next = "https://graph.microsoft.com/v1.0/me/calendars?$skip=1";
    let http = Script::new(&[
        (
            200,
            json!({"value": [{"id": "a", "name": "Home", "canEdit": true}],
                "@odata.nextLink": next}),
        ),
        (200, json!({"value": [{"id": "b", "name": "Holidays"}]})),
        (200, json!({"mail": null, "userPrincipalName": "a@b.test"})),
    ]);
    let api = Api::new(http.clone(), Arc::new(Signed));
    let found = calendars(&api).unwrap();
    let writable: Vec<_> = found.iter().map(|c| (c.id.as_str(), c.writable)).collect();
    assert_eq!(writable, [("a", true), ("b", false)]);
    assert_eq!(sent(&http, 1).1, next);
    assert_eq!(account_label(&api).unwrap(), "a@b.test");
}

#[test]
fn a_next_page_on_another_host_is_not_followed() {
    let page = json!({"value": [], "@odata.nextLink": "https://graph.microsoft.com.evil.test/"});
    let http = Script::new(&[(200, page)]);
    let found = calendar(&http).changes(None, &BTreeMap::new());
    assert!(matches!(found, Err(RemoteError::Failed(_))));
    assert_eq!(http.sent.lock().unwrap().len(), 1);
}

#[test]
fn a_list_gives_what_changed_and_every_id() {
    let old = json!({"start": {"dateTime": "2025-12-31T08:00:00"},
        "end": {"dateTime": "2025-12-31T09:00:00"}});
    let mut series = old.clone();
    series["type"] = json!("seriesMaster");
    series["recurrence"] = json!({"pattern": {"type": "daily", "interval": 1},
        "range": {"type": "noEnd", "startDate": "2025-12-31"}});
    let http = Script::new(&[(
        200,
        json!({"value": [
            graph("same", json!({})),
            graph("new", json!({})),
            graph("old", old.clone()),
            graph("linked", old),
            graph("series", series),
            graph("one-of-it", json!({"type": "exception"})),
        ]}),
    )]);
    let known = BTreeMap::from([
        ("same".to_string(), "W/1".to_string()),
        ("linked".to_string(), "W/0".to_string()),
    ]);
    let found = calendar(&http).changes(None, &known).unwrap();
    let id = |change: &Change| match change {
        Change::Saved(event) => event.id.clone(),
        Change::Gone(id) => id.clone(),
    };
    let ids: Vec<_> = found.changes.iter().map(id).collect();
    assert_eq!(ids, ["new", "linked", "series"]);
    assert_eq!(found.all_ids.unwrap().len(), 6);
    assert!(sent(&http, 0).1.contains("/calendars/cal%2F1/events?"));
    let prefer = http.header(0, "Prefer").unwrap();
    assert!(prefer.contains("ImmutableId"), "{prefer}");
}

#[test]
fn a_repeated_create_finds_the_event_of_the_first() {
    let conflict = json!({"error": {"message": "Duplicate"}});
    let list = json!({"value": [graph("e1", json!({"transactionId": "key"}))]});
    let http = Script::new(&[(409, conflict.clone()), (200, list)]);
    assert_eq!(calendar(&http).create("key", &tea()).unwrap().id, "e1");

    let http = Script::new(&[(400, conflict), (200, json!({"value": []}))]);
    let refused = calendar(&http).create("key", &tea());
    assert_eq!(refused, Err(RemoteError::Rejected("Duplicate".into())));
}

fn now(etag: &str) -> (u16, Value) {
    (200, json!({"@odata.etag": etag}))
}

#[test]
fn a_write_checks_first_that_the_event_is_the_one_last_seen() {
    let http = Script::new(&[
        now("W/1"),
        (200, graph("e1", json!({"subject": "Coffee"}))),
        now("W/2"),
        now("W/2"),
    ]);
    let mut after = tea();
    after.title = "Coffee".into();
    let remote = calendar(&http);
    let saved = remote.update("e1", "W/1", &tea(), &after).unwrap();
    assert_eq!(saved.data, after);
    assert_eq!(sent(&http, 1).0, "PATCH");
    assert_eq!(body(&http, 1), json!({"subject": "Coffee"}));
    assert_eq!(http.header(1, "If-Match").unwrap(), "W/1");

    let stale = remote.update("e1", "W/1", &tea(), &after);
    assert_eq!(stale, Err(RemoteError::Conflict));
    assert_eq!(remote.delete("e1", "W/1"), Err(RemoteError::Conflict));
    assert_eq!(http.sent.lock().unwrap().len(), 4);
}

#[test]
fn a_change_graph_cannot_store_only_reads_the_event() {
    let http = Script::new(&[(200, graph("e1", json!({})))]);
    let mut after = tea();
    after.status = "CANCELLED".into();
    let saved = calendar(&http).update("e1", "W/1", &tea(), &after);
    assert_eq!(saved.unwrap().data, after);
    assert_eq!(sent(&http, 0).0, "GET");
}

#[test]
fn the_text_of_an_online_meeting_is_left_alone() {
    let http = Script::new(&[(200, json!({"@odata.etag": "W/1", "isOnlineMeeting": true}))]);
    let mut after = tea();
    after.description = "Agenda".into();
    let refused = calendar(&http).update("e1", "W/1", &tea(), &after);
    assert!(matches!(refused, Err(RemoteError::Rejected(_))));
    assert_eq!(http.sent.lock().unwrap().len(), 1);
}

#[test]
fn a_deleted_event_is_gone_and_an_unsupported_rule_is_refused() {
    let http = Script::new(&[
        now("W/1"),
        (204, Value::Null),
        (404, json!({})),
        (404, json!({})),
    ]);
    let remote = calendar(&http);
    remote.delete("e1", "W/1").unwrap();
    assert_eq!(sent(&http, 1).0, "DELETE");
    assert_eq!(http.header(1, "If-Match").unwrap(), "W/1");
    assert_eq!(remote.delete("e1", "W/1"), Err(RemoteError::Gone));
    assert_eq!(remote.get("e1"), Ok(None));

    let mut event = tea();
    event.when.rrule = "FREQ=HOURLY".into();
    let refused = remote.create("key", &event);
    assert!(matches!(refused, Err(RemoteError::Rejected(_))));
    assert_eq!(http.sent.lock().unwrap().len(), 4);
}
