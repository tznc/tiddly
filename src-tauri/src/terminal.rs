//! Embedded terminal sessions for running AI coding agents (cursor / claude / codex)
//! scoped to the current wiki's working directory. Each session owns a PTY spawned
//! via `portable-pty`; output is streamed to the frontend as Tauri events and input
//! is written back through `terminal_write`.

use std::{
    collections::HashMap,
    io::{Read, Write},
    sync::Mutex,
};

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};
use uuid::Uuid;

use crate::app_core::AppResult;

/// Providers whose CLIs can be launched inside an embedded terminal session.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum AgentProvider {
    Cursor,
    Claude,
    Codex,
}

impl AgentProvider {
    /// Command run inside the PTY for this provider. Assumes the CLI is on `PATH`;
    /// no shell is required to launch it since `portable-pty` execs it directly.
    fn program(self) -> &'static str {
        match self {
            AgentProvider::Cursor => "cursor-agent",
            AgentProvider::Claude => "claude",
            AgentProvider::Codex => "codex",
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalSessionInfo {
    pub session_id: String,
    pub provider: AgentProvider,
    pub cwd: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalOutputPayload<'a> {
    session_id: &'a str,
    data: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TerminalExitPayload<'a> {
    session_id: &'a str,
}

pub const TERMINAL_OUTPUT_EVENT: &str = "terminal-output";
pub const TERMINAL_EXIT_EVENT: &str = "terminal-exit";

struct TerminalSession {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
    info: TerminalSessionInfo,
}

#[derive(Default)]
pub struct TerminalState {
    sessions: Mutex<HashMap<String, TerminalSession>>,
}

fn command_for_provider(provider: AgentProvider, cwd: &str) -> CommandBuilder {
    let mut cmd = CommandBuilder::new(provider.program());
    cmd.cwd(cwd);
    cmd
}

#[tauri::command]
pub fn terminal_spawn(
    app: AppHandle,
    terminal_state: State<'_, TerminalState>,
    provider: AgentProvider,
    cwd: String,
    cols: u16,
    rows: u16,
) -> AppResult<TerminalSessionInfo> {
    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|error| error.to_string())?;

    let cmd = command_for_provider(provider, &cwd);
    let child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|error| format!("Failed to start '{}': {error}", provider.program()))?;
    // Drop the slave end in this process once the child has it; keeping it open
    // would prevent EOF from ever reaching the reader thread on some platforms.
    drop(pair.slave);

    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|error| error.to_string())?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|error| error.to_string())?;

    let session_id = Uuid::new_v4().to_string();
    let info = TerminalSessionInfo {
        session_id: session_id.clone(),
        provider,
        cwd,
    };

    {
        let mut sessions = terminal_state
            .sessions
            .lock()
            .map_err(|error| error.to_string())?;
        sessions.insert(
            session_id.clone(),
            TerminalSession {
                master: pair.master,
                writer,
                child,
                info: info.clone(),
            },
        );
    }

    let reader_app = app.clone();
    let reader_session_id = session_id.clone();
    std::thread::spawn(move || {
        let mut buf = [0u8; 4096];
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    let chunk = String::from_utf8_lossy(&buf[..n]).into_owned();
                    let _ = reader_app.emit(
                        TERMINAL_OUTPUT_EVENT,
                        TerminalOutputPayload {
                            session_id: &reader_session_id,
                            data: chunk,
                        },
                    );
                }
                Err(_) => break,
            }
        }
        let _ = reader_app.emit(
            TERMINAL_EXIT_EVENT,
            TerminalExitPayload {
                session_id: &reader_session_id,
            },
        );
    });

    Ok(info)
}

#[tauri::command]
pub fn terminal_write(
    terminal_state: State<'_, TerminalState>,
    session_id: String,
    data: String,
) -> AppResult<()> {
    let mut sessions = terminal_state
        .sessions
        .lock()
        .map_err(|error| error.to_string())?;
    let session = sessions
        .get_mut(&session_id)
        .ok_or_else(|| "Unknown terminal session".to_string())?;
    session
        .writer
        .write_all(data.as_bytes())
        .map_err(|error| error.to_string())?;
    session.writer.flush().map_err(|error| error.to_string())
}

#[tauri::command]
pub fn terminal_resize(
    terminal_state: State<'_, TerminalState>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> AppResult<()> {
    let sessions = terminal_state
        .sessions
        .lock()
        .map_err(|error| error.to_string())?;
    let session = sessions
        .get(&session_id)
        .ok_or_else(|| "Unknown terminal session".to_string())?;
    session
        .master
        .resize(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn terminal_kill(
    terminal_state: State<'_, TerminalState>,
    session_id: String,
) -> AppResult<()> {
    let mut sessions = terminal_state
        .sessions
        .lock()
        .map_err(|error| error.to_string())?;
    if let Some(mut session) = sessions.remove(&session_id) {
        let _ = session.child.kill();
    }
    Ok(())
}

#[tauri::command]
pub fn terminal_list(
    terminal_state: State<'_, TerminalState>,
) -> AppResult<Vec<TerminalSessionInfo>> {
    let sessions = terminal_state
        .sessions
        .lock()
        .map_err(|error| error.to_string())?;
    Ok(sessions
        .values()
        .map(|session| session.info.clone())
        .collect())
}
