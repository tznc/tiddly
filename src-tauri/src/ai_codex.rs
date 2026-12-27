//! Codex provider for [`crate::ai`]: runs `codex exec --json` with the user's own
//! Codex (ChatGPT) login and maps its JSONL thread events onto [`AiEvent`].

use serde_json::{json, Value};

use crate::ai::{tool_server, AiEvent, AiRunRequest};
use crate::ai_tools::{SERVER_FLAG, SERVER_NAME};

/// `workspace-write` lets the agent edit files in the wiki folder; shell commands run
/// in Codex's sandbox. `exec resume` has no `--sandbox` flag, so it gets the same
/// policy as a config override. The prompt is read from stdin (`-`). The wiki folder is
/// marked untrusted (see [`distrust`]). Codex can then default to asking before commands,
/// which `exec` cannot answer, so the approval policy is set too.
pub(crate) fn codex_args(request: &AiRunRequest) -> Vec<String> {
    let mut args: Vec<String> = vec!["exec".into()];
    let resume = request
        .resume_session_id
        .as_deref()
        .filter(|id| !id.is_empty());
    if resume.is_some() {
        args.push("resume".into());
    }
    args.extend(["--json", "--skip-git-repo-check"].map(String::from));
    args.extend(["-c".to_string(), distrust(&request.cwd)]);
    args.extend(["-c", "approval_policy=\"never\""].map(String::from));
    if resume.is_some() {
        args.extend(["-c", "sandbox_mode=\"workspace-write\""].map(String::from));
    } else {
        args.extend(["--sandbox", "workspace-write"].map(String::from));
    }
    if let Some(model) = request.model.as_deref().filter(|model| !model.is_empty()) {
        args.extend(["--model".to_string(), model.to_string()]);
    }
    if let Some(server) = tool_server(request) {
        let command = Value::String(server.to_string());
        args.extend([
            "-c".to_string(),
            format!("mcp_servers.{SERVER_NAME}.command={command}"),
            "-c".to_string(),
            format!("mcp_servers.{SERVER_NAME}.args=[\"{SERVER_FLAG}\"]"),
        ]);
        for (name, value) in &request.tool_env {
            args.push("-c".to_string());
            args.push(format!(
                "mcp_servers.{SERVER_NAME}.env.{name}={}",
                Value::String(value.clone())
            ));
        }
    }
    if let Some(id) = resume {
        args.push(id.to_string());
    }
    args.push("-".into());
    args
}

/// Config override that marks the wiki folder untrusted for this run, so Codex skips its
/// `.codex/` (MCP servers, hooks, rules) even if the user trusted it or the repository
/// around it. Codex looks trust up by the real path, lowercased on Windows.
fn distrust(cwd: &str) -> String {
    let mut path = std::fs::canonicalize(cwd)
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_else(|_| cwd.to_string());
    if cfg!(windows) {
        // Codex drops the verbatim prefix of a drive path, not of a network path.
        if let Some(rest) = path
            .strip_prefix(r"\\?\")
            .filter(|rest| !rest.starts_with("UNC"))
        {
            path = rest.to_string();
        }
        path = path.to_ascii_lowercase();
    }
    format!(
        "projects={{{}={{trust_level=\"untrusted\"}}}}",
        Value::String(path)
    )
}

/// Codex has no flag to append to its system prompt, so extra instructions go ahead
/// of the user's prompt.
pub(crate) fn codex_prompt(request: &AiRunRequest) -> String {
    match request
        .system_prompt
        .as_deref()
        .filter(|text| !text.is_empty())
    {
        Some(system) => format!(
            "<instructions>\n{system}\n</instructions>\n\n{}",
            request.prompt
        ),
        None => request.prompt.clone(),
    }
}

/// Codex streams whole items, not token deltas, and reports the thread id only once,
/// so the parser keeps both to build the final `done` event.
#[derive(Default)]
pub(crate) struct CodexParser {
    thread_id: Option<String>,
    last_message: String,
}

fn text(value: &Value, key: &str) -> String {
    value
        .get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string()
}

impl CodexParser {
    pub(crate) fn parse(&mut self, line: &str) -> Vec<AiEvent> {
        let Ok(value) = serde_json::from_str::<Value>(line) else {
            return Vec::new();
        };
        let item = value.get("item").cloned().unwrap_or(Value::Null);
        let item_type = item.get("type").and_then(Value::as_str);
        let id = text(&item, "id");
        match value.get("type").and_then(Value::as_str) {
            Some("thread.started") => {
                let thread_id = text(&value, "thread_id");
                self.thread_id = Some(thread_id.clone());
                vec![AiEvent::Started {
                    provider_session_id: thread_id,
                    model: None,
                }]
            }
            Some("item.started") => match item_type {
                Some("command_execution") => vec![AiEvent::ToolUse {
                    id,
                    name: "Bash".into(),
                    input: json!({ "command": text(&item, "command") }),
                }],
                Some("mcp_tool_call") => vec![AiEvent::ToolUse {
                    id,
                    name: text(&item, "tool"),
                    input: item.get("arguments").cloned().unwrap_or(Value::Null),
                }],
                _ => Vec::new(),
            },
            Some("item.completed") => {
                let failed = text(&item, "status") == "failed";
                match item_type {
                    Some("agent_message") => {
                        let message = text(&item, "text");
                        let separator = if self.last_message.is_empty() {
                            ""
                        } else {
                            "\n\n"
                        };
                        self.last_message = message.clone();
                        vec![AiEvent::TextDelta {
                            text: format!("{separator}{message}"),
                        }]
                    }
                    Some("command_execution") => {
                        let exit_code = item.get("exit_code").and_then(Value::as_i64);
                        vec![AiEvent::ToolResult {
                            tool_use_id: id,
                            is_error: failed || exit_code.is_some_and(|code| code != 0),
                        }]
                    }
                    Some("mcp_tool_call") => vec![AiEvent::ToolResult {
                        tool_use_id: id,
                        is_error: failed,
                    }],
                    // File edits are applied before the item is reported, so they arrive
                    // as one completed item: emit the tool call and its result together.
                    Some("file_change") => {
                        let path = item
                            .pointer("/changes/0/path")
                            .and_then(Value::as_str)
                            .unwrap_or_default();
                        vec![
                            AiEvent::ToolUse {
                                id: id.clone(),
                                name: "Edit".into(),
                                input: json!({ "file_path": path, "changes": item.get("changes") }),
                            },
                            AiEvent::ToolResult {
                                tool_use_id: id,
                                is_error: failed,
                            },
                        ]
                    }
                    _ => Vec::new(),
                }
            }
            Some("turn.completed") => vec![self.done(self.last_message.clone(), false)],
            Some("turn.failed") => {
                let message = value
                    .pointer("/error/message")
                    .and_then(Value::as_str)
                    .unwrap_or("Codex turn failed");
                vec![self.done(message.to_string(), true)]
            }
            _ => Vec::new(),
        }
    }

    fn done(&self, result: String, is_error: bool) -> AiEvent {
        AiEvent::Done {
            result,
            is_error,
            provider_session_id: self.thread_id.clone(),
            cost_usd: None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::AiProvider;

    fn request() -> AiRunRequest {
        AiRunRequest {
            provider: AiProvider::Codex,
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

    #[test]
    fn chat_tools_register_the_tool_server_as_config() {
        let args = codex_args(&AiRunRequest {
            chat_tools: true,
            tool_server: Some("/app/tiddly".into()),
            ..request()
        });
        assert_eq!(
            args.join(" "),
            r#"exec --json --skip-git-repo-check -c projects={"/wiki"={trust_level="untrusted"}} -c approval_policy="never" --sandbox workspace-write -c mcp_servers.tiddly.command="/app/tiddly" -c mcp_servers.tiddly.args=["--mcp-server"] -"#
        );
    }

    #[test]
    fn chat_tools_pass_the_tool_channel_env_to_the_tool_server() {
        let args = codex_args(&AiRunRequest {
            chat_tools: true,
            tool_server: Some("/app/tiddly".into()),
            tool_env: vec![("TIDDLY_TOOL_URL".into(), "http://127.0.0.1:9/tool".into())],
            ..request()
        });
        assert!(args
            .join(" ")
            .contains(r#"-c mcp_servers.tiddly.env.TIDDLY_TOOL_URL="http://127.0.0.1:9/tool""#));
    }

    #[test]
    fn new_run_uses_exec_json_with_workspace_write_sandbox_and_stdin_prompt() {
        assert_eq!(
            codex_args(&request()).join(" "),
            r#"exec --json --skip-git-repo-check -c projects={"/wiki"={trust_level="untrusted"}} -c approval_policy="never" --sandbox workspace-write -"#
        );
    }

    #[test]
    fn resumed_run_passes_the_thread_id_and_sandbox_as_config() {
        let args = codex_args(&AiRunRequest {
            resume_session_id: Some("t1".into()),
            model: Some("gpt-5".into()),
            ..request()
        });
        assert_eq!(
            args.join(" "),
            r#"exec resume --json --skip-git-repo-check -c projects={"/wiki"={trust_level="untrusted"}} -c approval_policy="never" -c sandbox_mode="workspace-write" --model gpt-5 t1 -"#
        );
    }

    #[cfg(unix)]
    #[test]
    fn every_run_marks_the_real_wiki_folder_untrusted() {
        // Codex skips `.codex/` (servers, hooks, rules) in an untrusted project, and
        // looks trust up by the real path of the folder.
        let temp = tempfile::tempdir().unwrap();
        let real = temp.path().canonicalize().unwrap().join("my.wiki");
        std::fs::create_dir(&real).unwrap();
        let link = temp.path().join("link");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        let expected = format!(
            r#"-c projects={{"{}"={{trust_level="untrusted"}}}}"#,
            real.display()
        );
        for resume_session_id in [None, Some("t1".to_string())] {
            let args = codex_args(&AiRunRequest {
                cwd: link.display().to_string(),
                resume_session_id,
                ..request()
            })
            .join(" ");
            assert!(args.contains(&expected), "{args}");
            assert!(args.contains(r#"-c approval_policy="never""#), "{args}");
        }
    }

    #[test]
    fn system_prompt_is_prepended_to_the_prompt() {
        assert_eq!(codex_prompt(&request()), "hi");
        let prompt = codex_prompt(&AiRunRequest {
            system_prompt: Some("be brief".into()),
            ..request()
        });
        assert_eq!(prompt, "<instructions>\nbe brief\n</instructions>\n\nhi");
    }

    fn parse_all(lines: &[&str]) -> Vec<AiEvent> {
        let mut parser = CodexParser::default();
        lines.iter().flat_map(|line| parser.parse(line)).collect()
    }

    #[test]
    fn maps_a_turn_with_command_edit_and_messages() {
        let events = parse_all(&[
            r#"{"type":"thread.started","thread_id":"t1"}"#,
            r#"{"type":"turn.started"}"#,
            r#"{"type":"item.started","item":{"id":"i0","type":"command_execution","command":"ls","status":"in_progress"}}"#,
            r#"{"type":"item.completed","item":{"id":"i0","type":"command_execution","command":"ls","exit_code":1,"status":"completed"}}"#,
            r#"{"type":"item.completed","item":{"id":"i1","type":"file_change","changes":[{"path":"/w/tiddlers/Note.tid","kind":"update"}],"status":"completed"}}"#,
            r#"{"type":"item.completed","item":{"id":"i2","type":"agent_message","text":"Looking."}}"#,
            r#"{"type":"item.completed","item":{"id":"i3","type":"agent_message","text":"Done."}}"#,
            r#"{"type":"turn.completed","usage":{"input_tokens":1}}"#,
        ]);
        assert_eq!(
            events,
            [
                AiEvent::Started {
                    provider_session_id: "t1".into(),
                    model: None
                },
                AiEvent::ToolUse {
                    id: "i0".into(),
                    name: "Bash".into(),
                    input: json!({"command": "ls"})
                },
                AiEvent::ToolResult {
                    tool_use_id: "i0".into(),
                    is_error: true
                },
                AiEvent::ToolUse {
                    id: "i1".into(),
                    name: "Edit".into(),
                    input: json!({"file_path": "/w/tiddlers/Note.tid", "changes": [{"path": "/w/tiddlers/Note.tid", "kind": "update"}]}),
                },
                AiEvent::ToolResult {
                    tool_use_id: "i1".into(),
                    is_error: false
                },
                AiEvent::TextDelta {
                    text: "Looking.".into()
                },
                AiEvent::TextDelta {
                    text: "\n\nDone.".into()
                },
                AiEvent::Done {
                    result: "Done.".into(),
                    is_error: false,
                    provider_session_id: Some("t1".into()),
                    cost_usd: None
                },
            ]
        );
    }

    #[test]
    fn failed_turn_is_an_error_result() {
        let events = parse_all(&[
            r#"{"type":"thread.started","thread_id":"t1"}"#,
            r#"{"type":"turn.failed","error":{"message":"usage limit reached"}}"#,
        ]);
        assert_eq!(
            events[1],
            AiEvent::Done {
                result: "usage limit reached".into(),
                is_error: true,
                provider_session_id: Some("t1".into()),
                cost_usd: None
            }
        );
    }

    #[test]
    fn skips_reasoning_unknown_and_malformed_lines() {
        assert!(parse_all(&[
            r#"{"type":"item.completed","item":{"id":"r","type":"reasoning","text":"hmm"}}"#,
            r#"{"type":"error","message":"reconnecting"}"#,
            "not json",
        ])
        .is_empty());
    }
}
