//! A provider-neutral chat history with tool calls, and its wire formats for
//! Anthropic's Messages API, OpenAI-compatible Chat Completions, and Tiddly's
//! hosted proxy (which takes the neutral form and maps it upstream).

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    pub input: Value,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ToolOutput {
    pub id: String,
    pub text: String,
    /// A PNG (base64) to show the model, e.g. a plugin preview.
    pub image_png: Option<String>,
    pub is_error: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Turn {
    User(String),
    Assistant { text: String, calls: Vec<ToolCall> },
    Tools(Vec<ToolOutput>),
}

#[derive(Debug, Clone, PartialEq)]
pub struct ToolSpec {
    pub name: String,
    pub description: String,
    pub schema: Value,
}

pub fn anthropic_messages(turns: &[Turn]) -> Vec<Value> {
    turns
        .iter()
        .map(|turn| match turn {
            Turn::User(text) => json!({ "role": "user", "content": text }),
            Turn::Assistant { text, calls } if calls.is_empty() => json!({ "role": "assistant", "content": text }),
            Turn::Assistant { text, calls } => {
                let mut content: Vec<Value> = Vec::new();
                if !text.is_empty() {
                    content.push(json!({ "type": "text", "text": text }));
                }
                content.extend(calls.iter().map(|call| {
                    json!({ "type": "tool_use", "id": call.id, "name": call.name, "input": call.input })
                }));
                json!({ "role": "assistant", "content": content })
            }
            Turn::Tools(outputs) => {
                let content: Vec<Value> = outputs
                    .iter()
                    .map(|output| {
                        let mut blocks = vec![json!({ "type": "text", "text": output.text })];
                        if let Some(png) = &output.image_png {
                            blocks.insert(
                                0,
                                json!({ "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": png } }),
                            );
                        }
                        json!({ "type": "tool_result", "tool_use_id": output.id, "content": blocks, "is_error": output.is_error })
                    })
                    .collect();
                json!({ "role": "user", "content": content })
            }
        })
        .collect()
}

/// OpenAI-compatible tool messages carry text only; a preview image is noted in the text.
pub fn openai_messages(turns: &[Turn]) -> Vec<Value> {
    let mut messages = Vec::new();
    for turn in turns {
        match turn {
            Turn::User(text) => messages.push(json!({ "role": "user", "content": text })),
            Turn::Assistant { text, calls } if calls.is_empty() => {
                messages.push(json!({ "role": "assistant", "content": text }))
            }
            Turn::Assistant { text, calls } => messages.push(json!({
                "role": "assistant",
                "content": if text.is_empty() { Value::Null } else { json!(text) },
                "tool_calls": calls.iter().map(|call| json!({
                    "id": call.id,
                    "type": "function",
                    "function": { "name": call.name, "arguments": call.input.to_string() },
                })).collect::<Vec<_>>(),
            })),
            Turn::Tools(outputs) => messages.extend(outputs.iter().map(|output| {
                let note = if output.image_png.is_some() { "\n[A screenshot was taken; this model cannot see images.]" } else { "" };
                json!({ "role": "tool", "tool_call_id": output.id, "content": format!("{}{note}", output.text) })
            })),
        }
    }
    messages
}

/// The hosted proxy's own form: plain `{role, content}` for text, plus tool calls and
/// results it maps to the upstream provider.
pub fn neutral_messages(turns: &[Turn]) -> Vec<Value> {
    turns
        .iter()
        .map(|turn| match turn {
            Turn::User(text) => json!({ "role": "user", "content": text }),
            Turn::Assistant { text, calls } if calls.is_empty() => json!({ "role": "assistant", "content": text }),
            Turn::Assistant { text, calls } => json!({ "role": "assistant", "content": text, "tool_calls": calls }),
            Turn::Tools(outputs) => json!({
                "role": "tool",
                "content": "",
                "results": outputs.iter().map(|output| json!({
                    "id": output.id, "text": output.text, "image_png": output.image_png, "is_error": output.is_error,
                })).collect::<Vec<_>>(),
            }),
        })
        .collect()
}

pub fn anthropic_tools(tools: &[ToolSpec]) -> Value {
    json!(tools
        .iter()
        .map(|tool| json!({ "name": tool.name, "description": tool.description, "input_schema": tool.schema }))
        .collect::<Vec<_>>())
}

pub fn openai_tools(tools: &[ToolSpec]) -> Value {
    json!(tools
        .iter()
        .map(|tool| json!({
            "type": "function",
            "function": { "name": tool.name, "description": tool.description, "parameters": tool.schema },
        }))
        .collect::<Vec<_>>())
}

pub fn neutral_tools(tools: &[ToolSpec]) -> Value {
    json!(tools
        .iter()
        .map(|tool| json!({ "name": tool.name, "description": tool.description, "schema": tool.schema }))
        .collect::<Vec<_>>())
}

/// Assembles streamed tool calls; arguments arrive as JSON text in pieces.
#[derive(Debug, Default)]
pub struct CallCollector {
    calls: Vec<(u64, String, String, String)>,
}

impl CallCollector {
    fn entry(&mut self, index: u64) -> &mut (u64, String, String, String) {
        if let Some(position) = self.calls.iter().position(|call| call.0 == index) {
            return &mut self.calls[position];
        }
        self.calls
            .push((index, String::new(), String::new(), String::new()));
        self.calls.last_mut().expect("just pushed")
    }

    pub fn anthropic_event(&mut self, event: &Value) {
        let index = event["index"].as_u64().unwrap_or(0);
        match event["type"].as_str() {
            Some("content_block_start") if event["content_block"]["type"] == "tool_use" => {
                let entry = self.entry(index);
                entry.1 = event["content_block"]["id"]
                    .as_str()
                    .unwrap_or_default()
                    .to_string();
                entry.2 = event["content_block"]["name"]
                    .as_str()
                    .unwrap_or_default()
                    .to_string();
            }
            Some("content_block_delta") if event["delta"]["type"] == "input_json_delta" => {
                let piece = event["delta"]["partial_json"]
                    .as_str()
                    .unwrap_or_default()
                    .to_string();
                self.entry(index).3.push_str(&piece);
            }
            _ => {}
        }
    }

    pub fn openai_event(&mut self, event: &Value) {
        let Some(deltas) = event
            .pointer("/choices/0/delta/tool_calls")
            .and_then(Value::as_array)
        else {
            return;
        };
        for delta in deltas {
            let entry = self.entry(delta["index"].as_u64().unwrap_or(0));
            if let Some(id) = delta["id"].as_str() {
                entry.1 = id.to_string();
            }
            if let Some(name) = delta.pointer("/function/name").and_then(Value::as_str) {
                entry.2.push_str(name);
            }
            if let Some(arguments) = delta.pointer("/function/arguments").and_then(Value::as_str) {
                entry.3.push_str(arguments);
            }
        }
    }

    pub fn hosted_event(&mut self, event: &Value) {
        if event["type"] != "tool_call" {
            return;
        }
        let index = self.calls.len() as u64;
        let entry = self.entry(index);
        entry.1 = event["id"].as_str().unwrap_or_default().to_string();
        entry.2 = event["name"].as_str().unwrap_or_default().to_string();
        entry.3 = event["input"].to_string();
    }

    /// The complete calls, in order. Unparseable arguments become `{}`.
    pub fn finish(&self) -> Vec<ToolCall> {
        self.calls
            .iter()
            .filter(|(_, _, name, _)| !name.is_empty())
            .map(|(index, id, name, arguments)| ToolCall {
                id: if id.is_empty() {
                    format!("call_{index}")
                } else {
                    id.clone()
                },
                name: name.clone(),
                input: serde_json::from_str::<Value>(arguments)
                    .ok()
                    .filter(Value::is_object)
                    .unwrap_or_else(|| Value::Object(Map::new())),
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn history() -> Vec<Turn> {
        vec![
            Turn::User("Build a habit tracker".into()),
            Turn::Assistant {
                text: "Reading the guide.".into(),
                calls: vec![ToolCall {
                    id: "t1".into(),
                    name: "plugin_guide".into(),
                    input: json!({ "topic": "data" }),
                }],
            },
            Turn::Tools(vec![ToolOutput {
                id: "t1".into(),
                text: "# Storing app data".into(),
                image_png: Some("AAAA".into()),
                is_error: false,
            }]),
        ]
    }

    #[test]
    fn anthropic_history_uses_tool_use_and_tool_result_blocks() {
        let messages = anthropic_messages(&history());
        assert_eq!(
            messages[0],
            json!({ "role": "user", "content": "Build a habit tracker" })
        );
        assert_eq!(
            messages[1]["content"][1],
            json!({ "type": "tool_use", "id": "t1", "name": "plugin_guide", "input": { "topic": "data" } })
        );
        let result = &messages[2]["content"][0];
        assert_eq!(
            (result["type"].as_str(), result["tool_use_id"].as_str()),
            (Some("tool_result"), Some("t1"))
        );
        assert_eq!(result["content"][0]["source"]["data"], "AAAA");
        assert_eq!(result["content"][1]["text"], "# Storing app data");
    }

    #[test]
    fn openai_history_uses_tool_calls_and_tool_messages() {
        let messages = openai_messages(&history());
        assert_eq!(
            messages[1]["tool_calls"][0]["function"],
            json!({ "name": "plugin_guide", "arguments": "{\"topic\":\"data\"}" })
        );
        assert_eq!(messages[2]["role"], "tool");
        assert_eq!(messages[2]["tool_call_id"], "t1");
        assert!(messages[2]["content"]
            .as_str()
            .unwrap()
            .contains("cannot see images"));
    }

    #[test]
    fn plain_text_history_is_the_same_in_every_form() {
        let turns = vec![
            Turn::User("hi".into()),
            Turn::Assistant {
                text: "hello".into(),
                calls: vec![],
            },
        ];
        let plain = vec![
            json!({ "role": "user", "content": "hi" }),
            json!({ "role": "assistant", "content": "hello" }),
        ];
        assert_eq!(anthropic_messages(&turns), plain);
        assert_eq!(openai_messages(&turns), plain);
        assert_eq!(neutral_messages(&turns), plain);
    }

    #[test]
    fn collects_streamed_anthropic_tool_calls() {
        let mut collector = CallCollector::default();
        for event in [
            json!({ "type": "content_block_start", "index": 1, "content_block": { "type": "tool_use", "id": "t1", "name": "plugin_list" } }),
            json!({ "type": "content_block_delta", "index": 1, "delta": { "type": "input_json_delta", "partial_json": "{\"query\":" } }),
            json!({ "type": "content_block_delta", "index": 1, "delta": { "type": "input_json_delta", "partial_json": "\"inbox\"}" } }),
        ] {
            collector.anthropic_event(&event);
        }
        assert_eq!(
            collector.finish(),
            vec![ToolCall {
                id: "t1".into(),
                name: "plugin_list".into(),
                input: json!({ "query": "inbox" })
            }]
        );
    }

    #[test]
    fn collects_streamed_openai_tool_calls() {
        let mut collector = CallCollector::default();
        collector.openai_event(&json!({ "choices": [{ "delta": { "tool_calls": [{ "index": 0, "id": "c1", "function": { "name": "plugin_guide", "arguments": "" } }] } }] }));
        collector.openai_event(&json!({ "choices": [{ "delta": { "tool_calls": [{ "index": 0, "function": { "arguments": "{}" } }] } }] }));
        assert_eq!(
            collector.finish(),
            vec![ToolCall {
                id: "c1".into(),
                name: "plugin_guide".into(),
                input: json!({})
            }]
        );
    }

    #[test]
    fn collects_hosted_tool_calls_and_tolerates_bad_arguments() {
        let mut collector = CallCollector::default();
        collector.hosted_event(&json!({ "type": "tool_call", "id": "h1", "name": "plugin_list", "input": { "query": "x" } }));
        collector.hosted_event(&json!({ "type": "text", "text": "hi" }));
        assert_eq!(collector.finish()[0].input, json!({ "query": "x" }));
        let mut broken = CallCollector::default();
        broken.openai_event(&json!({ "choices": [{ "delta": { "tool_calls": [{ "index": 0, "function": { "name": "plugin_list", "arguments": "{oops" } }] } }] }));
        assert_eq!(
            broken.finish(),
            vec![ToolCall {
                id: "call_0".into(),
                name: "plugin_list".into(),
                input: json!({})
            }]
        );
    }

    #[test]
    fn tool_specs_use_each_wire_shape() {
        let tools = [ToolSpec {
            name: "plugin_guide".into(),
            description: "Guide".into(),
            schema: json!({ "type": "object" }),
        }];
        assert_eq!(
            anthropic_tools(&tools)[0]["input_schema"],
            json!({ "type": "object" })
        );
        assert_eq!(
            openai_tools(&tools)[0]["function"]["parameters"],
            json!({ "type": "object" })
        );
        assert_eq!(
            neutral_tools(&tools)[0]["schema"],
            json!({ "type": "object" })
        );
    }
}
