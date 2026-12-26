//! OAuth sign-in for a desktop app (RFC 8252): the browser opens the provider's page, which sends
//! the code back to a port on this computer. PKCE proves that the code came to who asked for it.

use std::io::ErrorKind::{Interrupted, TimedOut, WouldBlock};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use crypto_box::aead::{rand_core::RngCore, OsRng};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use tauri::Url;

use super::sides::RemoteError;
use crate::app_core::AppResult;
use crate::sync::http::{Http, HttpRequest};

const MAX_TOKEN_REPLY: u64 = 64 * 1024;
const MAX_REQUEST_LINE: usize = 16 * 1024;
/// How long one request can keep the browser's waiting.
const REQUEST_LIMIT: Duration = Duration::from_secs(2);
const REQUEST_POLL: Duration = Duration::from_millis(100);

/// Tiddly's registration at a provider.
#[derive(Debug, Clone)]
pub(crate) struct OAuthApp {
    pub auth_url: &'static str,
    pub token_url: &'static str,
    pub client_id: &'static str,
    /// Google gives desktop apps one and does not treat it as a secret.
    pub client_secret: Option<&'static str>,
    pub redirect_host: &'static str,
    pub scope: &'static str,
    /// Scopes the user can switch off on the provider's page, and without which nothing syncs.
    pub required_scopes: &'static [&'static str],
    pub extra: &'static [(&'static str, &'static str)],
}

/// Has no `Debug`, so that a token cannot end up in a log.
pub(crate) struct Tokens {
    pub access: String,
    /// Absent when the provider keeps the earlier one valid.
    pub refresh: Option<String>,
    pub expires_in: Duration,
}

#[derive(Deserialize)]
struct TokenReply {
    access_token: String,
    refresh_token: Option<String>,
    #[serde(default)]
    expires_in: u64,
    scope: Option<String>,
}

#[derive(Deserialize)]
struct TokenProblem {
    error: String,
}

fn random() -> String {
    let mut bytes = [0; 32];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

pub(crate) fn challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier))
}

fn with_query(url: &str, pairs: &[(&str, &str)]) -> AppResult<Url> {
    Url::parse_with_params(url, pairs).map_err(|error| error.to_string())
}

fn ask(http: &dyn Http, app: &OAuthApp, pairs: &[(&str, &str)]) -> Result<TokenReply, RemoteError> {
    let mut pairs = pairs.to_vec();
    pairs.push(("client_id", app.client_id));
    if let Some(secret) = app.client_secret {
        pairs.push(("client_secret", secret));
    }
    let form = with_query(app.token_url, &pairs).map_err(RemoteError::Failed)?;
    let reply = http
        .send(
            HttpRequest {
                method: "POST",
                url: app.token_url.to_string(),
                headers: vec![(
                    "Content-Type".into(),
                    "application/x-www-form-urlencoded".into(),
                )],
                body: form.query().unwrap_or_default().into(),
            },
            MAX_TOKEN_REPLY,
        )
        .map_err(RemoteError::Failed)?;
    if reply.status == 200 {
        return serde_json::from_slice(&reply.body)
            .map_err(|_| RemoteError::Failed("The sign-in reply is not readable.".into()));
    }
    match serde_json::from_slice::<TokenProblem>(&reply.body) {
        Ok(problem) if problem.error == "invalid_grant" => Err(RemoteError::SignedOut),
        Ok(problem) => Err(RemoteError::Failed(format!(
            "The sign-in failed: {}",
            problem.error
        ))),
        Err(_) => Err(RemoteError::Failed(format!(
            "The sign-in failed with status {}.",
            reply.status
        ))),
    }
}

impl From<TokenReply> for Tokens {
    fn from(reply: TokenReply) -> Self {
        Self {
            access: reply.access_token,
            refresh: reply.refresh_token,
            expires_in: Duration::from_secs(reply.expires_in),
        }
    }
}

/// Trades a refresh token for a new access token.
pub(crate) fn refresh(http: &dyn Http, app: &OAuthApp, token: &str) -> Result<Tokens, RemoteError> {
    let pairs = [("grant_type", "refresh_token"), ("refresh_token", token)];
    ask(http, app, &pairs).map(Tokens::from)
}

/// The first line of a request, or `None` when it does not come in time.
fn request_line(
    stream: &mut TcpStream,
    deadline: Instant,
    cancelled: &AtomicBool,
) -> Option<String> {
    stream.set_nonblocking(false).ok()?;
    stream.set_read_timeout(Some(REQUEST_POLL)).ok()?;
    let (mut line, mut buffer) = (Vec::new(), [0; 1024]);
    while !line.contains(&b'\n') {
        if cancelled.load(Ordering::Relaxed) || Instant::now() >= deadline {
            return None;
        }
        match stream.read(&mut buffer) {
            Ok(0) => return None,
            Ok(count) if line.len() + count > MAX_REQUEST_LINE => return None,
            Ok(count) => line.extend_from_slice(&buffer[..count]),
            Err(error) if matches!(error.kind(), WouldBlock | TimedOut | Interrupted) => {}
            Err(_) => return None,
        }
    }
    let end = line.iter().position(|byte| *byte == b'\n')?;
    String::from_utf8(line[..end].to_vec()).ok()
}

pub(crate) struct SignIn {
    app: OAuthApp,
    listener: TcpListener,
    redirect: String,
    state: String,
    verifier: String,
    url: String,
}

impl SignIn {
    pub(crate) fn start(app: OAuthApp) -> AppResult<Self> {
        let listener = TcpListener::bind("127.0.0.1:0").map_err(|error| error.to_string())?;
        listener
            .set_nonblocking(true)
            .map_err(|error| error.to_string())?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let redirect = format!("http://{}:{port}", app.redirect_host);
        let (state, verifier) = (random(), random());
        let challenge = challenge(&verifier);
        let mut pairs = vec![
            ("response_type", "code"),
            ("client_id", app.client_id),
            ("redirect_uri", &redirect),
            ("scope", app.scope),
            ("state", &state),
            ("code_challenge", &challenge),
            ("code_challenge_method", "S256"),
        ];
        pairs.extend(app.extra);
        let url = with_query(app.auth_url, &pairs)?.to_string();
        Ok(Self {
            app,
            listener,
            redirect,
            state,
            verifier,
            url,
        })
    }

    /// The page to open in the browser.
    pub(crate) fn url(&self) -> &str {
        &self.url
    }

    /// Waits for the browser to come back, then fetches the tokens.
    pub(crate) fn finish(
        self,
        http: &dyn Http,
        limit: Duration,
        cancelled: &AtomicBool,
    ) -> AppResult<Tokens> {
        let code = self.wait(limit, cancelled)?;
        let pairs = [
            ("grant_type", "authorization_code"),
            ("code", &code),
            ("redirect_uri", &self.redirect),
            ("code_verifier", &self.verifier),
        ];
        let reply = ask(http, &self.app, &pairs).map_err(|error| match error {
            RemoteError::Failed(message) => message,
            _ => "The sign-in expired. Try again.".to_string(),
        })?;
        if let Some(scope) = &reply.scope {
            let granted: Vec<&str> = scope.split(' ').collect();
            if self
                .app
                .required_scopes
                .iter()
                .any(|s| !granted.contains(s))
            {
                return Err("Tiddly did not get permission to use your calendars. \
                     Sign in again and tick every box."
                    .into());
            }
        }
        if reply.refresh_token.is_none() {
            return Err("The provider did not let Tiddly stay signed in. Try again.".into());
        }
        Ok(reply.into())
    }

    fn wait(&self, limit: Duration, cancelled: &AtomicBool) -> AppResult<String> {
        let deadline = Instant::now() + limit;
        loop {
            if cancelled.load(Ordering::Relaxed) {
                return Err("The sign-in was cancelled.".into());
            }
            if Instant::now() >= deadline {
                return Err("The sign-in took too long.".into());
            }
            match self.listener.accept() {
                Ok((stream, _)) => {
                    if let Some(result) = self.answer(stream, deadline, cancelled) {
                        return result;
                    }
                }
                Err(_) => std::thread::sleep(Duration::from_millis(50)),
            }
        }
    }

    /// `None` for a request that is not the provider's redirect. Any page can send one here, so
    /// only the state tells them apart.
    fn answer(
        &self,
        mut stream: TcpStream,
        deadline: Instant,
        cancelled: &AtomicBool,
    ) -> Option<AppResult<String>> {
        let deadline = deadline.min(Instant::now() + REQUEST_LIMIT);
        let line = request_line(&mut stream, deadline, cancelled)?;
        let url = line
            .strip_prefix("GET ")
            .and_then(|rest| rest.split(' ').next())
            .and_then(|path| Url::parse(&format!("http://localhost{path}")).ok());
        let get = |name: &str| {
            let (_, value) = url.as_ref()?.query_pairs().find(|(key, _)| key == name)?;
            Some(value.into_owned())
        };
        let result = if get("state").as_deref() != Some(self.state.as_str()) {
            None
        } else if let Some(error) = get("error") {
            Some(Err(format!("The sign-in was refused: {error}")))
        } else {
            get("code").map(Ok)
        };
        let (status, text) = match &result {
            Some(Ok(_)) => (
                "200 OK",
                "Signed in. You can close this page and go back to Tiddly.",
            ),
            Some(Err(_)) => (
                "200 OK",
                "Tiddly was not signed in. You can close this page.",
            ),
            None => ("404 Not Found", ""),
        };
        let _ = write!(
            stream,
            "HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\n\
             Content-Length: {}\r\nConnection: close\r\n\r\n{text}",
            text.len()
        );
        result
    }
}
