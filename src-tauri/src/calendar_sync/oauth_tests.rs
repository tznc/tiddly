use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use super::oauth::*;
use super::sides::RemoteError;
use crate::sync::http::{Http, HttpRequest, HttpResponse};

/// Answers every request with one reply and keeps what was sent.
struct TokenServer {
    status: u16,
    body: &'static str,
    sent: Mutex<Vec<String>>,
}

impl TokenServer {
    fn new(status: u16, body: &'static str) -> Self {
        Self {
            status,
            body,
            sent: Mutex::default(),
        }
    }
    fn sent(&self) -> String {
        self.sent.lock().unwrap().join("\n")
    }
}

impl Http for TokenServer {
    fn send(&self, req: HttpRequest, _: u64) -> Result<HttpResponse, String> {
        assert_eq!(req.url, "https://provider.test/token");
        let body = String::from_utf8(req.body).unwrap();
        self.sent.lock().unwrap().push(body);
        Ok(HttpResponse {
            status: self.status,
            body: self.body.into(),
        })
    }
}

const GRANTED: &str =
    r#"{"access_token":"a1","refresh_token":"r1","expires_in":3600,"scope":"events list"}"#;

fn app() -> OAuthApp {
    OAuthApp {
        auth_url: "https://provider.test/auth",
        token_url: "https://provider.test/token",
        client_id: "tiddly",
        client_secret: Some("not-a-secret"),
        redirect_host: "127.0.0.1",
        scope: "events list",
        required_scopes: &["events"],
        extra: &[("access_type", "offline")],
    }
}

fn param(url: &str, name: &str) -> String {
    tauri::Url::parse(url)
        .unwrap()
        .query_pairs()
        .find(|(key, _)| key == name)
        .unwrap_or_else(|| panic!("{name} is missing from {url}"))
        .1
        .into_owned()
}

/// Visits the redirect address the way a browser does; the reply comes once `finish` runs.
fn visit(sign_in: &SignIn, path: &str) -> std::thread::JoinHandle<String> {
    let redirect = param(sign_in.url(), "redirect_uri");
    let address = redirect.strip_prefix("http://").unwrap();
    let mut stream = TcpStream::connect(address).unwrap();
    write!(stream, "GET {path} HTTP/1.1\r\nHost: {address}\r\n\r\n").unwrap();
    std::thread::spawn(move || {
        let mut reply = String::new();
        let _ = stream.read_to_string(&mut reply);
        reply
    })
}

const SOON: Duration = Duration::from_millis(400);

#[test]
fn signing_in_exchanges_the_code_with_the_proof_of_who_asked() {
    let server = TokenServer::new(200, GRANTED);
    let sign_in = SignIn::start(app()).unwrap();
    let url = sign_in.url().to_string();
    assert!(url.starts_with("https://provider.test/auth?"));
    assert_eq!(param(&url, "code_challenge_method"), "S256");
    assert_eq!(param(&url, "access_type"), "offline");
    let state = param(&url, "state");

    let page = visit(&sign_in, &format!("/?state={state}&code=c%2F1"));
    let tokens = sign_in
        .finish(&server, SOON, &AtomicBool::default())
        .unwrap();

    assert!(page.join().unwrap().contains("Signed in"));
    assert_eq!(tokens.access, "a1");
    assert_eq!(tokens.refresh.as_deref(), Some("r1"));
    let sent = server.sent();
    assert!(sent.contains("code=c%2F1"), "{sent}");
    let verifier = param(&format!("https://x/?{sent}"), "code_verifier");
    assert_eq!(challenge(&verifier), param(&url, "code_challenge"));
}

#[test]
fn a_page_that_does_not_know_the_state_cannot_finish_the_sign_in() {
    let server = TokenServer::new(200, GRANTED);
    let sign_in = SignIn::start(app()).unwrap();
    let state = param(sign_in.url(), "state");
    visit(&sign_in, "/?state=guess&code=evil");
    visit(&sign_in, "/favicon.ico");
    visit(&sign_in, &format!("/?state={state}&code=good"));
    sign_in
        .finish(&server, SOON, &AtomicBool::default())
        .unwrap();
    assert!(server.sent().contains("code=good"));
    assert!(!server.sent().contains("evil"));
}

#[test]
fn refusing_waiting_too_long_or_cancelling_ends_the_sign_in() {
    let server = TokenServer::new(200, GRANTED);
    let sign_in = SignIn::start(app()).unwrap();
    let state = param(sign_in.url(), "state");
    visit(&sign_in, &format!("/?state={state}&error=access_denied"));
    let refused = sign_in.finish(&server, SOON, &AtomicBool::default());
    assert_eq!(
        refused.err().unwrap(),
        "The sign-in was refused: access_denied"
    );

    let late = SignIn::start(app()).unwrap();
    let late = late.finish(&server, Duration::ZERO, &AtomicBool::default());
    assert_eq!(late.err().unwrap(), "The sign-in took too long.");

    let cancelled = AtomicBool::default();
    cancelled.store(true, Ordering::Relaxed);
    let stopped = SignIn::start(app()).unwrap();
    let stopped = stopped.finish(&server, SOON, &cancelled);
    assert_eq!(stopped.err().unwrap(), "The sign-in was cancelled.");
    assert_eq!(server.sent(), "");
}

#[test]
fn a_sign_in_without_the_calendar_permission_fails() {
    let server = TokenServer::new(
        200,
        r#"{"access_token":"a","refresh_token":"r","expires_in":1,"scope":"list"}"#,
    );
    let sign_in = SignIn::start(app()).unwrap();
    let state = param(sign_in.url(), "state");
    visit(&sign_in, &format!("/?state={state}&code=c"));
    let error = sign_in
        .finish(&server, SOON, &AtomicBool::default())
        .err()
        .unwrap();
    assert!(error.contains("permission"), "{error}");
}

#[test]
fn refreshing_tells_a_lost_sign_in_from_a_failure() {
    let ok = TokenServer::new(200, r#"{"access_token":"a2","expires_in":3600}"#);
    let tokens = refresh(&ok, &app(), "r1").unwrap();
    assert_eq!((tokens.access.as_str(), tokens.refresh), ("a2", None));
    assert!(ok.sent().contains("grant_type=refresh_token"));

    let lost = TokenServer::new(400, r#"{"error":"invalid_grant"}"#);
    assert_eq!(
        refresh(&lost, &app(), "r1").err().unwrap(),
        RemoteError::SignedOut
    );
    let down = TokenServer::new(503, "<html>");
    assert!(matches!(
        refresh(&down, &app(), "r1").err().unwrap(),
        RemoteError::Failed(_)
    ));
}

#[test]
fn a_program_that_sends_one_byte_at_a_time_does_not_hold_up_the_sign_in() {
    let sign_in = SignIn::start(app()).unwrap();
    let redirect = param(sign_in.url(), "redirect_uri");
    let mut stream = TcpStream::connect(redirect.strip_prefix("http://").unwrap()).unwrap();
    let slow = std::thread::spawn(move || {
        // Gives up in the end, so that the test cannot hang.
        for _ in 0..100 {
            if stream.write_all(b"G").is_err() {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    });
    let started = Instant::now();
    let server = TokenServer::new(200, GRANTED);
    let result = sign_in.finish(&server, SOON, &AtomicBool::default());
    assert!(result.is_err());
    assert!(started.elapsed() < Duration::from_secs(3));
    slow.join().unwrap();
}
