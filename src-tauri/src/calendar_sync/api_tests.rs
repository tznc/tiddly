use std::collections::VecDeque;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

use super::api::*;
use super::oauth::OAuthApp;
use super::sides::RemoteError;
use crate::ai_keys::{MemoryStore, SecretStore};
use crate::app_core::AppResult;
use crate::sync::http::{Http, HttpRequest, HttpResponse};

/// Gives its replies in order and keeps what was sent.
#[derive(Default)]
pub(crate) struct Script {
    replies: Mutex<VecDeque<(u16, String)>>,
    pub sent: Mutex<Vec<HttpRequest>>,
}

impl Script {
    pub(crate) fn new(replies: &[(u16, Value)]) -> Arc<Self> {
        let replies = replies.iter().map(|(s, v)| (*s, v.to_string())).collect();
        Arc::new(Self {
            replies: Mutex::new(replies),
            sent: Mutex::default(),
        })
    }
    pub(crate) fn text(replies: &[(u16, &str)]) -> Arc<Self> {
        let replies = replies.iter().map(|(s, v)| (*s, v.to_string())).collect();
        Arc::new(Self {
            replies: Mutex::new(replies),
            sent: Mutex::default(),
        })
    }
    pub(crate) fn header(&self, index: usize, name: &str) -> Option<String> {
        let sent = self.sent.lock().unwrap();
        let (_, value) = sent[index].headers.iter().find(|(n, _)| n == name)?;
        Some(value.clone())
    }
}

impl Http for Script {
    fn send(&self, req: HttpRequest, _: u64) -> Result<HttpResponse, String> {
        self.sent.lock().unwrap().push(req);
        let (status, body) = self.replies.lock().unwrap().pop_front().ok_or("offline")?;
        Ok(HttpResponse {
            status,
            body: body.into_bytes(),
        })
    }
}

pub(crate) fn app() -> OAuthApp {
    OAuthApp {
        auth_url: "https://provider.test/auth",
        token_url: "https://provider.test/token",
        client_id: "tiddly",
        client_secret: None,
        redirect_host: "127.0.0.1",
        scope: "events",
        required_scopes: &[],
        extra: &[],
    }
}

fn signed_in(http: &Arc<Script>) -> (Api, Arc<MemoryStore>) {
    let store = Arc::new(MemoryStore::default());
    save_secret(store.as_ref(), "one", "r1").unwrap();
    let session = OAuthSession::new(app(), "one", store.clone(), http.clone());
    (Api::new(http.clone(), Arc::new(session)), store)
}

fn get(api: &Api) -> Result<Value, RemoteError> {
    api.call("GET", "https://provider.test/events", &[], None)
}

#[test]
fn a_long_secret_is_stored_in_parts_and_a_shorter_one_leaves_none_behind() {
    // Windows holds 2,560 bytes per entry, and counts two for each character.
    let store = MemoryStore::default();
    let long = "é".repeat(1500) + &"x".repeat(2000);
    save_secret(&store, "a", &long).unwrap();
    assert_eq!(load_secret(&store, "a").unwrap(), Some(long));
    let part = store.get("calendar:a:a:1").unwrap().unwrap();
    assert!(part.chars().count() <= 1200);

    save_secret(&store, "a", "short").unwrap();
    assert_eq!(load_secret(&store, "a").unwrap().as_deref(), Some("short"));
    assert_eq!(store.get("calendar:a:a:0").unwrap(), None);

    delete_secret(&store, "a").unwrap();
    assert_eq!(load_secret(&store, "a").unwrap(), None);
    assert_eq!(store.get("calendar:a:b:0").unwrap(), None);
}

#[test]
fn a_token_is_fetched_once_and_a_replaced_refresh_token_is_kept() {
    let token = json!({"access_token":"a1","refresh_token":"r2","expires_in":3600});
    let http = Script::new(&[(200, token), (200, json!({"n": 1})), (200, json!({"n": 2}))]);
    let (api, store) = signed_in(&http);
    assert_eq!(get(&api).unwrap()["n"], 1);
    assert_eq!(get(&api).unwrap()["n"], 2);
    assert_eq!(http.header(2, "Authorization").unwrap(), "Bearer a1");
    let kept = load_secret(store.as_ref(), "one").unwrap();
    assert_eq!(kept.as_deref(), Some("r2"));
}

#[test]
fn a_refused_token_is_replaced_once() {
    let token = |t: &str| json!({"access_token": t, "expires_in": 3600});
    let http = Script::new(&[
        (200, token("old")),
        (401, json!({})),
        (200, token("new")),
        (200, json!({"ok": true})),
    ]);
    let (api, _) = signed_in(&http);
    assert_eq!(get(&api).unwrap()["ok"], true);
    assert_eq!(http.header(3, "Authorization").unwrap(), "Bearer new");

    let http = Script::new(&[
        (200, token("old")),
        (401, json!({})),
        (200, token("new")),
        (401, json!({})),
    ]);
    let (api, _) = signed_in(&http);
    assert_eq!(get(&api).unwrap_err(), RemoteError::SignedOut);
}

#[test]
fn an_account_without_a_stored_secret_is_signed_out() {
    let http = Script::new(&[]);
    let (api, store) = signed_in(&http);
    delete_secret(store.as_ref(), "one").unwrap();
    assert_eq!(get(&api).unwrap_err(), RemoteError::SignedOut);
    assert!(http.sent.lock().unwrap().is_empty());
}

#[test]
fn each_refusal_says_what_the_round_can_do() {
    let why = |message: &str| json!({"error": {"message": message}});
    let limit =
        json!({"error": {"message": "Slow down", "errors": [{"reason": "rateLimitExceeded"}]}});
    let cases = [
        (404, why("x"), RemoteError::Gone),
        (410, why("x"), RemoteError::Gone),
        (409, why("x"), RemoteError::Conflict),
        (412, why("x"), RemoteError::Conflict),
        (
            400,
            why("Bad time"),
            RemoteError::Rejected("Bad time".into()),
        ),
        (
            403,
            why("Read only"),
            RemoteError::Rejected("Read only".into()),
        ),
        (403, limit, RemoteError::Failed("Slow down".into())),
        (
            429,
            why("Slow down"),
            RemoteError::Failed("Slow down".into()),
        ),
        (
            503,
            json!("<html>"),
            RemoteError::Failed("The calendar service answered 503.".into()),
        ),
    ];
    for (status, body, expected) in cases {
        let token = json!({"access_token":"a","expires_in":3600});
        let (api, _) = signed_in(&Script::new(&[(200, token), (status, body)]));
        assert_eq!(get(&api).unwrap_err(), expected, "{status}");
    }
}

#[test]
fn a_body_is_sent_as_json_and_an_empty_reply_is_null() {
    let token = json!({"access_token":"a","expires_in":3600});
    let http = Script::new(&[(200, token)]);
    http.replies.lock().unwrap().push_back((204, String::new()));
    let (api, _) = signed_in(&http);
    let body = json!({"summary": "Tea"});
    let reply = api.call(
        "PATCH",
        "https://provider.test/e",
        &[("If-Match", "1")],
        Some(&body),
    );
    assert_eq!(reply.unwrap(), Value::Null);
    assert_eq!(http.header(1, "Content-Type").unwrap(), "application/json");
    assert_eq!(http.header(1, "If-Match").unwrap(), "1");
    assert_eq!(
        http.sent.lock().unwrap()[1].body,
        body.to_string().into_bytes()
    );
}

/// A keychain that stops working after some writes.
struct Failing(MemoryStore, AtomicUsize);

impl SecretStore for Failing {
    fn get(&self, account: &str) -> AppResult<Option<String>> {
        self.0.get(account)
    }
    fn set(&self, account: &str, value: &str) -> AppResult<()> {
        let left = self.1.load(Ordering::Relaxed);
        if left == 0 {
            return Err("locked".into());
        }
        self.1.store(left - 1, Ordering::Relaxed);
        self.0.set(account, value)
    }
    fn delete(&self, account: &str) -> AppResult<()> {
        self.0.delete(account)
    }
}

#[test]
fn a_secret_that_cannot_be_replaced_whole_stays_as_it_was() {
    let (old, new) = ("a".repeat(3000), "b".repeat(3000));
    for writes in 0..4 {
        let store = Failing(MemoryStore::default(), usize::MAX.into());
        save_secret(&store, "a", &old).unwrap();
        store.1.store(writes, Ordering::Relaxed);
        if save_secret(&store, "a", &new).is_err() {
            assert_eq!(load_secret(&store, "a").unwrap(), Some(old.clone()));
        }
    }
}
