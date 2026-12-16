//! Tiddly's MCP server: the tools the orchestrator can call besides the CLI's own.
//! `ai_run` starts the CLI with this program (`tiddly --mcp-server`) as an MCP server
//! over stdio. A call only answers the model: the dock reads the `toolUse` event from
//! the run's stream and acts on it.

use std::io::{BufRead, Write};

use serde_json::{json, Value};

pub const SERVER_NAME: &str = "tiddly";
pub const SERVER_FLAG: &str = "--mcp-server";
pub const OPEN_CHAT: &str = "open_chat";

fn tools() -> Value {
    json!([{
        "name": OPEN_CHAT,
        "description": "Open a new chat in the user's agent dock and send it a first message. \
    Use it when the user wants a separate conversation, or for work the user should follow on its own.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "title": { "type": "string", "description": "Short title for the chat." },
                "prompt": { "type": "string", "description": "First message, sent as if the user typed it." },
                "provider": { "type": "string", "enum": ["claude", "codex"] }
            },
            "required": ["title", "prompt"]
        }
    }])
}

fn call_tool(params: &Value) -> Value {
    let name = params
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let title = params
        .pointer("/arguments/title")
        .and_then(Value::as_str)
        .filter(|title| !title.trim().is_empty());
    let (text, is_error) = match (name, title) {
        (OPEN_CHAT, Some(title)) => (
            format!("Opened the chat \"{title}\" in the user's dock."),
            false,
        ),
        (OPEN_CHAT, None) => ("open_chat needs a title.".to_string(), true),
        _ => (format!("Unknown tool: {name}"), true),
    };
    json!({ "content": [{ "type": "text", "text": text }], "isError": is_error })
}

/// Answers one JSON-RPC message; notifications (no `id`) get no answer.
pub fn handle(message: &Value) -> Option<Value> {
    let id = message.get("id")?.clone();
    let params = message.get("params").cloned().unwrap_or(Value::Null);
    let result = match message.get("method").and_then(Value::as_str) {
        Some("initialize") => json!({
            "protocolVersion": params.get("protocolVersion").cloned().unwrap_or(json!("2025-06-18")),
            "capabilities": { "tools": {} },
            "serverInfo": { "name": SERVER_NAME, "version": env!("CARGO_PKG_VERSION") }
        }),
        Some("ping") => json!({}),
        Some("tools/list") => json!({ "tools": tools() }),
        Some("tools/call") => call_tool(&params),
        method => {
            return Some(json!({
                "jsonrpc": "2.0",
                "id": id,
                "error": { "code": -32601, "message": format!("Method not found: {}", method.unwrap_or_default()) }
            }))
        }
    };
    Some(json!({ "jsonrpc": "2.0", "id": id, "result": result }))
}

/// Serves newline-delimited JSON-RPC until `input` closes.
pub fn serve(input: impl BufRead, mut output: impl Write) {
    for line in input.lines().map_while(Result::ok) {
        let Ok(message) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if let Some(reply) = handle(&message) {
            if writeln!(output, "{reply}")
                .and_then(|_| output.flush())
                .is_err()
            {
                return;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(arguments: Value) -> Value {
        handle(&json!({"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "open_chat", "arguments": arguments}}))
            .unwrap()["result"]
            .clone()
    }

    #[test]
    fn initialize_echoes_the_protocol_version_and_offers_tools() {
        let reply = handle(&json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-03-26"}})).unwrap();
        assert_eq!(reply["id"], 1);
        assert_eq!(reply["result"]["protocolVersion"], "2025-03-26");
        assert_eq!(reply["result"]["serverInfo"]["name"], "tiddly");
        assert!(reply["result"]["capabilities"]["tools"].is_object());
    }

    #[test]
    fn notifications_get_no_answer() {
        assert_eq!(
            handle(&json!({"jsonrpc": "2.0", "method": "notifications/initialized"})),
            None
        );
    }

    #[test]
    fn lists_open_chat_with_title_and_prompt_required() {
        let reply = handle(&json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})).unwrap();
        let tool = &reply["result"]["tools"][0];
        assert_eq!(tool["name"], "open_chat");
        assert_eq!(tool["inputSchema"]["required"], json!(["title", "prompt"]));
    }

    #[test]
    fn open_chat_confirms_the_title() {
        let result = call(json!({"title": "Trip plan", "prompt": "Plan it"}));
        assert_eq!(result["isError"], false);
        assert_eq!(
            result["content"][0]["text"],
            "Opened the chat \"Trip plan\" in the user's dock."
        );
    }

    #[test]
    fn open_chat_without_a_title_is_an_error() {
        assert_eq!(call(json!({"prompt": "Plan it"}))["isError"], true);
    }

    #[test]
    fn unknown_methods_are_json_rpc_errors() {
        let reply =
            handle(&json!({"jsonrpc": "2.0", "id": 4, "method": "resources/list"})).unwrap();
        assert_eq!(reply["error"]["code"], -32601);
    }

    #[test]
    fn serve_answers_each_request_line_and_skips_the_rest() {
        let input = [
            r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#,
            "not json",
            r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#,
            r#"{"jsonrpc":"2.0","id":2,"method":"ping"}"#,
        ]
        .join("\n");
        let mut output = Vec::new();
        serve(input.as_bytes(), &mut output);
        let lines: Vec<Value> = String::from_utf8(output)
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        assert_eq!(
            lines
                .iter()
                .map(|line| line["id"].clone())
                .collect::<Vec<_>>(),
            [json!(1), json!(2)]
        );
    }
}
