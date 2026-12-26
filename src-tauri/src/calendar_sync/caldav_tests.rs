use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::Arc;

use super::api::Access;
use super::api_tests::Script;
use super::caldav::*;
use super::event::{EventData, When};
use super::sides::*;
use crate::sync::http::{Http, HttpRequest, UreqHttp};

fn access() -> Arc<BasicAccess> {
    Arc::new(BasicAccess::new("ada@example.com", "app-pass"))
}

fn multistatus(responses: &[(&str, String)]) -> String {
    let responses: String = responses
        .iter()
        .map(|(href, prop)| {
            format!(
                "<response><href>{href}</href><propstat><prop>{prop}</prop>\
                 <status>HTTP/1.1 200 OK</status></propstat></response>"
            )
        })
        .collect();
    format!(
        "<multistatus xmlns=\"DAV:\" xmlns:c=\"urn:ietf:params:xml:ns:caldav\" \
         xmlns:s=\"http://calendarserver.org/ns/\">{responses}</multistatus>"
    )
}

fn etags(pairs: &[(&str, &str)]) -> String {
    let prop = |etag| format!("<getetag>{etag}</getetag>");
    let responses: Vec<_> = pairs
        .iter()
        .map(|(href, etag)| (*href, prop(etag)))
        .collect();
    multistatus(&responses)
}

fn file(href: &str, etag: &str, title: &str) -> String {
    let ics = format!(
        "BEGIN:VCALENDAR&#13;\nBEGIN:VEVENT&#13;\nUID:u1\nSUMMARY:{title}\n\
         DTSTART:20270104T090000Z\nEND:VEVENT\nEND:VCALENDAR\n"
    );
    let prop = format!("<getetag>{etag}</getetag><c:calendar-data>{ics}</c:calendar-data>");
    multistatus(&[(href, prop)])
}

#[test]
fn discovery_follows_the_account_to_its_host_and_lists_event_calendars() {
    let href =
        |name: &str, to: &str| multistatus(&[("/", format!("<{name}><href>{to}</href></{name}>"))]);
    let principal = href("current-user-principal", "/1/principal/");
    let home = href(
        "c:calendar-home-set",
        "https://p42-caldav.icloud.com:443/1/calendars/",
    );
    let kind = |component: &str, privilege: &str| {
        format!(
            "<resourcetype><collection/><c:calendar/></resourcetype>\
             <displayname>Work &amp; play</displayname>\
             <c:supported-calendar-component-set><c:comp name=\"{component}\"/>\
             </c:supported-calendar-component-set><current-user-privilege-set>\
             <privilege><{privilege}/></privilege></current-user-privilege-set>"
        )
    };
    let list = multistatus(&[
        (
            "/1/calendars/",
            "<resourcetype><collection/></resourcetype>".into(),
        ),
        ("/1/calendars/work/", kind("VEVENT", "write")),
        ("/1/calendars/tasks/", kind("VTODO", "write")),
        ("/1/calendars/shared/", kind("VEVENT", "read")),
    ]);
    let http = Script::text(&[(207, &principal), (207, &home), (207, &list)]);
    let found = calendars(http.clone(), access(), ICLOUD).unwrap();
    let host = "https://p42-caldav.icloud.com/1/calendars";
    let expected = [("work", true), ("shared", false)].map(|(path, writable)| RemoteCalendar {
        id: format!("{host}/{path}/"),
        name: "Work & play".into(),
        writable,
    });
    assert_eq!(found, expected);
    assert_eq!(http.header(2, "Depth").unwrap(), "1");
    assert!(http
        .header(2, "Authorization")
        .unwrap()
        .starts_with("Basic "));
}

#[test]
fn the_password_goes_to_no_other_server() {
    for other in [
        "https://evilicloud.com/p/",
        "https://icloud.com.evil.test/p/",
        "http://p42-caldav.icloud.com/p/",
        "//evil.test/p/",
    ] {
        let prop = format!("<current-user-principal><href>{other}</href></current-user-principal>");
        let http = Script::text(&[(207, &multistatus(&[("/", prop)]))]);
        let result = calendars(http.clone(), access(), ICLOUD);
        assert!(matches!(result, Err(RemoteError::Failed(_))), "{other}");
        assert_eq!(http.sent.lock().unwrap().len(), 1);
    }
    let http = Script::text(&[(401, "")]);
    let refused = calendars(http, access(), ICLOUD);
    assert_eq!(refused, Err(RemoteError::SignedOut));
    assert_eq!(access().header(Some("x")), Err(RemoteError::SignedOut));
}

#[test]
fn a_reply_cannot_define_its_own_entities() {
    let reply = format!(
        "<!DOCTYPE m [<!ENTITY x SYSTEM \"file:///etc/passwd\">]>{}",
        multistatus(&[("/", "<displayname>&x;</displayname>".into())])
    );
    let http = Script::text(&[(207, &reply)]);
    let result = calendars(http, access(), ICLOUD);
    assert!(matches!(result, Err(RemoteError::Failed(_))));
}

#[test]
fn a_redirect_does_not_carry_the_password_on() {
    let other = TcpListener::bind("127.0.0.1:0").unwrap();
    let first = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/", first.local_addr().unwrap());
    let target = format!("http://{}/", other.local_addr().unwrap());
    let answer = |listener: TcpListener, reply: String| {
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buffer = [0; 4096];
            let length = stream.read(&mut buffer).unwrap();
            stream.write_all(reply.as_bytes()).unwrap();
            String::from_utf8_lossy(&buffer[..length]).to_ascii_lowercase()
        })
    };
    let moved = format!("HTTP/1.1 301 Moved\r\nLocation: {target}\r\nContent-Length: 0\r\n\r\n");
    let first = answer(first, moved);
    let other = answer(other, "HTTP/1.1 401 No\r\nContent-Length: 0\r\n\r\n".into());
    let result = calendars(Arc::new(UreqHttp::new()), access(), &url);
    assert_eq!(result, Err(RemoteError::SignedOut));
    assert!(first.join().unwrap().contains("authorization"));
    assert!(!other.join().unwrap().contains("authorization"));
}

fn calendar(http: &Arc<Script>) -> CalDavCalendar {
    let url = "https://p42-caldav.icloud.com/1/calendars/work";
    let since = "2027-01-01T00:00:00Z".parse().unwrap();
    CalDavCalendar::new(http.clone(), access(), url, since).unwrap()
}

#[test]
fn only_recent_events_are_imported_and_old_ones_do_not_count_as_deleted() {
    let tag = multistatus(&[("/", "<s:getctag>t2</s:getctag>".into())]);
    let work = "/1/calendars/work";
    let [new, old, linked] = ["new%40x", "old", "linked"].map(|n| format!("{work}/{n}.ics"));
    let recent = etags(&[(&new, "1")]);
    let all = etags(&[(&new, "1"), (&old, "1"), (&linked, "2")]);
    let data = file(&new, "1", "Tea");
    let http = Script::text(&[(207, &tag), (207, &recent), (207, &all), (207, &data)]);
    let known = BTreeMap::from([(linked.clone(), "1".to_string())]);
    let found = calendar(&http).changes(Some("t1"), &known).unwrap();

    let id = format!("{work}/new@x.ics");
    assert!(matches!(&found.changes[..], [Change::Saved(event)] if event.id == id));
    assert_eq!(found.cursor.as_deref(), Some("t2"));
    assert_eq!(found.all_ids.unwrap().len(), 3);
    let sent = http.sent.lock().unwrap();
    let body = |i: usize| String::from_utf8(sent[i].body.clone()).unwrap();
    assert!(body(1).contains("<C:time-range start=\"20270101T000000Z\"/>"));
    assert!(!body(2).contains("time-range"));
    assert!(body(3).contains("new@x.ics") && body(3).contains("linked.ics"));
    assert!(!body(3).contains("old.ics"));
    drop(sent);

    let http = Script::text(&[(207, &tag)]);
    let same = calendar(&http).changes(Some("t2"), &known).unwrap();
    assert!(same.changes.is_empty() && same.all_ids.is_none());
}

#[test]
fn a_write_only_replaces_the_file_it_read() {
    let id = "/1/calendars/work/a.ics";
    let (old, new) = (file(id, "\"1\"", "Tea"), file(id, "\"2\"", "Coffee"));
    let before = EventData {
        title: "Tea".into(),
        ..EventData::default()
    };
    let after = EventData {
        title: "Coffee".into(),
        ..EventData::default()
    };
    let raw = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Tea\r\nX-A:1\r\nEND:VEVENT\r\n";
    let http = Script::text(&[(207, &old), (200, raw), (204, ""), (207, &new)]);
    let saved = calendar(&http)
        .update(id, "\"1\"", &before, &after)
        .unwrap();
    assert_eq!(saved.etag, "\"2\"");
    assert_eq!(http.header(2, "If-Match").unwrap(), "\"1\"");
    let put = String::from_utf8(http.sent.lock().unwrap()[2].body.clone()).unwrap();
    assert!(put.contains("SUMMARY:Coffee\r\nX-A:1\r\n"), "{put}");

    let http = Script::text(&[(207, &new)]);
    let stale = calendar(&http).update(id, "\"1\"", &before, &after);
    assert_eq!(stale, Err(RemoteError::Conflict));
}

#[test]
fn a_second_create_finds_the_first_and_a_second_delete_finds_nothing() {
    let id = "/1/calendars/work/key.ics";
    let http = Script::text(&[(412, ""), (207, &file(id, "1", "Tea"))]);
    let remote = calendar(&http);
    let made = remote.create("key", &EventData::default()).unwrap();
    assert_eq!((made.id.as_str(), made.data.title.as_str()), (id, "Tea"));
    assert_eq!(http.header(0, "If-None-Match").unwrap(), "*");

    let gone = multistatus(&[]);
    let http = Script::text(&[(412, ""), (207, &gone)]);
    assert_eq!(calendar(&http).delete(id, "1"), Err(RemoteError::Gone));
}

/// Start a CalDAV server without passwords on this computer, for example Radicale with
/// `--auth-type none`, and set `TIDDLY_CALDAV_URL` to its address.
#[test]
#[ignore = "needs a CalDAV server"]
fn a_real_server_stores_what_is_sent() {
    let server = std::env::var("TIDDLY_CALDAV_URL").unwrap();
    let http: Arc<dyn Http> = Arc::new(UreqHttp::new());
    let access = Arc::new(BasicAccess::new("ada", "any"));
    let path = format!("{server}/ada/{}/", uuid::Uuid::new_v4());
    let make = HttpRequest {
        method: "MKCALENDAR",
        url: path.clone(),
        headers: vec![("Authorization".into(), access.header(None).unwrap())],
        body: Vec::new(),
    };
    assert_eq!(http.send(make, 1000).unwrap().status, 201);
    let found = calendars(http.clone(), access.clone(), &server).unwrap();
    let listed = found.iter().find(|c| path.ends_with(&c.id[server.len()..]));
    assert!(listed.unwrap().writable, "{found:?}");

    let since = "2027-01-01T00:00:00Z".parse().unwrap();
    let remote = CalDavCalendar::new(http, access, &path, since).unwrap();
    let mut event = EventData {
        title: "Tea, cake; \u{2615} ".repeat(8).trim_end().into(),
        when: When {
            start: "2027-01-04T08:00:00Z".into(),
            end: "2027-01-04T09:00:00Z".into(),
            time_zone: "Europe/Berlin".into(),
            rrule: "FREQ=WEEKLY".into(),
            ..When::default()
        },
        location: "Room <4> & 5".into(),
        description: "one\ntwo".into(),
        status: "confirmed".into(),
    };
    let made = remote.create("k1", &event).unwrap();
    assert_eq!(made.data, event);
    assert_eq!(remote.create("k1", &event).unwrap().id, made.id);
    let mut past = event.clone();
    past.when = When {
        start: "2020-01-04".into(),
        end: "2020-01-05".into(),
        all_day: true,
        ..When::default()
    };
    let old = remote.create("k2", &past).unwrap();
    assert_eq!(old.data, past);

    let first = remote.changes(None, &BTreeMap::new()).unwrap();
    assert_eq!(
        first.all_ids.unwrap().into_iter().collect::<Vec<_>>(),
        std::slice::from_ref(&made.id)
    );
    let known = BTreeMap::from([(made.id.clone(), made.etag.clone())]);
    let again = remote.changes(first.cursor.as_deref(), &known).unwrap();
    assert!(again.changes.is_empty() && again.all_ids.is_none());

    let before = event.clone();
    event.title = "Coffee".into();
    event.when.start = "2027-01-04T07:00:00Z".into();
    let saved = remote
        .update(&made.id, &made.etag, &before, &event)
        .unwrap();
    assert_eq!(saved.data, event);
    let stale = remote.update(&made.id, &made.etag, &before, &event);
    assert_eq!(stale, Err(RemoteError::Conflict));
    let later = remote.changes(first.cursor.as_deref(), &known).unwrap();
    assert_eq!(later.changes, [Change::Saved(Box::new(saved.clone()))]);
    assert_eq!(later.all_ids.unwrap().len(), 2);

    assert_eq!(
        remote.delete(&made.id, &made.etag),
        Err(RemoteError::Conflict)
    );
    remote.delete(&made.id, &saved.etag).unwrap();
    assert_eq!(remote.delete(&made.id, &saved.etag), Err(RemoteError::Gone));
    assert_eq!(remote.get(&made.id).unwrap(), None);
}
