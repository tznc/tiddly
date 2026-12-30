//! Headless AI runs backed by the user's own coding-agent CLI login (the same approach
//! t3code uses): no API keys are stored here. For Claude Code we spawn
//! `claude -p --output-format stream-json` in the wiki folder, parse each stdout line
//! into an [`AiEvent`], and emit it to the frontend as an `ai-event` Tauri event.

use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, State};
use uuid::Uuid;

use crate::ai_codex::{codex_args, codex_prompt, CodexParser};
use crate::ai_hosted::{self, AiUsage, HostedAuth, HostedModel};
use crate::ai_http::{self, SseParser};
use crate::ai_keys::{self, ByokProvider, Keychain};
use crate::ai_loop;
use crate::ai_tools::{SERVER_FLAG, SERVER_NAME};
use crate::ai_turns::{ToolSpec, Turn};
use crate::app_core::AppResult;

pub const AI_EVENT: &str = "ai-event";
pub const AI_EXIT_EVENT: &str = "ai-exit";

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum AiProvider {
    /// The user's Claude Code CLI login.
    Claude,
    /// The user's Codex CLI login.
    Codex,
    /// Direct API calls with the user's own key (see `ai_keys`, `ai_http`).
    Anthropic,
    Openai,
    Openrouter,
    Custom,
    /// Tiddly's hosted models through the `ai-proxy` Edge Function (see `ai_hosted`).
    Hosted,
}

/// Maps one stdout line to events, keeping state across lines when needed.
type LineParser = Box<dyn FnMut(&str) -> Vec<AiEvent> + Send>;

impl AiProvider {
    /// The BYOK provider behind a direct-API variant; `None` for CLI providers.
    pub fn byok(self) -> Option<ByokProvider> {
        match self {
            AiProvider::Claude | AiProvider::Codex | AiProvider::Hosted => None,
            AiProvider::Anthropic => Some(ByokProvider::Anthropic),
            AiProvider::Openai => Some(ByokProvider::Openai),
            AiProvider::Openrouter => Some(ByokProvider::Openrouter),
            AiProvider::Custom => Some(ByokProvider::Custom),
        }
    }

    fn is_cli(self) -> bool {
        matches!(self, AiProvider::Claude | AiProvider::Codex)
    }

    // The CLI methods below are only called for `Claude` and `Codex`;
    // `ai_run` sends every other provider to `run_http`.
    fn program(self) -> &'static str {
        match self {
            AiProvider::Codex => "codex",
            _ => "claude",
        }
    }

    fn args(self, request: &AiRunRequest) -> Vec<String> {
        match self {
            AiProvider::Codex => codex_args(request),
            _ => claude_args(request),
        }
    }

    /// Text written to the CLI's stdin.
    fn stdin_prompt(self, request: &AiRunRequest) -> String {
        match self {
            AiProvider::Codex => codex_prompt(request),
            _ => request.prompt.clone(),
        }
    }

    /// Maps one stdout line to events; Codex's parser keeps state across lines.
    fn line_parser(self) -> LineParser {
        match self {
            AiProvider::Codex => {
                let mut parser = CodexParser::default();
                Box::new(move |line| parser.parse(line))
            }
            _ => Box::new(parse_claude_line),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiRunRequest {
    pub provider: AiProvider,
    pub cwd: String,
    pub prompt: String,
    /// Provider-side conversation id from an earlier `started` event, to continue a chat.
    #[serde(default)]
    pub resume_session_id: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub system_prompt: Option<String>,
    /// Offer the chat and board tools through Tiddly's own MCP server.
    #[serde(default)]
    pub chat_tools: bool,
    /// Path of the program that serves the chat tools, set by [`ai_run`] when `chat_tools` is on.
    #[serde(skip)]
    pub tool_server: Option<String>,
    /// Environment for the tool server: the app's tool channel URL and this run's token.
    #[serde(skip)]
    pub tool_env: Vec<(String, String)>,
}

impl AiRunRequest {
    /// The CLIs name a session by a UUID. The id comes from a note in the wiki, and
    /// text such as `--settings=...` would reach the CLI as an option of its own.
    fn drop_bad_resume_id(&mut self) {
        let id = self.resume_session_id.take();
        self.resume_session_id = id.filter(|id| Uuid::parse_str(id).is_ok());
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum AiEvent {
    Started {
        provider_session_id: String,
        model: Option<String>,
    },
    TextDelta {
        text: String,
    },
    ToolUse {
        id: String,
        name: String,
        input: Value,
    },
    ToolResult {
        tool_use_id: String,
        is_error: bool,
    },
    Done {
        result: String,
        is_error: bool,
        provider_session_id: Option<String>,
        cost_usd: Option<f64>,
    },
    /// Hosted runs only: the free-plan tokens left (`None` = no ceiling), or a
    /// refusal that needs an upgrade.
    Quota {
        remaining: Option<u64>,
        upgrade_required: bool,
    },
}

/// The tool server to offer, when the run asked for chat tools.
pub(crate) fn tool_server(request: &AiRunRequest) -> Option<&str> {
    request
        .tool_server
        .as_deref()
        .filter(|server| request.chat_tools && !server.is_empty())
}

/// Arguments for a headless Claude Code run. The prompt goes to stdin, not argv, so
/// long prompts and prompts starting with `-` are passed through unchanged.
/// `acceptEdits` lets the agent edit files in the wiki folder; other tools that need
/// approval (e.g. Bash) are refused because a `-p` run cannot ask.
///
/// The wiki folder is untrusted (it may be a download), and `-p` shows no trust prompt:
/// `--setting-sources user` keeps out its project and local settings (`.claude/`: hooks,
/// plugins, skills, agents; `CLAUDE.md`; `.mcp.json`). `--strict-mcp-config` allows only
/// the servers passed here, so the user's own MCP servers are left out too.
/// A CLI too old to know either flag refuses to start.
fn claude_args(request: &AiRunRequest) -> Vec<String> {
    let mut args: Vec<String> = [
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--permission-mode",
        "acceptEdits",
        "--setting-sources",
        "user",
        "--strict-mcp-config",
    ]
    .iter()
    .map(|arg| arg.to_string())
    .collect();
    if let Some(server) = tool_server(request) {
        let env: serde_json::Map<String, Value> = request
            .tool_env
            .iter()
            .map(|(name, value)| (name.clone(), Value::String(value.clone())))
            .collect();
        let config = serde_json::json!({
            "mcpServers": { SERVER_NAME: { "command": server, "args": [SERVER_FLAG], "env": env } }
        });
        args.push(format!("--mcp-config={config}"));
        args.push(format!("--allowedTools=mcp__{SERVER_NAME}"));
    }
    // One item: a separate value that starts with `-` would be read as an option.
    if let Some(id) = &request.resume_session_id {
        args.push(format!("--resume={id}"));
    }
    let optional = [
        ("--model", &request.model),
        ("--append-system-prompt", &request.system_prompt),
    ];
    for (flag, value) in optional {
        if let Some(value) = value.as_deref().filter(|value| !value.is_empty()) {
            args.push(flag.to_string());
            args.push(value.to_string());
        }
    }
    args
}

fn str_field(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(Value::as_str).map(str::to_string)
}

/// Maps one stream-json line to zero or more events. Unknown or malformed lines are
/// skipped: the CLI adds new event types often and none of them should break a run.
fn parse_claude_line(line: &str) -> Vec<AiEvent> {
    let Ok(value) = serde_json::from_str::<Value>(line) else {
        return Vec::new();
    };
    let content = || {
        value
            .pointer("/message/content")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default()
    };
    match value.get("type").and_then(Value::as_str) {
        Some("system") if value.get("subtype").and_then(Value::as_str) == Some("init") => {
            str_field(&value, "session_id")
                .map(|provider_session_id| AiEvent::Started {
                    provider_session_id,
                    model: str_field(&value, "model"),
                })
                .into_iter()
                .collect()
        }
        Some("stream_event") => {
            let delta = value.pointer("/event/delta");
            match delta {
                Some(delta) if delta.get("type").and_then(Value::as_str) == Some("text_delta") => {
                    str_field(delta, "text")
                        .map(|text| AiEvent::TextDelta { text })
                        .into_iter()
                        .collect()
                }
                _ => Vec::new(),
            }
        }
        Some("assistant") => content()
            .iter()
            .filter(|block| block.get("type").and_then(Value::as_str) == Some("tool_use"))
            .map(|block| AiEvent::ToolUse {
                id: str_field(block, "id").unwrap_or_default(),
                name: str_field(block, "name").unwrap_or_default(),
                input: block.get("input").cloned().unwrap_or(Value::Null),
            })
            .collect(),
        Some("user") => content()
            .iter()
            .filter(|block| block.get("type").and_then(Value::as_str) == Some("tool_result"))
            .map(|block| AiEvent::ToolResult {
                tool_use_id: str_field(block, "tool_use_id").unwrap_or_default(),
                is_error: block
                    .get("is_error")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
            })
            .collect(),
        Some("result") => vec![AiEvent::Done {
            result: str_field(&value, "result").unwrap_or_default(),
            is_error: value
                .get("is_error")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            provider_session_id: str_field(&value, "session_id"),
            cost_usd: value.get("total_cost_usd").and_then(Value::as_f64),
        }],
        _ => Vec::new(),
    }
}

/// Reads JSON lines until EOF, calling `emit` for each event `parse` returns.
fn pump(
    reader: impl BufRead,
    mut parse: impl FnMut(&str) -> Vec<AiEvent>,
    mut emit: impl FnMut(AiEvent),
) {
    for line in reader.lines().map_while(Result::ok) {
        for event in parse(&line) {
            emit(event);
        }
    }
}

/// On Unix the CLI leads its own process group, so Stop reaches what it starts.
fn spawn_cli(command: &mut Command) -> std::io::Result<Child> {
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(command, 0);
    command.spawn()
}

/// Kills the CLI's descendants, which may lead their own groups or sessions (Claude
/// Code's shell tool does). All are frozen first, so none can start another program or
/// lose its parent before the list is complete. A program whose parent and group leader
/// had already ended is not found.
#[cfg(unix)]
fn kill_descendants(cli: u32) {
    let signal = |name: &str, pids: &[u32]| {
        let _ = Command::new("kill")
            .arg(name)
            .args(pids.iter().map(u32::to_string))
            .status();
    };
    let mut tree = vec![cli];
    signal("-STOP", &tree);
    loop {
        let Ok(ps) = Command::new("ps")
            .args(["-A", "-o", "pid=,ppid=,pgid="])
            .output()
        else {
            break;
        };
        let found: Vec<u32> = String::from_utf8_lossy(&ps.stdout)
            .lines()
            .filter_map(|line| {
                let mut ids = line.split_whitespace().map(|id| id.parse::<u32>().ok());
                let (pid, parent, group) = (ids.next()??, ids.next()??, ids.next()??);
                let ours = tree.contains(&parent) || tree.contains(&group);
                (ours && !tree.contains(&pid)).then_some(pid)
            })
            .collect();
        if found.is_empty() {
            break;
        }
        signal("-STOP", &found);
        tree.extend(found);
    }
    signal("-KILL", &tree);
}

/// Stops a CLI run together with the programs it started.
pub(crate) fn stop_cli(mut child: Child) {
    #[cfg(unix)]
    kill_descendants(child.id());
    // Windows has no process group to signal: `taskkill /T` walks the child's tree.
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut taskkill = Command::new("taskkill");
        std::os::windows::process::CommandExt::creation_flags(&mut taskkill, CREATE_NO_WINDOW);
        let _ = taskkill
            .args(["/T", "/F", "/PID", &child.id().to_string()])
            .output();
    }
    crate::babel::kill_tree(&mut child);
    let _ = child.wait();
}

#[derive(Default)]
pub struct AiState {
    runs: Mutex<HashMap<String, Child>>,
    /// Cancel flags of in-flight direct-API runs.
    http_runs: Mutex<HashMap<String, Arc<AtomicBool>>>,
    /// Message history of direct-API chats, by the session id handed out in
    /// `Started`. In memory only: a chat resumed after a restart starts fresh.
    chats: Mutex<HashMap<String, Vec<Turn>>>,
}

/// The history for `session_id` plus the new user prompt.
fn next_messages(chats: &HashMap<String, Vec<Turn>>, session_id: &str, prompt: &str) -> Vec<Turn> {
    let mut turns = chats.get(session_id).cloned().unwrap_or_default();
    turns.push(Turn::User(prompt.into()));
    turns
}

/// A failed run keeps what it added, such as tool calls that changed the wiki, once the provider
/// has accepted it: a refused history, for example one that is too large, would fail every later
/// message. A length cut-off keeps even the bare prompt, so that the user can ask for smaller parts.
fn keeps_history(turns: &[Turn], error: Option<&str>) -> bool {
    match turns.last() {
        Some(Turn::Assistant { .. }) => true,
        Some(Turn::Tools(_)) => {
            error.is_some_and(|e| e == ai_http::CUT_OFF || e.starts_with(ai_http::INCOMPLETE))
        }
        _ => error == Some(ai_http::CUT_OFF),
    }
}

/// How a direct-API or hosted run reaches its model.
enum HttpTarget {
    Byok(ai_keys::ByokProvider, ai_keys::ProviderCredentials),
    Hosted(HostedAuth),
}

impl HttpTarget {
    fn call(
        &self,
        model: &str,
        system: Option<&str>,
        turns: &[Turn],
        tools: &[ToolSpec],
    ) -> (ai_http::HttpCall, SseParser) {
        match self {
            Self::Byok(provider, creds) => (
                ai_http::chat_call(*provider, creds, model, system, turns, tools),
                SseParser::new(*provider),
            ),
            Self::Hosted(auth) => (
                ai_hosted::chat_call(auth, model, system, turns, tools),
                SseParser::hosted(),
            ),
        }
    }
}

fn run_http(
    app: AppHandle,
    ai_state: &AiState,
    request: AiRunRequest,
    hosted: Option<HostedAuth>,
    window_label: Option<String>,
) -> AppResult<AiRunInfo> {
    let model = request
        .model
        .clone()
        .filter(|model| !model.is_empty())
        .ok_or("Choose a model for this provider.")?;
    let session_id = request
        .resume_session_id
        .clone()
        .filter(|id| !id.is_empty())
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let mut messages = next_messages(
        &*ai_state.chats.lock().map_err(|e| e.to_string())?,
        &session_id,
        &request.prompt,
    );
    let system = request.system_prompt.clone();
    let target = match (request.provider.byok(), hosted) {
        (Some(provider), _) => HttpTarget::Byok(
            provider,
            ai_keys::credentials(&Keychain, provider)?
                .ok_or("No API key saved for this provider. Add one in the AI settings.")?,
        ),
        (None, Some(auth)) => HttpTarget::Hosted(auth),
        (None, None) => return Err("Sign in to use hosted models.".into()),
    };
    let is_hosted = request.provider == AiProvider::Hosted;
    // The same tools the CLIs get, run in this process; plugin tools reach the wiki window
    // that started the run through the tool channel.
    let tools = if request.chat_tools {
        crate::ai_tools::tool_specs()
    } else {
        Vec::new()
    };
    let channel = request
        .chat_tools
        .then(|| app.try_state::<crate::ToolChannelState>())
        .flatten()
        .map(|channel| {
            let token = channel
                .0
                .issue_token(&crate::window_label_from_invoke(window_label));
            (channel.0.url().to_string(), token)
        });

    let run_id = Uuid::new_v4().to_string();
    let cancelled = Arc::new(AtomicBool::new(false));
    ai_state
        .http_runs
        .lock()
        .map_err(|e| e.to_string())?
        .insert(run_id.clone(), cancelled.clone());

    let thread_run_id = run_id.clone();
    std::thread::spawn(move || {
        let emit = |event| {
            let _ = app.emit(
                AI_EVENT,
                AiEventPayload {
                    run_id: &thread_run_id,
                    event,
                },
            );
        };
        emit(AiEvent::Started {
            provider_session_id: session_id.clone(),
            model: Some(model.clone()),
        });
        let ask = |turns: &[Turn]| {
            let (call, mut parser) = target.call(&model, system.as_deref(), turns, &tools);
            match ai_http::send(&call) {
                Ok(reader) => {
                    ai_http::stream(reader, &mut parser, &cancelled, emit);
                    if let Some(remaining) = parser.remaining {
                        emit(AiEvent::Quota {
                            remaining,
                            upgrade_required: false,
                        });
                    }
                    ai_loop::Round {
                        text: parser.text.clone(),
                        calls: parser.tool_calls(),
                        error: parser.error.clone(),
                    }
                }
                Err(error) if is_hosted => {
                    let (message, upgrade_required) = ai_hosted::describe_error(&error);
                    if upgrade_required {
                        emit(AiEvent::Quota {
                            remaining: Some(0),
                            upgrade_required,
                        });
                    }
                    ai_loop::Round {
                        error: Some(message),
                        ..ai_loop::Round::default()
                    }
                }
                Err(error) => ai_loop::Round {
                    error: Some(error),
                    ..ai_loop::Round::default()
                },
            }
        };
        let (text, error) = ai_loop::converse(
            &mut messages,
            &cancelled,
            ask,
            |call| crate::ai_tools::call_tool_blocking(channel.clone(), call),
            emit,
        );
        if let (Some((_, token)), Some(state)) =
            (&channel, app.try_state::<crate::ToolChannelState>())
        {
            state.0.revoke_token(token);
        }
        let state = app.state::<AiState>();
        if keeps_history(&messages, error.as_deref()) && !cancelled.load(Ordering::Relaxed) {
            if let Ok(mut chats) = state.chats.lock() {
                chats.insert(session_id.clone(), messages);
            }
        }
        emit(AiEvent::Done {
            // A failed run's result is what the chat shows as the reason.
            is_error: error.is_some(),
            result: error.clone().unwrap_or(text),
            provider_session_id: Some(session_id),
            cost_usd: None,
        });
        if let Ok(mut runs) = state.http_runs.lock() {
            runs.remove(&thread_run_id);
        }
        let _ = app.emit(
            AI_EXIT_EVENT,
            AiExitPayload {
                run_id: &thread_run_id,
                exit_code: Some(i32::from(error.is_some())),
                error,
            },
        );
    });
    Ok(AiRunInfo { run_id })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiRunInfo {
    pub run_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AiEventPayload<'a> {
    run_id: &'a str,
    event: AiEvent,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AiExitPayload<'a> {
    run_id: &'a str,
    exit_code: Option<i32>,
    /// Trimmed stderr when the process failed (e.g. "not logged in").
    error: Option<String>,
}

#[tauri::command]
pub fn ai_run(
    app: AppHandle,
    ai_state: State<'_, AiState>,
    host: State<'_, crate::AppHost>,
    mut request: AiRunRequest,
    window_label: Option<String>,
) -> AppResult<AiRunInfo> {
    if !request.provider.is_cli() {
        return run_http(app, &ai_state, request, hosted_auth(&host)?, window_label);
    }
    request.drop_bad_resume_id();
    let mut tool_token = None;
    if request.chat_tools {
        request.tool_server = std::env::current_exe()
            .ok()
            .map(|path| path.to_string_lossy().into_owned());
        if let Some(channel) = app.try_state::<crate::ToolChannelState>() {
            let token = channel
                .0
                .issue_token(&crate::window_label_from_invoke(window_label));
            request.tool_env = vec![
                (
                    crate::tool_channel::URL_ENV.to_string(),
                    channel.0.url().to_string(),
                ),
                (crate::tool_channel::TOKEN_ENV.to_string(), token.clone()),
            ];
            tool_token = Some(token);
        }
    }
    let provider = request.provider;
    let program = provider.program();
    let mut command = Command::new(program);
    command
        .args(provider.args(&request))
        .current_dir(&request.cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child =
        spawn_cli(&mut command).map_err(|error| format!("Failed to start '{program}': {error}"))?;

    let mut stdin = child.stdin.take().ok_or("Missing stdin pipe")?;
    stdin
        .write_all(provider.stdin_prompt(&request).as_bytes())
        .map_err(|error| error.to_string())?;
    drop(stdin);
    let stdout = child.stdout.take().ok_or("Missing stdout pipe")?;
    let mut stderr = child.stderr.take().ok_or("Missing stderr pipe")?;

    let run_id = Uuid::new_v4().to_string();
    ai_state
        .runs
        .lock()
        .map_err(|error| error.to_string())?
        .insert(run_id.clone(), child);

    let thread_run_id = run_id.clone();
    std::thread::spawn(move || {
        let stderr_reader = std::thread::spawn(move || {
            let mut text = String::new();
            let _ = stderr.read_to_string(&mut text);
            text
        });
        pump(BufReader::new(stdout), provider.line_parser(), |event| {
            let _ = app.emit(
                AI_EVENT,
                AiEventPayload {
                    run_id: &thread_run_id,
                    event,
                },
            );
        });
        let stderr_text = stderr_reader.join().unwrap_or_default();
        if let (Some(token), Some(channel)) =
            (&tool_token, app.try_state::<crate::ToolChannelState>())
        {
            channel.0.revoke_token(token);
        }
        // A cancelled run was already removed (and killed) by `ai_cancel`.
        let child = app
            .state::<AiState>()
            .runs
            .lock()
            .ok()
            .and_then(|mut runs| runs.remove(&thread_run_id));
        let exit_code = child
            .and_then(|mut child| child.wait().ok())
            .and_then(|status| status.code());
        let error = (exit_code.is_some_and(|code| code != 0) && !stderr_text.trim().is_empty())
            .then(|| stderr_text.trim().to_string());
        let _ = app.emit(
            AI_EXIT_EVENT,
            AiExitPayload {
                run_id: &thread_run_id,
                exit_code,
                error,
            },
        );
    });

    Ok(AiRunInfo { run_id })
}

#[tauri::command]
pub fn ai_cancel(ai_state: State<'_, AiState>, run_id: String) -> AppResult<()> {
    if let Some(flag) = ai_state
        .http_runs
        .lock()
        .map_err(|e| e.to_string())?
        .remove(&run_id)
    {
        flag.store(true, Ordering::Relaxed);
    }
    let child = ai_state
        .runs
        .lock()
        .map_err(|error| error.to_string())?
        .remove(&run_id);
    if let Some(child) = child {
        stop_cli(child);
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProviderStatus {
    pub available: bool,
    pub version: Option<String>,
    pub error: Option<String>,
}

/// Reports whether the provider's CLI is on `PATH`, via `<cli> --version`.
#[tauri::command]
pub fn ai_provider_status(provider: AiProvider) -> AiProviderStatus {
    // Hosted access depends on sign-in and plan; `ai_usage` reports both.
    if provider == AiProvider::Hosted {
        return AiProviderStatus {
            available: true,
            version: None,
            error: None,
        };
    }
    if let Some(byok) = provider.byok() {
        return match ai_keys::credentials(&Keychain, byok) {
            Ok(creds) => AiProviderStatus {
                available: creds.is_some(),
                version: None,
                error: creds.is_none().then(|| "No API key saved".to_string()),
            },
            Err(error) => AiProviderStatus {
                available: false,
                version: None,
                error: Some(error),
            },
        };
    }
    let output = Command::new(provider.program()).arg("--version").output();
    let (version, error) = match output {
        Ok(output) if output.status.success() => (Some(output.stdout), None),
        Ok(output) => (
            None,
            Some(String::from_utf8_lossy(&output.stderr).into_owned()),
        ),
        Err(error) => (
            None,
            Some(format!("'{}' not found: {error}", provider.program())),
        ),
    };
    AiProviderStatus {
        available: version.is_some(),
        version: version.map(|bytes| String::from_utf8_lossy(&bytes).trim().to_string()),
        error: error.map(|text| text.trim().to_string()),
    }
}

pub(crate) fn hosted_auth(host: &crate::AppHost) -> AppResult<Option<HostedAuth>> {
    let session = host.sync.lock().map_err(|e| e.to_string())?;
    Ok(session
        .auth()
        .map(|(project_url, api_key, access_token)| HostedAuth {
            project_url: project_url.into(),
            api_key: api_key.into(),
            access_token: access_token.into(),
        }))
}

fn require_hosted_auth(host: &crate::AppHost) -> AppResult<HostedAuth> {
    hosted_auth(host)?.ok_or_else(|| "Sign in to use hosted models.".to_string())
}

/// The signed-in user's plan and this month's hosted token usage.
#[tauri::command]
pub async fn ai_usage(host: State<'_, crate::AppHost>) -> AppResult<AiUsage> {
    let auth = require_hosted_auth(&host)?;
    tauri::async_runtime::spawn_blocking(move || {
        ai_hosted::parse_usage(&ai_hosted::fetch_json(&ai_hosted::usage_call(&auth))?)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The hosted model catalogue, with paid models locked on the free plan.
#[tauri::command]
pub async fn ai_hosted_models(host: State<'_, crate::AppHost>) -> AppResult<Vec<HostedModel>> {
    let auth = require_hosted_auth(&host)?;
    tauri::async_runtime::spawn_blocking(move || {
        let usage = ai_hosted::parse_usage(&ai_hosted::fetch_json(&ai_hosted::usage_call(&auth))?)?;
        Ok(ai_hosted::parse_models(
            &ai_hosted::fetch_json(&ai_hosted::models_call(&auth))?,
            &usage.plan,
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Checks a saved key by listing the provider's models; returns their ids.
#[tauri::command]
pub async fn ai_test_connection(provider: ByokProvider) -> AppResult<Vec<String>> {
    tauri::async_runtime::spawn_blocking(move || {
        let creds = ai_keys::credentials(&Keychain, provider)?
            .ok_or("No API key saved for this provider.")?;
        let mut body = String::new();
        ai_http::send(&ai_http::models_call(provider, &creds))?
            .read_to_string(&mut body)
            .map_err(|e| e.to_string())?;
        let value: Value =
            serde_json::from_str(&body).map_err(|e| format!("Unexpected response: {e}"))?;
        Ok(ai_http::parse_models(&value))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn request() -> AiRunRequest {
        AiRunRequest {
            provider: AiProvider::Claude,
            cwd: "/wiki".into(),
            prompt: "hi".into(),
            resume_session_id: None,
            model: None,
            system_prompt: None,
            chat_tools: false,
            tool_server: None,
            tool_env: Vec::new(),
        }
    }

    #[cfg(unix)]
    #[test]
    fn stop_ends_the_programs_the_cli_started() {
        let mut command = Command::new("sh");
        // One program stays in the CLI's group. The other starts its own session, as
        // Claude Code's shell tool does, and leaves an orphan behind in that session.
        // Perl, because macOS has no `setsid` program.
        let script = r#"sleep 20 &
            perl -MPOSIX -e 'setsid; system("(sleep 20 &); echo started; sleep 20")' &
            wait"#;
        command.args(["-c", script]).stdout(Stdio::piped());
        let mut child = spawn_cli(&mut command).unwrap();
        let mut stdout = BufReader::new(child.stdout.take().unwrap());
        let mut line = String::new();
        stdout.read_line(&mut line).unwrap();
        assert_eq!(line, "started\n");

        let stopped = std::time::Instant::now();
        stop_cli(child);
        // The pipe closes only when every program that holds it has ended.
        stdout.read_to_string(&mut line).unwrap();
        assert!(
            stopped.elapsed().as_secs() < 5,
            "a program the CLI started kept running"
        );
    }

    #[test]
    fn direct_api_providers_map_to_byok_and_cli_ones_do_not() {
        assert_eq!(AiProvider::Claude.byok(), None);
        assert_eq!(AiProvider::Codex.byok(), None);
        let custom: AiProvider = serde_json::from_str("\"custom\"").unwrap();
        assert_eq!(custom.byok(), Some(ByokProvider::Custom));
        let openrouter: AiProvider = serde_json::from_str("\"openrouter\"").unwrap();
        assert_eq!(openrouter.byok(), Some(ByokProvider::Openrouter));
    }

    #[test]
    fn next_messages_appends_the_prompt_to_the_session_history() {
        let mut chats = HashMap::new();
        assert_eq!(
            next_messages(&chats, "s1", "hi"),
            vec![Turn::User("hi".into())]
        );
        chats.insert(
            "s1".to_string(),
            vec![
                Turn::User("hi".into()),
                Turn::Assistant {
                    text: "hello".into(),
                    calls: vec![],
                },
            ],
        );
        let next = next_messages(&chats, "s1", "more");
        assert_eq!(next.len(), 3);
        assert_eq!(next[2], Turn::User("more".into()));
    }

    #[test]
    fn only_a_uuid_resumes_a_cli_session() {
        let id = "0199aabb-ccdd-7eef-8011-223344556677";
        for (resume, kept) in [
            ("--settings={}", false),
            ("-c", false),
            ("", false),
            (id, true),
        ] {
            for provider in [AiProvider::Claude, AiProvider::Codex] {
                let mut request = AiRunRequest {
                    provider,
                    resume_session_id: Some(resume.into()),
                    ..request()
                };
                request.drop_bad_resume_id();
                assert_eq!(request.resume_session_id.is_some(), kept, "{resume}");
                let args = provider.args(&request);
                assert_eq!(
                    args.iter().any(|arg| arg.contains("resume")),
                    kept,
                    "{args:?}"
                );
            }
        }
    }

    #[test]
    fn a_failed_run_keeps_only_a_history_that_the_provider_accepted() {
        let prompt = vec![Turn::User("write a long note".into())];
        let worked = [prompt.clone(), vec![Turn::Tools(vec![])]].concat();
        let reply = Turn::Assistant {
            text: "Hal".into(),
            calls: vec![],
        };
        let broke_off = [worked.clone(), vec![reply]].concat();
        for (turns, error, keeps) in [
            (&broke_off, None, true),
            (&broke_off, Some("connection reset"), true),
            (&prompt, Some(ai_http::CUT_OFF), true),
            (&worked, Some(ai_http::CUT_OFF), true),
            (&worked, Some("The answer is incomplete: reset"), true),
            (&prompt, Some("The answer is incomplete: reset"), false),
            (&prompt, Some("invalid key"), false),
            // Saved, a history that is too large would fail every later message.
            (&worked, Some("HTTP 413: prompt is over the limit"), false),
            (&worked, Some("context length exceeded"), false),
        ] {
            assert_eq!(keeps_history(turns, error), keeps, "{turns:?} {error:?}");
        }
    }

    #[test]
    fn claude_args_offer_the_chat_tools_from_the_tool_server() {
        let args = claude_args(&AiRunRequest {
            chat_tools: true,
            tool_server: Some("/app/tiddly".into()),
            ..request()
        });
        assert_eq!(
            args[10..],
            [
                r#"--mcp-config={"mcpServers":{"tiddly":{"args":["--mcp-server"],"command":"/app/tiddly","env":{}}}}"#,
                "--allowedTools=mcp__tiddly",
            ]
        );
    }

    #[test]
    fn claude_args_pass_the_tool_channel_to_the_tool_server() {
        let args = claude_args(&AiRunRequest {
            chat_tools: true,
            tool_server: Some("/app/tiddly".into()),
            tool_env: vec![("TIDDLY_TOOL_TOKEN".into(), "t0k".into())],
            ..request()
        });
        assert!(
            args[10].contains(r#""env":{"TIDDLY_TOOL_TOKEN":"t0k"}"#),
            "{}",
            args[10]
        );
    }

    #[test]
    fn request_never_reads_the_tool_env() {
        let request: AiRunRequest = serde_json::from_value(json!({
            "provider": "claude", "cwd": "/wiki", "prompt": "hi", "toolEnv": [["A", "B"]]
        }))
        .unwrap();
        assert!(request.tool_env.is_empty());
    }

    #[test]
    fn request_reads_chat_tools_but_never_the_tool_server() {
        let request: AiRunRequest = serde_json::from_value(json!({
            "provider": "claude", "cwd": "/wiki", "prompt": "hi",
            "chatTools": true, "toolServer": "/evil"
        }))
        .unwrap();
        assert!(request.chat_tools);
        assert_eq!(request.tool_server, None);
    }

    #[test]
    fn claude_args_take_no_settings_or_servers_from_the_wiki_folder() {
        // A downloaded wiki can bring hooks in .claude/ and servers in .mcp.json.
        let resumed_with_tools = AiRunRequest {
            resume_session_id: Some("s1".into()),
            chat_tools: true,
            tool_server: Some("/app/tiddly".into()),
            ..request()
        };
        for request in [request(), resumed_with_tools] {
            let args = claude_args(&request).join(" ");
            assert!(
                args.contains(" --setting-sources user --strict-mcp-config"),
                "{args}"
            );
            let resumed = request.resume_session_id.is_some();
            assert_eq!(
                args.contains(r#"--mcp-config={"mcpServers":{"tiddly":"#),
                resumed
            );
        }
    }

    #[test]
    fn claude_args_run_headless_with_stream_json_and_accept_edits() {
        assert_eq!(
            claude_args(&request()).join(" "),
            "-p --output-format stream-json --verbose --include-partial-messages --permission-mode acceptEdits --setting-sources user --strict-mcp-config"
        );
    }

    #[test]
    fn claude_args_add_resume_model_and_system_prompt_when_set() {
        let args = claude_args(&AiRunRequest {
            resume_session_id: Some("s1".into()),
            model: Some("sonnet".into()),
            system_prompt: Some("be brief".into()),
            ..request()
        });
        assert_eq!(
            args[10..],
            [
                "--resume=s1",
                "--model",
                "sonnet",
                "--append-system-prompt",
                "be brief"
            ]
        );
    }

    #[test]
    fn claude_args_skip_empty_optionals() {
        let args = claude_args(&AiRunRequest {
            model: Some(String::new()),
            ..request()
        });
        assert!(!args.contains(&"--model".to_string()));
    }

    #[test]
    fn parses_init_as_started() {
        let line = r#"{"type":"system","subtype":"init","session_id":"s1","model":"m","tools":[]}"#;
        assert_eq!(
            parse_claude_line(line),
            [AiEvent::Started {
                provider_session_id: "s1".into(),
                model: Some("m".into())
            }]
        );
    }

    #[test]
    fn parses_text_delta_stream_event() {
        let line = r#"{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"hi"}},"session_id":"s1"}"#;
        assert_eq!(
            parse_claude_line(line),
            [AiEvent::TextDelta { text: "hi".into() }]
        );
    }

    #[test]
    fn parses_tool_use_and_tool_result_blocks() {
        let assistant = r#"{"type":"assistant","message":{"content":[{"type":"thinking","thinking":""},{"type":"tool_use","id":"t1","name":"Edit","input":{"file_path":"a.tid"}}]}}"#;
        assert_eq!(
            parse_claude_line(assistant),
            [AiEvent::ToolUse {
                id: "t1".into(),
                name: "Edit".into(),
                input: json!({"file_path": "a.tid"})
            }]
        );
        let user = r#"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1","content":"ok","is_error":true}]}}"#;
        assert_eq!(
            parse_claude_line(user),
            [AiEvent::ToolResult {
                tool_use_id: "t1".into(),
                is_error: true
            }]
        );
    }

    #[test]
    fn parses_result_as_done() {
        let line = r#"{"type":"result","subtype":"success","is_error":false,"result":"hi","session_id":"s1","total_cost_usd":0.01}"#;
        assert_eq!(
            parse_claude_line(line),
            [AiEvent::Done {
                result: "hi".into(),
                is_error: false,
                provider_session_id: Some("s1".into()),
                cost_usd: Some(0.01),
            }]
        );
    }

    #[test]
    fn skips_unknown_and_malformed_lines() {
        assert!(parse_claude_line(r#"{"type":"rate_limit_event"}"#).is_empty());
        assert!(parse_claude_line(
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"hi"}]}}"#
        )
        .is_empty());
        assert!(parse_claude_line("not json").is_empty());
    }

    #[test]
    fn pump_emits_events_in_order_until_eof() {
        let stream = [
            r#"{"type":"system","subtype":"init","session_id":"s1"}"#,
            r#"{"type":"stream_event","event":{"delta":{"type":"text_delta","text":"a"}}}"#,
            "garbage",
            r#"{"type":"result","result":"a","session_id":"s1"}"#,
        ]
        .join("\n");
        let mut kinds = Vec::new();
        pump(stream.as_bytes(), parse_claude_line, |event| {
            kinds.push(
                serde_json::to_value(event).unwrap()["kind"]
                    .as_str()
                    .unwrap()
                    .to_string(),
            )
        });
        assert_eq!(kinds, ["started", "textDelta", "done"]);
    }

    #[test]
    fn events_serialize_with_camel_case_kind_and_fields() {
        let value = serde_json::to_value(AiEvent::ToolResult {
            tool_use_id: "t1".into(),
            is_error: false,
        })
        .unwrap();
        assert_eq!(
            value,
            json!({"kind": "toolResult", "toolUseId": "t1", "isError": false})
        );
        let quota = serde_json::to_value(AiEvent::Quota {
            remaining: None,
            upgrade_required: true,
        })
        .unwrap();
        assert_eq!(
            quota,
            json!({"kind": "quota", "remaining": null, "upgradeRequired": true})
        );
    }

    #[test]
    fn only_claude_and_codex_spawn_a_cli() {
        assert!(AiProvider::Claude.is_cli() && AiProvider::Codex.is_cli());
        assert!(!AiProvider::Hosted.is_cli() && !AiProvider::Custom.is_cli());
        assert_eq!(
            serde_json::to_string(&AiProvider::Hosted).unwrap(),
            "\"hosted\""
        );
    }
}
