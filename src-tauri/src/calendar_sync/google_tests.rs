use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use serde_json::{json, Value};

use super::api::{Access, Api};
use super::api_tests::Script;
use super::event::EventData;
use super::google::*;
use super::sides::{Change, Remote, RemoteError};

struct Signed;

impl Access for Signed {
    fn header(&self, _: Option<&str>) -> Result<String, RemoteError> {
        Ok("Bearer a".into())
    }
}

fn api(replies: &[(u16, Value)]) -> (Api, Arc<Script>) {
    let http = Script::new(replies);
    (Api::new(http.clone(), Arc::new(Signed)), http)
}

fn google(replies: &[(u16, Value)]) -> (GoogleCalendar, Arc<Script>) {
    let (api, http) = api(replies);
    let calendar = GoogleCalendar::new(api, "a#b@x.test", "2026-01-01T00:00:00Z");
    (calendar, http)
}

fn url(http: &Script, index: usize) -> String {
    http.sent.lock().unwrap()[index].url.clone()
}

fn body(http: &Script, index: usize) -> Value {
    serde_json::from_slice(&http.sent.lock().unwrap()[index].body).unwrap()
}

const EVENTS: &str = "https://www.googleapis.com/calendar/v3/calendars/a%23b@x.test/events";

fn standup() -> Value {
    json!({
        "id": "e1", "etag": "\"1\"", "iCalUID": "e1@google.com", "status": "tentative",
        "summary": "Standup", "description": "<b>Hi</b>\r\n", "location": "Room",
        "start": {"dateTime": "2026-03-02T09:00:00+01:00", "timeZone": "Europe/Berlin"},
        "end": {"dateTime": "2026-03-02T09:15:00+01:00", "timeZone": "Europe/Berlin"},
        "recurrence": ["EXDATE:20260309T080000Z", "RRULE:FREQ=WEEKLY"],
    })
}

fn data() -> EventData {
    serde_json::from_value(json!({
        "title": "Standup", "location": "Room", "description": "<b>Hi</b>", "status": "TENTATIVE",
        "when": {"start": "2026-03-02T08:00:00Z", "end": "2026-03-02T08:15:00Z",
            "all_day": false, "time_zone": "Europe/Berlin", "rrule": "FREQ=WEEKLY"},
    }))
    .unwrap()
}

fn holiday() -> EventData {
    serde_json::from_value(json!({
        "title": "Holiday", "location": "", "description": "", "status": "",
        "when": {"start": "2026-05-01", "end": "2026-05-02",
            "all_day": true, "time_zone": "", "rrule": ""},
    }))
    .unwrap()
}

#[test]
fn every_page_is_listed_and_single_changed_occurrences_are_left_out() {
    let (calendar, http) = google(&[
        (200, json!({"items": [standup()], "nextPageToken": "p2"})),
        (
            200,
            json!({"nextSyncToken": "s1", "items": [
                {"id": "e1_x", "recurringEventId": "e1", "status": "cancelled"},
                {"id": "e2", "status": "cancelled"},
            ]}),
        ),
    ]);
    let found = calendar.changes(None, &BTreeMap::new()).unwrap();
    assert_eq!(found.cursor.as_deref(), Some("s1"));
    let ids = ["e1".into(), "e2".into()];
    assert_eq!(found.all_ids, Some(ids.into()));
    assert_eq!(found.changes.len(), 2);
    assert!(matches!(&found.changes[0], Change::Saved(e)
        if e.data == data() && e.uid == "e1@google.com" && e.etag == "\"1\""));
    assert_eq!(found.changes[1], Change::Gone("e2".into()));
    let first = format!(
        "{EVENTS}?singleEvents=false&showDeleted=true&eventTypes=default&eventTypes=fromGmail"
    );
    let since = "timeMin=2026-01-01T00%3A00%3A00Z";
    assert_eq!(url(&http, 0), format!("{first}&{since}"));
    assert!(url(&http, 1).ends_with("&pageToken=p2"));
}

#[test]
fn an_expired_token_lists_the_whole_calendar_again() {
    let (calendar, http) = google(&[
        (200, json!({"items": [], "nextSyncToken": "s2"})),
        (410, json!({})),
        (200, json!({"items": [], "nextSyncToken": "s3"})),
    ]);
    let found = calendar.changes(Some("s1"), &BTreeMap::new()).unwrap();
    assert_eq!(found.all_ids, None);
    assert!(url(&http, 0).ends_with("&syncToken=s1"));
    assert!(!url(&http, 0).contains("timeMin"));
    let found = calendar.changes(Some("s2"), &BTreeMap::new()).unwrap();
    assert_eq!(found.all_ids, Some(BTreeSet::new()));
    assert_eq!(found.cursor.as_deref(), Some("s3"));
}

#[test]
fn what_is_sent_for_a_new_event_comes_back_the_same() {
    for event in [data(), holiday()] {
        let (calendar, http) = google(&[(200, json!({}))]);
        calendar.create("0af9", &event).unwrap_err();
        assert_eq!(url(&http, 0), format!("{EVENTS}?sendUpdates=none"));
        let mut reply = body(&http, 0);
        assert_eq!(reply["id"], "0af9");
        reply["etag"] = json!("1");
        let (calendar, _) = google(&[(200, reply)]);
        assert_eq!(calendar.get("0af9").unwrap().unwrap().data, event);
    }
}

#[test]
fn a_key_that_was_used_gives_its_event_and_a_deleted_one_gets_a_new_id() {
    let (key, taken) = ("a".repeat(64), (409, json!({})));
    let (calendar, _) = google(&[taken.clone(), (200, standup())]);
    assert_eq!(calendar.create(&key, &data()).unwrap().id, "e1");

    let gone = (200, json!({"id": key, "status": "cancelled"}));
    let mut second = standup();
    second["id"] = json!(format!("{key}0"));
    let (calendar, http) = google(&[taken, gone, (200, second.clone())]);
    let made = calendar.create(&key, &data()).unwrap();
    assert_eq!(body(&http, 2)["id"], second["id"]);
    assert_eq!(made.key, Some(key));
}

#[test]
fn an_update_sends_only_what_differs_and_a_new_rule_keeps_the_excluded_dates() {
    let mut after = data();
    (after.title, after.status) = ("Sync".into(), String::new());
    let (calendar, http) = google(&[(200, standup())]);
    calendar.update("e1", "\"1\"", &data(), &after).unwrap();
    let sent = json!({"summary": "Sync", "status": "confirmed"});
    assert_eq!(body(&http, 0), sent);
    assert_eq!(url(&http, 0), format!("{EVENTS}/e1?sendUpdates=none"));
    assert_eq!(http.header(0, "If-Match").unwrap(), "\"1\"");

    after.when.rrule = "FREQ=DAILY".into();
    let (calendar, http) = google(&[(200, standup()), (200, standup())]);
    calendar.update("e1", "1", &data(), &after).unwrap();
    let lines = json!(["EXDATE:20260309T080000Z", "RRULE:FREQ=DAILY"]);
    assert_eq!(body(&http, 1)["recurrence"], lines);

    let (calendar, http) = google(&[(200, standup())]);
    calendar.update("e1", "1", &data(), &holiday()).unwrap();
    let start = json!({"date": "2026-05-01", "dateTime": null, "timeZone": null});
    assert_eq!(body(&http, 0)["start"], start);
    assert_eq!(body(&http, 0)["recurrence"], Value::Null);

    // Google would delete a cancelled event.
    (after.when, after.status) = (data().when, "CANCELLED".into());
    let refused = calendar.update("e1", "1", &data(), &after);
    assert!(matches!(refused, Err(RemoteError::Rejected(_))));
}

#[test]
fn only_a_deleted_event_reads_as_missing_and_a_delete_says_when_it_was_already_gone() {
    // The round asks for each linked event that a full list left out, such as an old one.
    let cancelled = (200, json!({"id": "e1", "status": "cancelled"}));
    let gone = (410, json!({}));
    let (calendar, http) = google(&[cancelled, gone.clone(), (204, Value::Null), gone]);
    assert_eq!(calendar.get("e1").unwrap(), None);
    assert_eq!(calendar.get("e1").unwrap(), None);
    calendar.delete("e1", "7").unwrap();
    assert_eq!(http.header(2, "If-Match").unwrap(), "7");
    assert_eq!(url(&http, 2), format!("{EVENTS}/e1?sendUpdates=none"));
    assert_eq!(calendar.delete("e1", "7"), Err(RemoteError::Gone));
}

#[test]
fn calendars_say_which_can_be_written_and_the_primary_one_names_the_account() {
    let mine = json!({"id": "me@x.test", "summary": "Me", "accessRole": "owner"});
    let theirs = json!({"id": "h", "summaryOverride": "Holidays", "accessRole": "reader"});
    let (api, _) = api(&[
        (200, json!({"nextPageToken": "2", "items": [mine]})),
        (200, json!({"items": [theirs]})),
        (200, json!({"id": "me@x.test"})),
    ]);
    let found = calendars(&api).unwrap();
    let found = found.iter().map(|c| (&*c.id, &*c.name, c.writable));
    let expected = [("me@x.test", "Me", true), ("h", "Holidays", false)];
    assert!(found.eq(expected));
    assert_eq!(account(&api).unwrap(), "me@x.test");
}
