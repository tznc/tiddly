//! Outlook.com and Microsoft 365 calendars, through Microsoft Graph.

use std::collections::{BTreeMap, BTreeSet};

use serde_json::{json, Value};
use tauri::Url;

use super::api::Api;
use super::event::{to_utc, EventData};
use super::ms_event::{as_sent, changed, event_from, new_event};
use super::sides::*;

const GRAPH: &str = "https://graph.microsoft.com/v1.0";
/// Without `ImmutableId`, an event gets a new id when it moves.
const PREFER: (&str, &str) = (
    "Prefer",
    "outlook.timezone=\"UTC\", outlook.body-content-type=\"text\", IdType=\"ImmutableId\"",
);
const FIELDS: &str = "$select=id,type,iCalUId,subject,body,location,start,end,isAllDay,\
    isCancelled,showAs,recurrence,originalStartTimeZone,transactionId";

fn unreadable() -> RemoteError {
    RemoteError::Failed("The calendar service sent an unreadable reply.".into())
}

fn url(segments: &[&str]) -> String {
    let mut url = Url::parse(GRAPH).expect("the address is valid");
    if let Ok(mut path) = url.path_segments_mut() {
        path.extend(segments);
    }
    url.to_string()
}

/// Every item of a list, over all its pages.
fn list(api: &Api, mut url: String) -> Result<Vec<Value>, RemoteError> {
    let mut items = Vec::new();
    loop {
        let mut page = api.call("GET", &url, &[PREFER], None)?;
        let Value::Array(more) = page["value"].take() else {
            return Err(unreadable());
        };
        items.extend(more);
        let Some(next) = page["@odata.nextLink"].as_str() else {
            return Ok(items);
        };
        // The token goes with the request.
        if !next.starts_with("https://graph.microsoft.com/") {
            return Err(unreadable());
        }
        url = next.to_string();
    }
}

pub(crate) fn calendars(api: &Api) -> Result<Vec<RemoteCalendar>, RemoteError> {
    let first = url(&["me", "calendars"]) + "?$select=id,name,canEdit&$top=100";
    let calendar = |item: Value| {
        Some(RemoteCalendar {
            id: item["id"].as_str()?.to_string(),
            name: item["name"].as_str().unwrap_or_default().to_string(),
            writable: item["canEdit"].as_bool().unwrap_or_default(),
        })
    };
    Ok(list(api, first)?.into_iter().filter_map(calendar).collect())
}

/// The address that names the signed-in account.
pub(crate) fn account_label(api: &Api) -> Result<String, RemoteError> {
    let me = url(&["me"]) + "?$select=mail,userPrincipalName";
    let me = api.call("GET", &me, &[], None)?;
    let label = me["mail"].as_str().or(me["userPrincipalName"].as_str());
    label.map(str::to_string).ok_or_else(unreadable)
}

/// One calendar of the signed-in account.
pub(crate) struct MicrosoftCalendar {
    pub api: Api,
    pub calendar: String,
    /// Single events that ended before this instant are not imported.
    pub since: String,
}

impl MicrosoftCalendar {
    fn events_url(&self) -> String {
        url(&["me", "calendars", &self.calendar, "events"])
    }

    fn event_url(&self, id: &str) -> String {
        url(&["me", "calendars", &self.calendar, "events", id])
    }

    /// The docs do not promise that Graph honours `If-Match` on an event, so this looks first.
    fn unchanged(&self, id: &str, etag: &str) -> Result<Value, RemoteError> {
        let url = self.event_url(id) + "?$select=isOnlineMeeting";
        let now = self.api.call("GET", &url, &[PREFER], None)?;
        if now["@odata.etag"] == etag {
            Ok(now)
        } else {
            Err(RemoteError::Conflict)
        }
    }

    fn all(&self) -> Result<Vec<Value>, RemoteError> {
        list(
            &self.api,
            format!("{}?{FIELDS}&$top=100", self.events_url()),
        )
    }
}

impl Remote for MicrosoftCalendar {
    /// Graph has no delta for series masters, so this lists the whole calendar each time.
    fn changes(
        &self,
        _cursor: Option<&str>,
        known: &BTreeMap<String, String>,
    ) -> Result<Changes, RemoteError> {
        let since = to_utc(&self.since).unwrap_or_default();
        let (mut changes, mut all_ids) = (Vec::new(), BTreeSet::new());
        for value in self.all()? {
            let id = value["id"].as_str().ok_or_else(unreadable)?;
            all_ids.insert(id.to_string());
            let etag = value["@odata.etag"].as_str();
            if value["type"] == "occurrence"
                || value["type"] == "exception"
                || known.get(id).map(String::as_str) == etag
            {
                continue;
            }
            let Some(event) = event_from(&value) else {
                continue;
            };
            let when = &event.data.when;
            if !known.contains_key(id) && when.rrule.is_empty() && when.end < since {
                continue;
            }
            changes.push(Change::Saved(Box::new(event)));
        }
        Ok(Changes {
            changes,
            cursor: None,
            all_ids: Some(all_ids),
        })
    }

    fn get(&self, id: &str) -> Result<Option<RemoteEvent>, RemoteError> {
        let url = format!("{}?{FIELDS}", self.event_url(id));
        match self.api.call("GET", &url, &[PREFER], None) {
            Ok(value) => event_from(&value).map(Some).ok_or_else(unreadable),
            Err(RemoteError::Gone) => Ok(None),
            Err(error) => Err(error),
        }
    }

    fn create(&self, key: &str, event: &EventData) -> Result<RemoteEvent, RemoteError> {
        let body = new_event(key, event)?;
        let reply = self
            .api
            .call("POST", &self.events_url(), &[PREFER], Some(&body));
        let value = match reply {
            Ok(value) => value,
            // The docs do not say what a repeated transactionId gets, so look for the first event.
            Err(error @ (RemoteError::Conflict | RemoteError::Rejected(_))) => {
                let made = self.all()?.into_iter().find(|v| v["transactionId"] == key);
                made.ok_or(error)?
            }
            Err(error) => return Err(error),
        };
        let saved = event_from(&value).ok_or_else(unreadable)?;
        Ok(as_sent(saved, event))
    }

    fn update(
        &self,
        id: &str,
        etag: &str,
        before: &EventData,
        after: &EventData,
    ) -> Result<RemoteEvent, RemoteError> {
        let patch = changed(before, after)?;
        let url = self.event_url(id);
        if patch == json!({}) {
            let saved = self.get(id)?.ok_or(RemoteError::Gone)?;
            return Ok(as_sent(saved, after));
        }
        let online = self.unchanged(id, etag)?["isOnlineMeeting"] == true;
        if online && patch.get("body").is_some() {
            return Err(RemoteError::Rejected(
                "The text of an online meeting holds its join link. Change it in Outlook.".into(),
            ));
        }
        let headers = [PREFER, ("If-Match", etag)];
        let value = self.api.call("PATCH", &url, &headers, Some(&patch))?;
        let saved = event_from(&value).ok_or_else(unreadable)?;
        Ok(as_sent(saved, after))
    }

    fn delete(&self, id: &str, etag: &str) -> Result<(), RemoteError> {
        self.unchanged(id, etag)?;
        let headers = [PREFER, ("If-Match", etag)];
        self.api
            .call("DELETE", &self.event_url(id), &headers, None)?;
        Ok(())
    }
}
