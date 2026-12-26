//! Authorised JSON requests to a calendar service, and the secret that authorises them.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::Value;

use super::oauth::{refresh, OAuthApp};
use super::sides::RemoteError;
use crate::ai_keys::SecretStore;
use crate::app_core::AppResult;
use crate::sync::http::{Http, HttpRequest, MAX_BODY_BYTES};

/// Windows holds 2,560 bytes per keychain entry, in UTF-16. A Microsoft token can be longer.
const PART: usize = 1200;

/// The entry that says where the parts are: `<copy>:<number of parts>`.
fn head_name(account: &str) -> String {
    format!("calendar:{account}")
}

fn part_name(account: &str, copy: &str, index: usize) -> String {
    format!("calendar:{account}:{copy}:{index}")
}

fn load_head(store: &dyn SecretStore, account: &str) -> AppResult<Option<(String, usize)>> {
    let head = store.get(&head_name(account))?;
    Ok(head.and_then(|head| {
        let (copy, count) = head.split_once(':')?;
        Some((copy.to_string(), count.parse().ok()?))
    }))
}

fn delete_parts(store: &dyn SecretStore, account: &str, copy: &str) -> AppResult<()> {
    let mut index = 0;
    while store.get(&part_name(account, copy, index))?.is_some() {
        store.delete(&part_name(account, copy, index))?;
        index += 1;
    }
    Ok(())
}

/// Writes the secret beside the old one and then switches over, so a failure leaves the old one.
pub(crate) fn save_secret(store: &dyn SecretStore, account: &str, secret: &str) -> AppResult<()> {
    let old = load_head(store, account)?.map(|(copy, _)| copy);
    let copy = if old.as_deref() == Some("a") {
        "b"
    } else {
        "a"
    };
    let characters: Vec<char> = secret.chars().collect();
    let parts = characters.chunks(PART);
    let head = format!("{copy}:{}", parts.len());
    for (index, part) in parts.enumerate() {
        let part: String = part.iter().collect();
        store.set(&part_name(account, copy, index), &part)?;
    }
    store.set(&head_name(account), &head)?;
    if let Some(old) = old {
        // The new secret already counts. The next save overwrites what stays here.
        let _ = delete_parts(store, account, &old);
    }
    Ok(())
}

pub(crate) fn load_secret(store: &dyn SecretStore, account: &str) -> AppResult<Option<String>> {
    let Some((copy, count)) = load_head(store, account)? else {
        return Ok(None);
    };
    let parts = (0..count).map(|index| store.get(&part_name(account, &copy, index)));
    parts.collect()
}

pub(crate) fn delete_secret(store: &dyn SecretStore, account: &str) -> AppResult<()> {
    for copy in ["a", "b"] {
        delete_parts(store, account, copy)?;
    }
    match store.get(&head_name(account))? {
        Some(_) => store.delete(&head_name(account)),
        None => Ok(()),
    }
}

/// Where the `Authorization` header of a request comes from.
pub(crate) trait Access: Send + Sync {
    /// `refused` is the header that the service just turned down, if any.
    fn header(&self, refused: Option<&str>) -> Result<String, RemoteError>;

    /// Refuses every later request. A secret that is being replaced is saved before this returns.
    fn end(&self) {}
}

/// An account signed in through [`super::oauth`]. The access token stays in memory.
pub(crate) struct OAuthSession {
    app: OAuthApp,
    account: String,
    store: Arc<dyn SecretStore>,
    http: Arc<dyn Http>,
    current: Mutex<Option<(String, Instant)>>,
    ended: AtomicBool,
}

impl OAuthSession {
    pub(crate) fn new(
        app: OAuthApp,
        account: &str,
        store: Arc<dyn SecretStore>,
        http: Arc<dyn Http>,
    ) -> Self {
        Self {
            app,
            account: account.to_string(),
            store,
            http,
            current: Mutex::default(),
            ended: AtomicBool::default(),
        }
    }
}

impl Access for OAuthSession {
    fn header(&self, refused: Option<&str>) -> Result<String, RemoteError> {
        // The lock is held during the refresh: a second one could use a token that this one replaced.
        let mut current = self
            .current
            .lock()
            .map_err(|error| RemoteError::Failed(error.to_string()))?;
        if self.ended.load(Ordering::Relaxed) {
            return Err(RemoteError::SignedOut);
        }
        if let Some((header, until)) = current.as_ref() {
            if Instant::now() < *until && refused != Some(header.as_str()) {
                return Ok(header.clone());
            }
        }
        let secret = load_secret(self.store.as_ref(), &self.account)
            .map_err(RemoteError::Failed)?
            .ok_or(RemoteError::SignedOut)?;
        let tokens = refresh(self.http.as_ref(), &self.app, &secret)?;
        if let Some(replacement) = tokens.refresh.filter(|new| *new != secret) {
            save_secret(self.store.as_ref(), &self.account, &replacement)
                .map_err(RemoteError::Failed)?;
        }
        let header = format!("Bearer {}", tokens.access);
        let lifetime = tokens.expires_in.saturating_sub(Duration::from_secs(60));
        *current = Some((header.clone(), Instant::now() + lifetime));
        Ok(header)
    }

    fn end(&self) {
        // Set before the wait, so that no later refresh starts.
        self.ended.store(true, Ordering::Relaxed);
        drop(self.current.lock());
    }
}

pub(crate) struct Api {
    http: Arc<dyn Http>,
    access: Arc<dyn Access>,
}

impl Api {
    pub(crate) fn new(http: Arc<dyn Http>, access: Arc<dyn Access>) -> Self {
        Self { http, access }
    }

    /// Sends one request. An empty reply is `Null`.
    pub(crate) fn call(
        &self,
        method: &'static str,
        url: &str,
        headers: &[(&str, &str)],
        body: Option<&Value>,
    ) -> Result<Value, RemoteError> {
        let mut refused = None;
        loop {
            let authorization = self.access.header(refused.as_deref())?;
            let mut all = vec![("Authorization".to_string(), authorization.clone())];
            all.extend(headers.iter().map(|(n, v)| (n.to_string(), v.to_string())));
            if body.is_some() {
                all.push(("Content-Type".into(), "application/json".into()));
            }
            let request = HttpRequest {
                method,
                url: url.to_string(),
                headers: all,
                body: body.map(|b| b.to_string().into_bytes()).unwrap_or_default(),
            };
            let reply = self
                .http
                .send(request, MAX_BODY_BYTES)
                .map_err(RemoteError::Failed)?;
            if reply.status == 401 && refused.is_none() {
                refused = Some(authorization);
                continue;
            }
            if (200..300).contains(&reply.status) {
                if reply.body.is_empty() {
                    return Ok(Value::Null);
                }
                return serde_json::from_slice(&reply.body).map_err(|_| {
                    RemoteError::Failed("The calendar service sent an unreadable reply.".into())
                });
            }
            return Err(problem(reply.status, &reply.body));
        }
    }
}

fn problem(status: u16, body: &[u8]) -> RemoteError {
    let reply: Value = serde_json::from_slice(body).unwrap_or_default();
    let error = &reply["error"];
    let message = match error["message"].as_str() {
        Some(message) => message.chars().take(200).collect(),
        None => format!("The calendar service answered {status}."),
    };
    // Google reports its request limit as 403, like a missing permission.
    let limited = error["errors"][0]["reason"]
        .as_str()
        .is_some_and(|reason| reason.contains("ateLimit") || reason.contains("quota"));
    match status {
        401 => RemoteError::SignedOut,
        404 | 410 => RemoteError::Gone,
        409 | 412 => RemoteError::Conflict,
        429 => RemoteError::Failed(message),
        400..=499 if !limited => RemoteError::Rejected(message),
        _ => RemoteError::Failed(message),
    }
}
