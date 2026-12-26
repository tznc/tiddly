//! iCloud calendars over CalDAV (RFC 4791), signed in with an app-specific password.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use base64::Engine;
use chrono::{DateTime, Utc};
use quick_xml::escape::escape;
use quick_xml::events::{BytesStart, Event};
use quick_xml::name::{Namespace, ResolveResult};
use quick_xml::NsReader;
use tauri::Url;

use super::api::Access;
use super::event::EventData;
use super::sides::*;
use super::{ics_edit, ics_read};
use crate::sync::http::{Http, HttpRequest, HttpResponse, MAX_BODY_BYTES};

pub(crate) const ICLOUD: &str = "https://caldav.icloud.com";
/// Events asked for in one `calendar-multiget`.
const BATCH: usize = 50;
const NAMESPACES: &str = r#"xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav" xmlns:S="http://calendarserver.org/ns/""#;

pub(crate) struct BasicAccess {
    header: String,
}

impl BasicAccess {
    pub(crate) fn new(email: &str, password: &str) -> Self {
        let pair = base64::engine::general_purpose::STANDARD.encode(format!("{email}:{password}"));
        Self {
            header: format!("Basic {pair}"),
        }
    }
}

impl Access for BasicAccess {
    fn header(&self, refused: Option<&str>) -> Result<String, RemoteError> {
        // A password cannot be renewed.
        match refused {
            Some(_) => Err(RemoteError::SignedOut),
            None => Ok(self.header.clone()),
        }
    }
}

/// An element with its namespace and local name as `{namespace}name`.
#[derive(Default)]
struct Element {
    name: String,
    component: String,
    text: String,
    children: Vec<Element>,
}

impl Element {
    fn all<'a>(&'a self, name: &'a str) -> impl Iterator<Item = &'a Element> {
        self.children.iter().filter(move |child| child.name == name)
    }

    fn child(&self, name: &str) -> Option<&Element> {
        self.children.iter().find(|child| child.name == name)
    }
}

fn element(namespace: ResolveResult<'_>, start: &BytesStart<'_>) -> Element {
    let namespace = match namespace {
        ResolveResult::Bound(Namespace(bytes)) => String::from_utf8_lossy(bytes).into_owned(),
        _ => String::new(),
    };
    let local = String::from_utf8_lossy(start.local_name().as_ref()).into_owned();
    let component = start.try_get_attribute("name").ok().flatten();
    Element {
        name: format!("{{{namespace}}}{local}"),
        component: component.map_or_else(String::new, |a| {
            String::from_utf8_lossy(&a.value).into_owned()
        }),
        ..Element::default()
    }
}

/// The document as a tree. Only the built-in entities are expanded, never those of a DTD.
fn parse(xml: &[u8]) -> Option<Element> {
    let mut reader = NsReader::from_reader(xml);
    let mut stack = vec![Element::default()];
    let mut buffer = Vec::new();
    loop {
        let (namespace, event) = reader.read_resolved_event_into(&mut buffer).ok()?;
        match event {
            Event::Start(start) if stack.len() < 32 => stack.push(element(namespace, &start)),
            Event::Start(_) => return None,
            Event::Empty(start) => {
                let child = element(namespace, &start);
                stack.last_mut()?.children.push(child);
            }
            Event::End(_) => {
                let child = stack.pop()?;
                stack.last_mut()?.children.push(child);
            }
            Event::Text(t) => stack.last_mut()?.text.push_str(&t.xml10_content().ok()?),
            Event::CData(t) => stack.last_mut()?.text.push_str(&t.xml10_content().ok()?),
            Event::GeneralRef(reference) => {
                let found = match reference.resolve_char_ref().ok()? {
                    Some(c) => c,
                    None => match reference.decode().ok()?.as_ref() {
                        "amp" => '&',
                        "lt" => '<',
                        "gt" => '>',
                        "quot" => '"',
                        "apos" => '\'',
                        _ => return None,
                    },
                };
                stack.last_mut()?.text.push(found);
            }
            Event::Eof => return stack.pop().filter(|_| stack.is_empty()),
            _ => {}
        }
        buffer.clear();
    }
}

/// Each `response` of a multistatus: its address, and the properties that were found.
fn responses(root: &Element) -> Vec<(&str, Vec<&Element>)> {
    let status = root.child("{DAV:}multistatus");
    let responses = status.into_iter().flat_map(|s| s.all("{DAV:}response"));
    responses
        .filter_map(|response| {
            let href = response.child("{DAV:}href")?.text.trim();
            let found = response.all("{DAV:}propstat").filter(|propstat| {
                let status = propstat.child("{DAV:}status");
                status.is_some_and(|s| s.text.contains(" 200"))
            });
            let properties = found
                .filter_map(|propstat| propstat.child("{DAV:}prop"))
                .flat_map(|prop| &prop.children)
                .collect();
            Some((href, properties))
        })
        .collect()
}

fn named<'a>(properties: &[&'a Element], name: &str) -> Option<&'a Element> {
    properties.iter().copied().find(|p| p.name == name)
}

fn problem(status: u16) -> RemoteError {
    let message = format!("The calendar service answered {status}.");
    match status {
        401 => RemoteError::SignedOut,
        404 | 410 => RemoteError::Gone,
        409 | 412 => RemoteError::Conflict,
        429 => RemoteError::Failed(message),
        400..=499 => RemoteError::Rejected(message),
        _ => RemoteError::Failed(message),
    }
}

struct Dav {
    http: Arc<dyn Http>,
    access: Arc<dyn Access>,
    server: Url,
}

impl Dav {
    fn new(
        http: Arc<dyn Http>,
        access: Arc<dyn Access>,
        server: &str,
    ) -> Result<Self, RemoteError> {
        let server = Url::parse(server).map_err(|e| RemoteError::Failed(e.to_string()))?;
        Ok(Self {
            http,
            access,
            server,
        })
    }

    /// The password goes to the server itself, and over https to hosts of its domain: iCloud
    /// moves each account to a host like `p42-caldav.icloud.com`. The server is a constant, so
    /// its last two labels are the domain.
    fn trusts(&self, url: &Url) -> bool {
        if url.origin() == self.server.origin() {
            return true;
        }
        let (Some(host), Some(own)) = (url.domain(), self.server.domain()) else {
            return false;
        };
        let labels: Vec<&str> = own.split('.').collect();
        let domain = labels[labels.len().saturating_sub(2)..].join(".");
        url.scheme() == "https"
            && self.server.scheme() == "https"
            && url.port_or_known_default() == self.server.port_or_known_default()
            && (host == own || host.ends_with(&format!(".{domain}")))
    }

    fn join(&self, base: &Url, href: &str) -> Result<Url, RemoteError> {
        let url = base.join(href).ok().filter(|url| self.trusts(url));
        url.ok_or_else(|| {
            RemoteError::Failed("The calendar service points to another server.".into())
        })
    }

    fn send(
        &self,
        method: &'static str,
        url: &Url,
        headers: &[(&str, &str)],
        body: String,
    ) -> Result<HttpResponse, RemoteError> {
        let url = self.join(url, "")?;
        let authorization = self.access.header(None)?;
        let mut all = vec![("Authorization".to_string(), authorization.clone())];
        all.extend(headers.iter().map(|(n, v)| (n.to_string(), v.to_string())));
        let request = HttpRequest {
            method,
            url: url.to_string(),
            headers: all,
            body: body.into_bytes(),
        };
        let reply = self
            .http
            .send(request, MAX_BODY_BYTES)
            .map_err(RemoteError::Failed)?;
        if reply.status == 401 {
            self.access.header(Some(&authorization))?;
            return Err(RemoteError::SignedOut);
        }
        Ok(reply)
    }

    fn multistatus(
        &self,
        method: &'static str,
        url: &Url,
        depth: &str,
        body: String,
    ) -> Result<Element, RemoteError> {
        let headers = [
            ("Depth", depth),
            ("Content-Type", "application/xml; charset=utf-8"),
        ];
        let reply = self.send(method, url, &headers, body)?;
        if reply.status != 207 {
            return Err(problem(reply.status));
        }
        parse(&reply.body).ok_or_else(|| {
            RemoteError::Failed("The calendar service sent an unreadable reply.".into())
        })
    }

    fn propfind(&self, url: &Url, depth: &str, properties: &str) -> Result<Element, RemoteError> {
        let body = format!("<D:propfind {NAMESPACES}><D:prop>{properties}</D:prop></D:propfind>");
        self.multistatus("PROPFIND", url, depth, body)
    }

    /// The address that the property `name` of `url` holds.
    fn follow(&self, url: &Url, name: &str, asked: &str) -> Result<Url, RemoteError> {
        let reply = self.propfind(url, "0", asked)?;
        let href = responses(&reply)
            .iter()
            .find_map(|(_, found)| named(found, name)?.child("{DAV:}href"))
            .map(|href| href.text.trim().to_string());
        let missing = || RemoteError::Failed("The account has no calendars.".into());
        self.join(url, &href.ok_or_else(missing)?)
    }
}

fn writable(privileges: &Element) -> bool {
    let granted = privileges.all("{DAV:}privilege").flat_map(|p| &p.children);
    let writes = ["{DAV:}all", "{DAV:}write", "{DAV:}write-content"];
    granted
        .into_iter()
        .any(|p| writes.contains(&p.name.as_str()))
}

/// The account's calendars that hold events.
pub(crate) fn calendars(
    http: Arc<dyn Http>,
    access: Arc<dyn Access>,
    server: &str,
) -> Result<Vec<RemoteCalendar>, RemoteError> {
    let dav = Dav::new(http, access, server)?;
    let principal = dav.follow(
        &dav.server,
        "{DAV:}current-user-principal",
        "<D:current-user-principal/>",
    )?;
    let home = dav.follow(
        &principal,
        "{urn:ietf:params:xml:ns:caldav}calendar-home-set",
        "<C:calendar-home-set/>",
    )?;
    let asked = "<D:resourcetype/><D:displayname/><D:current-user-privilege-set/>\
                 <C:supported-calendar-component-set/>";
    let reply = dav.propfind(&home, "1", asked)?;
    let mut calendars = Vec::new();
    for (href, found) in responses(&reply) {
        let calendar = named(&found, "{DAV:}resourcetype")
            .is_some_and(|t| t.child("{urn:ietf:params:xml:ns:caldav}calendar").is_some());
        // Without the list, a calendar takes every kind of component.
        let set = "{urn:ietf:params:xml:ns:caldav}supported-calendar-component-set";
        let events = named(&found, set)
            .is_none_or(|set| set.children.iter().any(|c| c.component == "VEVENT"));
        if !calendar || !events {
            continue;
        }
        let url = dav.join(&home, href)?;
        let name = named(&found, "{DAV:}displayname").map(|n| n.text.trim());
        calendars.push(RemoteCalendar {
            name: name.filter(|n| !n.is_empty()).unwrap_or(href).to_string(),
            id: url.to_string(),
            writable: named(&found, "{DAV:}current-user-privilege-set").is_some_and(writable),
        });
    }
    Ok(calendars)
}

/// A path with one spelling: servers differ in which characters they percent-encode.
fn canonical(path: &str) -> String {
    let segment = |segment: &str| {
        let mut bytes = Vec::new();
        let mut rest = segment.as_bytes();
        while let Some((&byte, after)) = rest.split_first() {
            let hex = after.get(..2).and_then(|h| std::str::from_utf8(h).ok());
            match hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
                Some(decoded) if byte == b'%' => {
                    bytes.push(decoded);
                    rest = &after[2..];
                }
                _ => {
                    bytes.push(byte);
                    rest = after;
                }
            }
        }
        let plain = |b: &u8| b.is_ascii_alphanumeric() || b"-._~!$&'()*+,;=:@".contains(b);
        bytes
            .iter()
            .map(|b| match plain(b) {
                true => char::from(*b).to_string(),
                false => format!("%{b:02X}"),
            })
            .collect::<String>()
    };
    path.split('/').map(segment).collect::<Vec<_>>().join("/")
}

/// One calendar. An event's id is the path of its file.
pub(crate) struct CalDavCalendar {
    dav: Dav,
    url: Url,
    /// The first import leaves out events that ended before this.
    since: DateTime<Utc>,
}

impl CalDavCalendar {
    pub(crate) fn new(
        http: Arc<dyn Http>,
        access: Arc<dyn Access>,
        url: &str,
        since: DateTime<Utc>,
    ) -> Result<Self, RemoteError> {
        let dav = Dav::new(http, access, url)?;
        let mut url = dav.server.clone();
        if !url.path().ends_with('/') {
            url.set_path(&format!("{}/", url.path()));
        }
        Ok(Self { dav, url, since })
    }

    fn id(&self, href: &str) -> Result<String, RemoteError> {
        Ok(canonical(self.dav.join(&self.url, href)?.path()))
    }

    fn at(&self, id: &str) -> Result<Url, RemoteError> {
        self.dav.join(&self.url, id)
    }

    fn report(&self, body: String) -> Result<Element, RemoteError> {
        self.dav.multistatus("REPORT", &self.url, "1", body)
    }

    /// The etag of each event, or of each that ends after `since`.
    fn list(&self, since: Option<DateTime<Utc>>) -> Result<BTreeMap<String, String>, RemoteError> {
        let range = since.map_or_else(String::new, |since| {
            format!(
                r#"<C:time-range start="{}"/>"#,
                since.format("%Y%m%dT%H%M%SZ")
            )
        });
        let body = format!(
            "<C:calendar-query {NAMESPACES}><D:prop><D:getetag/></D:prop><C:filter>\
             <C:comp-filter name=\"VCALENDAR\"><C:comp-filter name=\"VEVENT\">{range}\
             </C:comp-filter></C:comp-filter></C:filter></C:calendar-query>"
        );
        let reply = self.report(body)?;
        let mut etags = BTreeMap::new();
        for (href, found) in responses(&reply) {
            if let Some(etag) = named(&found, "{DAV:}getetag") {
                etags.insert(self.id(href)?, etag.text.trim().to_string());
            }
        }
        Ok(etags)
    }

    /// The events at `ids` that still exist and can be read.
    fn fetch(&self, ids: &[String]) -> Result<Vec<RemoteEvent>, RemoteError> {
        let hrefs: String = ids
            .iter()
            .map(|id| format!("<D:href>{}</D:href>", escape(id.as_str())))
            .collect();
        let body = format!(
            "<C:calendar-multiget {NAMESPACES}><D:prop><D:getetag/><C:calendar-data/></D:prop>\
             {hrefs}</C:calendar-multiget>"
        );
        let reply = self.report(body)?;
        let mut events = Vec::new();
        for (href, found) in responses(&reply) {
            let etag = named(&found, "{DAV:}getetag");
            let data = named(&found, "{urn:ietf:params:xml:ns:caldav}calendar-data");
            let (Some(etag), Some(data)) = (etag, data) else {
                continue;
            };
            if let Some((uid, event)) = ics_read::read(&data.text) {
                events.push(RemoteEvent {
                    id: self.id(href)?,
                    etag: etag.text.trim().to_string(),
                    // `create` makes the uid from its key.
                    key: Some(uid.clone()),
                    uid,
                    data: event,
                });
            }
        }
        Ok(events)
    }

    fn put(&self, id: &str, condition: (&str, &str), ics: String) -> Result<u16, RemoteError> {
        let headers = [condition, ("Content-Type", "text/calendar; charset=utf-8")];
        Ok(self.dav.send("PUT", &self.at(id)?, &headers, ics)?.status)
    }
}

impl Remote for CalDavCalendar {
    fn changes(
        &self,
        cursor: Option<&str>,
        known: &BTreeMap<String, String>,
    ) -> Result<Changes, RemoteError> {
        // Read before the list, so that a change during the list shows in the next round.
        let asked = "<S:getctag/><D:sync-token/>";
        let reply = self.dav.propfind(&self.url, "0", asked)?;
        let found = responses(&reply).into_iter().next().unwrap_or_default().1;
        let tag = named(&found, "{http://calendarserver.org/ns/}getctag")
            .or_else(|| named(&found, "{DAV:}sync-token"))
            .map(|tag| tag.text.trim().to_string());
        if tag.is_some() && tag.as_deref() == cursor {
            return Ok(Changes {
                cursor: tag,
                ..Changes::default()
            });
        }
        let recent = self.list(Some(self.since))?;
        // With linked events, list every file: an old event is not a deleted one.
        let all = match known.is_empty() {
            true => recent.clone(),
            false => self.list(None)?,
        };
        let wanted: Vec<String> = all
            .iter()
            .filter(|(id, etag)| match known.get(*id) {
                Some(known) => known != *etag,
                None => recent.contains_key(*id),
            })
            .map(|(id, _)| id.clone())
            .collect();
        let mut changes = Vec::new();
        for batch in wanted.chunks(BATCH) {
            let events = self.fetch(batch)?.into_iter();
            changes.extend(events.map(|event| Change::Saved(Box::new(event))));
        }
        Ok(Changes {
            changes,
            cursor: tag,
            all_ids: Some(all.into_keys().collect::<BTreeSet<_>>()),
        })
    }

    fn get(&self, id: &str) -> Result<Option<RemoteEvent>, RemoteError> {
        Ok(self.fetch(&[id.to_string()])?.pop())
    }

    fn create(&self, key: &str, event: &EventData) -> Result<RemoteEvent, RemoteError> {
        let id = self.id(&format!("{key}.ics"))?;
        let ics = ics_edit::new_object(key, event, Utc::now());
        match self.put(&id, ("If-None-Match", "*"), ics)? {
            // 412: an earlier call with this key made it.
            200..=299 | 412 => self.get(&id)?.ok_or(RemoteError::Gone),
            status => Err(problem(status)),
        }
    }

    fn update(
        &self,
        id: &str,
        etag: &str,
        before: &EventData,
        after: &EventData,
    ) -> Result<RemoteEvent, RemoteError> {
        if self.get(id)?.ok_or(RemoteError::Gone)?.etag != etag {
            return Err(RemoteError::Conflict);
        }
        // The file as it is: XML does not keep its line ends.
        let reply = self.dav.send("GET", &self.at(id)?, &[], String::new())?;
        if reply.status != 200 {
            return Err(problem(reply.status));
        }
        let old = String::from_utf8(reply.body)
            .map_err(|_| RemoteError::Rejected("The event is not UTF-8 text.".into()))?;
        let new = ics_edit::write(&old, before, after, Utc::now());
        let new = new.map_err(RemoteError::Rejected)?;
        match self.put(id, ("If-Match", etag), new)? {
            200..=299 => self.get(id)?.ok_or(RemoteError::Gone),
            status => Err(problem(status)),
        }
    }

    fn delete(&self, id: &str, etag: &str) -> Result<(), RemoteError> {
        let headers = [("If-Match", etag)];
        let reply = self
            .dav
            .send("DELETE", &self.at(id)?, &headers, String::new())?;
        match reply.status {
            200..=299 => Ok(()),
            // `If-Match` also fails for a file that is not there.
            412 if self.get(id)?.is_none() => Err(RemoteError::Gone),
            status => Err(problem(status)),
        }
    }
}
