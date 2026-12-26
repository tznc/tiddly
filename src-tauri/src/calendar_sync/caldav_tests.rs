use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::Arc;

use super::api::Access;
use super::api_tests::Script;
use super::caldav::*;
use super::sides::*;
use crate::sync::http::UreqHttp;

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
