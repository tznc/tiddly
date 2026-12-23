//! Lets the MCP server process (`tiddly --mcp-server`, a child of an agent CLI) call
//! back into the running app, so agent tools can return real results.
//!
//! The app listens on `127.0.0.1:<random port>`. Each agent run gets its own token,
//! bound to the window (and so the wiki) that started the run. A call is
//! `POST /tool` with `authorization: Bearer <token>` and a JSON body
//! `{"name": ..., "arguments": {...}}`. The app hands the call to an executor (which
//! forwards it to the wiki iframe) and holds the HTTP response open until
//! [`ToolChannel::reply`] delivers the result.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use crypto_box::aead::{rand_core::RngCore, OsRng};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const URL_ENV: &str = "TIDDLY_TOOL_URL";
pub const TOKEN_ENV: &str = "TIDDLY_TOOL_TOKEN";
/// Long enough for a tool that waits on the user (the review dialog).
const REPLY_TIMEOUT: Duration = Duration::from_secs(600);
const MAX_BODY: usize = 8 * 1024 * 1024;

/// One tool call, as handed to the executor.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ToolRequest {
    pub id: u64,
    pub name: String,
    pub arguments: Value,
}

#[derive(Debug, Deserialize)]
struct CallBody {
    name: String,
    #[serde(default)]
    arguments: Value,
}

/// Starts work for a call on the given window. The result arrives later through
/// [`ToolChannel::reply`]; returning an error fails the call at once.
pub type Executor = dyn Fn(&str, ToolRequest) -> Result<(), String> + Send + Sync;

type Reply = Result<Value, String>;

pub struct ToolChannel {
    url: String,
    tokens: Mutex<HashMap<String, String>>,
    pending: Mutex<HashMap<u64, Sender<Reply>>>,
    next_id: AtomicU64,
}

impl ToolChannel {
    /// Binds a random local port and serves calls on a background thread.
    pub fn start(executor: Arc<Executor>) -> Result<Arc<Self>, String> {
        let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let channel = Arc::new(Self {
            url: format!("http://127.0.0.1:{port}/tool"),
            tokens: Mutex::new(HashMap::new()),
            pending: Mutex::new(HashMap::new()),
            next_id: AtomicU64::new(1),
        });
        let serving = channel.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let channel = serving.clone();
                let executor = executor.clone();
                std::thread::spawn(move || channel.serve(stream, &*executor));
            }
        });
        Ok(channel)
    }

    pub fn url(&self) -> &str {
        &self.url
    }

    /// A new token for an agent run started from `window_label`.
    pub fn issue_token(&self, window_label: &str) -> String {
        let mut bytes = [0u8; 32];
        OsRng.fill_bytes(&mut bytes);
        let token: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
        if let Ok(mut tokens) = self.tokens.lock() {
            tokens.insert(token.clone(), window_label.to_string());
        }
        token
    }

    pub fn revoke_token(&self, token: &str) {
        if let Ok(mut tokens) = self.tokens.lock() {
            tokens.remove(token);
        }
    }

    /// Delivers the result of call `id`. Unknown or finished ids are ignored.
    pub fn reply(&self, id: u64, result: Reply) {
        let sender = self
            .pending
            .lock()
            .ok()
            .and_then(|mut pending| pending.remove(&id));
        if let Some(sender) = sender {
            let _ = sender.send(result);
        }
    }

    fn call(&self, token: &str, body: CallBody, executor: &Executor) -> Reply {
        let label = self
            .tokens
            .lock()
            .map_err(|e| e.to_string())?
            .get(token)
            .cloned()
            .ok_or("unauthorized")?;
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (sender, receiver) = channel();
        self.pending
            .lock()
            .map_err(|e| e.to_string())?
            .insert(id, sender);
        let request = ToolRequest {
            id,
            name: body.name,
            arguments: body.arguments,
        };
        if let Err(error) = executor(&label, request) {
            self.reply(id, Err(error));
        }
        let result = receiver
            .recv_timeout(REPLY_TIMEOUT)
            .unwrap_or_else(|_| Err("The app did not answer the tool call in time.".into()));
        self.pending.lock().map_err(|e| e.to_string())?.remove(&id);
        result
    }

    fn serve(&self, stream: TcpStream, executor: &Executor) {
        let mut reader = BufReader::new(match stream.try_clone() {
            Ok(stream) => stream,
            Err(_) => return,
        });
        let (status, body) = match read_request(&mut reader) {
            Err(error) => (400, json!({ "ok": false, "error": error })),
            Ok((token, body)) => match self.call(&token, body, executor) {
                Err(error) if error == "unauthorized" => {
                    (401, json!({ "ok": false, "error": error }))
                }
                Err(error) => (200, json!({ "ok": false, "error": error })),
                Ok(result) => (200, json!({ "ok": true, "result": result })),
            },
        };
        let text = body.to_string();
        let mut stream = stream;
        let _ = write!(
            stream,
            "HTTP/1.1 {status} OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{text}",
            text.len()
        );
    }
}

fn read_request(reader: &mut impl BufRead) -> Result<(String, CallBody), String> {
    let mut line = String::new();
    reader.read_line(&mut line).map_err(|e| e.to_string())?;
    if !line.starts_with("POST /tool ") {
        return Err("expected POST /tool".into());
    }
    let (mut token, mut length) = (String::new(), 0usize);
    loop {
        line.clear();
        reader.read_line(&mut line).map_err(|e| e.to_string())?;
        let header = line.trim_end();
        if header.is_empty() {
            break;
        }
        let Some((name, value)) = header.split_once(':') else {
            continue;
        };
        match name.trim().to_ascii_lowercase().as_str() {
            "authorization" => token = value.trim().trim_start_matches("Bearer ").to_string(),
            "content-length" => length = value.trim().parse().map_err(|_| "bad content-length")?,
            _ => {}
        }
    }
    if length > MAX_BODY {
        return Err("body too large".into());
    }
    let mut body = vec![0u8; length];
    reader.read_exact(&mut body).map_err(|e| e.to_string())?;
    let body = serde_json::from_slice(&body).map_err(|e| format!("bad body: {e}"))?;
    Ok((token, body))
}

/// The MCP-process side: posts one call to the app and returns its result.
pub fn forward(url: &str, token: &str, name: &str, arguments: Value) -> Result<Value, String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .proxy(None)
        .timeout_global(Some(REPLY_TIMEOUT + Duration::from_secs(5)))
        .build()
        .into();
    let mut response = agent
        .post(url)
        .header("authorization", &format!("Bearer {token}"))
        .send_json(json!({ "name": name, "arguments": arguments }))
        .map_err(|e| format!("Tiddly is not reachable: {e}"))?;
    let body: Value = response.body_mut().read_json().map_err(|e| e.to_string())?;
    if body["ok"] == Value::Bool(true) {
        Ok(body["result"].clone())
    } else {
        Err(body["error"]
            .as_str()
            .unwrap_or("Tool call failed")
            .to_string())
    }
}

/// A channel that answers every call with the window label and the call it got.
#[cfg(test)]
pub(crate) fn echo_channel() -> Arc<ToolChannel> {
    let slot: Arc<Mutex<Option<Arc<ToolChannel>>>> = Arc::new(Mutex::new(None));
    let for_executor = slot.clone();
    let executor: Arc<Executor> = Arc::new(move |label: &str, request: ToolRequest| {
        let channel = for_executor.lock().unwrap().clone().unwrap();
        let label = label.to_string();
        std::thread::spawn(move || {
            let answer =
                json!({ "label": label, "name": request.name, "arguments": request.arguments });
            channel.reply(request.id, Ok(answer));
        });
        Ok(())
    });
    let channel = ToolChannel::start(executor).expect("start");
    *slot.lock().unwrap() = Some(channel.clone());
    channel
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn forwards_a_call_to_the_window_that_owns_the_token() {
        let channel = echo_channel();
        let token = channel.issue_token("main");
        let result = forward(
            channel.url(),
            &token,
            "plugin_list",
            json!({ "query": "inbox" }),
        )
        .expect("call");
        assert_eq!(
            result,
            json!({ "label": "main", "name": "plugin_list", "arguments": { "query": "inbox" } })
        );
    }

    #[test]
    fn refuses_unknown_and_revoked_tokens() {
        let channel = echo_channel();
        assert_eq!(
            forward(channel.url(), "nope", "plugin_list", json!({})),
            Err("unauthorized".into())
        );
        let token = channel.issue_token("main");
        channel.revoke_token(&token);
        assert_eq!(
            forward(channel.url(), &token, "plugin_list", json!({})),
            Err("unauthorized".into())
        );
    }

    #[test]
    fn executor_errors_fail_the_call() {
        let executor: Arc<Executor> =
            Arc::new(|_: &str, _: ToolRequest| Err("No wiki window is open.".into()));
        let channel = ToolChannel::start(executor).expect("start");
        let token = channel.issue_token("main");
        assert_eq!(
            forward(channel.url(), &token, "plugin_list", json!({})),
            Err("No wiki window is open.".into())
        );
    }

    #[test]
    fn tool_errors_come_back_as_errors() {
        let slot: Arc<Mutex<Option<Arc<ToolChannel>>>> = Arc::new(Mutex::new(None));
        let for_executor = slot.clone();
        let executor: Arc<Executor> = Arc::new(move |_: &str, request: ToolRequest| {
            let channel = for_executor.lock().unwrap().clone().unwrap();
            std::thread::spawn(move || channel.reply(request.id, Err("No such plugin".into())));
            Ok(())
        });
        let channel = ToolChannel::start(executor).expect("start");
        *slot.lock().unwrap() = Some(channel.clone());
        let token = channel.issue_token("main");
        assert_eq!(
            forward(channel.url(), &token, "plugin_read", json!({})),
            Err("No such plugin".into())
        );
    }
}
