//! Google Calendar, API version 3.

use std::collections::{BTreeMap, BTreeSet};

use serde_json::{json, Value};
use tauri::Url;

use super::api::Api;
use super::event::{to_utc, EventData, When};
use super::sides::*;
use super::zone::zone_or_local;

const BASE: &str = "https://www.googleapis.com/calendar/v3";
/// A key is hex, which Google accepts as an id.
const KEY_LENGTH: usize = 64;
const CANCELLED: &str = "Google deletes a cancelled event. Delete the note instead.";

fn url(path: &[&str], query: &[(&str, &str)]) -> String {
    let mut url = Url::parse(BASE).expect("a valid address");
    if let Ok(mut segments) = url.path_segments_mut() {
        segments.extend(path);
    }
    if !query.is_empty() {
        url.query_pairs_mut().extend_pairs(query);
    }
    url.into()
}

/// The items of every page, and the token for the next sync.
type Listed = (Vec<Value>, Option<String>);

fn list(api: &Api, path: &[&str], query: &[(&str, &str)]) -> Result<Listed, RemoteError> {
    let mut items = Vec::new();
    let mut page: Option<String> = None;
    loop {
        let mut query = query.to_vec();
        query.extend(page.as_deref().map(|token| ("pageToken", token)));
        let mut reply = api.call("GET", &url(path, &query), &[], None)?;
        if let Value::Array(found) = reply["items"].take() {
            items.extend(found);
        }
        page = reply["nextPageToken"].as_str().map(String::from);
        if page.is_none() {
            return Ok((items, reply["nextSyncToken"].as_str().map(String::from)));
        }
    }
}

fn string(value: &Value) -> String {
    value.as_str().unwrap_or_default().to_string()
}

pub(crate) fn calendars(api: &Api) -> Result<Vec<RemoteCalendar>, RemoteError> {
    let path = ["users", "me", "calendarList"];
    let (items, _) = list(api, &path, &[("maxResults", "250")])?;
    let calendar = |item: &Value| RemoteCalendar {
        id: string(&item["id"]),
        name: string(item.get("summaryOverride").unwrap_or(&item["summary"])),
        writable: matches!(item["accessRole"].as_str(), Some("owner" | "writer")),
    };
    Ok(items.iter().map(calendar).collect())
}

/// The account's email address, which is the id of its primary calendar.
pub(crate) fn account(api: &Api) -> Result<String, RemoteError> {
    let path = url(&["users", "me", "calendarList", "primary"], &[]);
    Ok(string(&api.call("GET", &path, &[], None)?["id"]))
}

/// `None` for a deleted event, and for one without a readable start.
fn event(item: &Value) -> Option<RemoteEvent> {
    if item["status"] == "cancelled" {
        return None;
    }
    let (start, end) = (&item["start"], &item["end"]);
    let all_day = start["date"].is_string();
    let time = |value: &Value| match all_day {
        true => value["date"].as_str().map(String::from),
        false => to_utc(value["dateTime"].as_str()?),
    };
    let zone = if all_day { "" } else { "timeZone" };
    let rrule = item["recurrence"]
        .as_array()
        .into_iter()
        .flatten()
        .find_map(|line| line.as_str()?.strip_prefix("RRULE:"));
    let data = EventData {
        title: string(&item["summary"]),
        when: When {
            start: time(start)?,
            end: time(end)?,
            all_day,
            time_zone: string(&start[zone]),
            rrule: rrule.unwrap_or_default().to_string(),
        },
        location: string(&item["location"]),
        description: string(&item["description"]),
        // Confirmed is what a note without a status means.
        status: string(&item["status"])
            .replace("confirmed", "")
            .to_uppercase(),
    };
    let id = string(&item["id"]);
    Some(RemoteEvent {
        // `create` makes an id from the key, with zeros after it when the first is taken.
        key: id.get(..KEY_LENGTH).map(String::from),
        id,
        etag: string(&item["etag"]),
        uid: string(&item["iCalUID"]),
        data: data.tidy(),
    })
}

fn time(when: &When, value: &str) -> Value {
    // Google expands a repeating event in this zone.
    let zone = (!when.rrule.is_empty()).then(|| zone_or_local(&when.time_zone).name());
    match when.all_day {
        true => json!({"date": value, "dateTime": null, "timeZone": zone}),
        false => json!({"date": null, "dateTime": value, "timeZone": zone}),
    }
}

/// The fields of `after` that differ from `before`. `lines` is the event's `recurrence`.
fn patch(before: &EventData, after: &EventData, lines: &Value) -> Result<Value, RemoteError> {
    let mut body = json!({});
    let mut set = |name: &str, value: Value| body[name] = value;
    for (name, old, new) in [
        ("summary", &before.title, &after.title),
        ("location", &before.location, &after.location),
        ("description", &before.description, &after.description),
    ] {
        if old != new {
            set(name, json!(new));
        }
    }
    if before.status != after.status {
        let status = match after.status.to_ascii_uppercase().as_str() {
            "CANCELLED" => return Err(RemoteError::Rejected(CANCELLED.into())),
            "TENTATIVE" => "tentative",
            _ => "confirmed",
        };
        set("status", json!(status));
    }
    let (old, new) = (&before.when, &after.when);
    if old != new {
        set("start", time(new, &new.start));
        set("end", time(new, &new.end));
    }
    let new_form = old.all_day != new.all_day;
    if old.rrule != new.rrule || (new_form && !new.rrule.is_empty()) {
        // Excluded and added dates have the form of the start, so they cannot outlive it.
        let lines = lines.as_array().into_iter().flatten();
        let kept = lines
            .filter(|line| !new_form && !line.as_str().unwrap_or_default().starts_with("RRULE:"));
        let mut all: Vec<Value> = kept.cloned().collect();
        all.push(json!(format!("RRULE:{}", new.rrule)));
        let none = new.rrule.is_empty();
        set("recurrence", if none { Value::Null } else { json!(all) });
    }
    Ok(body)
}

pub(crate) struct GoogleCalendar {
    api: Api,
    id: String,
    /// A full list leaves out events that ended before this RFC 3339 instant.
    since: String,
}

impl GoogleCalendar {
    pub(crate) fn new(api: Api, id: &str, since: &str) -> Self {
        let (id, since) = (id.into(), since.into());
        Self { api, id, since }
    }

    /// `sendUpdates=none`: guests get no mail about what a sync changes.
    fn call(
        &self,
        method: &'static str,
        id: Option<&str>,
        etag: Option<&str>,
        body: Option<Value>,
    ) -> Result<Value, RemoteError> {
        let mut path = vec!["calendars", &self.id, "events"];
        path.extend(id);
        let headers: Vec<(&str, &str)> = etag.map(|etag| ("If-Match", etag)).into_iter().collect();
        let query: &[_] = if method == "GET" {
            &[]
        } else {
            &[("sendUpdates", "none")]
        };
        let url = url(&path, query);
        self.api.call(method, &url, &headers, body.as_ref())
    }
}

fn saved(item: &Value) -> Result<RemoteEvent, RemoteError> {
    event(item).ok_or_else(|| RemoteError::Failed("Google sent an event without a time.".into()))
}

impl Remote for GoogleCalendar {
    fn changes(
        &self,
        cursor: Option<&str>,
        _known: &BTreeMap<String, String>,
    ) -> Result<Changes, RemoteError> {
        let mut query = vec![
            ("singleEvents", "false"),
            ("showDeleted", "true"),
            // Leaves out working locations, focus time and birthdays.
            ("eventTypes", "default"),
            ("eventTypes", "fromGmail"),
        ];
        query.push(match cursor {
            Some(token) => ("syncToken", token),
            None => ("timeMin", &self.since),
        });
        let (items, next) = match list(&self.api, &["calendars", &self.id, "events"], &query) {
            // The token expired.
            Err(RemoteError::Gone) if cursor.is_some() => return self.changes(None, _known),
            found => found?,
        };
        let mut all = BTreeSet::new();
        let mut changes = Vec::new();
        // A changed single occurrence has no note of its own.
        for item in items.iter().filter(|i| i.get("recurringEventId").is_none()) {
            let id = string(&item["id"]);
            all.insert(id.clone());
            if item["status"] == "cancelled" {
                changes.push(Change::Gone(id));
            } else if let Some(found) = event(item) {
                changes.push(Change::Saved(Box::new(found)));
            }
        }
        Ok(Changes {
            changes,
            cursor: next,
            // The round asks for each known event that is not here before it counts as deleted.
            all_ids: cursor.is_none().then_some(all),
        })
    }

    fn get(&self, id: &str) -> Result<Option<RemoteEvent>, RemoteError> {
        match self.call("GET", Some(id), None, None) {
            Err(RemoteError::Gone) => Ok(None),
            Ok(item) if item["status"] == "cancelled" => Ok(None),
            item => saved(&item?).map(Some),
        }
    }

    fn create(&self, key: &str, new: &EventData) -> Result<RemoteEvent, RemoteError> {
        let mut body = patch(&EventData::default(), new, &Value::Null)?;
        // Google keeps the id of a deleted event, so a note that comes back needs another.
        for attempt in 0..10 {
            let id = format!("{key}{}", "0".repeat(attempt));
            body["id"] = json!(id);
            match self.call("POST", None, None, Some(body.clone())) {
                Err(RemoteError::Conflict) => {
                    let existing = self.call("GET", Some(&id), None, None)?;
                    if existing["status"] != "cancelled" {
                        return saved(&existing);
                    }
                }
                reply => return saved(&reply?),
            }
        }
        Err(RemoteError::Rejected("Google refused every id.".into()))
    }

    fn update(
        &self,
        id: &str,
        etag: &str,
        before: &EventData,
        after: &EventData,
    ) -> Result<RemoteEvent, RemoteError> {
        let (old, new) = (&before.when.rrule, &after.when.rrule);
        let lines = match old != new && !old.is_empty() && !new.is_empty() {
            true => self.call("GET", Some(id), None, None)?["recurrence"].take(),
            false => Value::Null,
        };
        let body = patch(before, after, &lines)?;
        saved(&self.call("PATCH", Some(id), Some(etag), Some(body))?)
    }

    fn delete(&self, id: &str, etag: &str) -> Result<(), RemoteError> {
        self.call("DELETE", Some(id), Some(etag), None).map(drop)
    }
}
