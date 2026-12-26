//! Direct runs against a provider's HTTP API with the user's own key (BYOK):
//! Anthropic's Messages API, or any OpenAI-compatible Chat Completions API
//! (OpenAI, OpenRouter, Ollama, LM Studio, …). Streams server-sent events and
//! maps them to the same [`AiEvent`]s the CLI runs emit.

use std::io::{BufRead, BufReader, Read};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde_json::{json, Value};

use crate::ai::AiEvent;
use crate::ai_keys::{ByokProvider, ProviderCredentials};
use crate::ai_turns::{self, CallCollector, ToolCall, ToolSpec, Turn};

const MAX_TOKENS: u32 = 4096;
pub const CUT_OFF: &str = "The answer was cut off at the model's length limit.";
const INCOMPLETE: &str = "The answer is incomplete: the response ended early.";

#[derive(Debug, Clone, PartialEq)]
pub struct HttpCall {
    pub method: &'static str,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<Value>,
}

fn base_url(provider: ByokProvider, creds: &ProviderCredentials) -> String {
    match provider {
        ByokProvider::Anthropic => "https://api.anthropic.com/v1".into(),
        ByokProvider::Openai => "https://api.openai.com/v1".into(),
        ByokProvider::Openrouter => "https://openrouter.ai/api/v1".into(),
        ByokProvider::Custom => creds.base_url.clone().unwrap_or_default(),
    }
}

fn auth_headers(provider: ByokProvider, creds: &ProviderCredentials) -> Vec<(String, String)> {
    let mut headers = vec![("content-type".to_string(), "application/json".to_string())];
    if provider == ByokProvider::Anthropic {
        headers.push(("x-api-key".into(), creds.key.clone()));
        headers.push(("anthropic-version".into(), "2023-06-01".into()));
    } else if !creds.key.is_empty() {
        headers.push(("authorization".into(), format!("Bearer {}", creds.key)));
    }
    headers
}

/// A streaming chat request, offering `tools` when there are any.
pub fn chat_call(
    provider: ByokProvider,
    creds: &ProviderCredentials,
    model: &str,
    system: Option<&str>,
    turns: &[Turn],
    tools: &[ToolSpec],
) -> HttpCall {
    let system = system.filter(|s| !s.is_empty());
    let body = if provider == ByokProvider::Anthropic {
        let messages = ai_turns::anthropic_messages(turns);
        let mut body = json!({ "model": model, "messages": messages, "max_tokens": MAX_TOKENS, "stream": true });
        if let Some(system) = system {
            body["system"] = json!(system);
        }
        if !tools.is_empty() {
            body["tools"] = ai_turns::anthropic_tools(tools);
        }
        body
    } else {
        let mut all: Vec<Value> = system
            .map(|s| json!({ "role": "system", "content": s }))
            .into_iter()
            .collect();
        all.extend(ai_turns::openai_messages(turns));
        let mut body = json!({ "model": model, "messages": all, "stream": true, "stream_options": { "include_usage": true } });
        if !tools.is_empty() {
            body["tools"] = ai_turns::openai_tools(tools);
        }
        body
    };
    let path = if provider == ByokProvider::Anthropic {
        "messages"
    } else {
        "chat/completions"
    };
    HttpCall {
        method: "POST",
        url: format!("{}/{path}", base_url(provider, creds)),
        headers: auth_headers(provider, creds),
        body: Some(body),
    }
}

/// Lists models; doubles as the connection test.
pub fn models_call(provider: ByokProvider, creds: &ProviderCredentials) -> HttpCall {
    HttpCall {
        method: "GET",
        url: format!("{}/models", base_url(provider, creds)),
        headers: auth_headers(provider, creds),
        body: None,
    }
}

pub fn parse_models(body: &Value) -> Vec<String> {
    body.get("data")
        .and_then(Value::as_array)
        .map(|models| {
            models
                .iter()
                .filter_map(|m| m.get("id")?.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

#[derive(Default, PartialEq)]
enum Wire {
    #[default]
    OpenAi,
    Anthropic,
    /// Tiddly's `ai-proxy`: `{type: "text"}` events, then `{type: "done"}`.
    Hosted,
}

/// Turns SSE `data:` lines into events; collects the reply text, token usage
/// and any error the stream reports.
#[derive(Default)]
pub struct SseParser {
    wire: Wire,
    pub text: String,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub error: Option<String>,
    /// The stream said the reply is over.
    ended: bool,
    /// Hosted only: remaining free-plan tokens after the call (`None` = no ceiling).
    pub remaining: Option<Option<u64>>,
    calls: CallCollector,
}

impl SseParser {
    pub fn new(provider: ByokProvider) -> Self {
        let wire = if provider == ByokProvider::Anthropic {
            Wire::Anthropic
        } else {
            Wire::OpenAi
        };
        Self {
            wire,
            ..Self::default()
        }
    }

    pub fn hosted() -> Self {
        Self {
            wire: Wire::Hosted,
            ..Self::default()
        }
    }

    /// The tool calls the reply asked for.
    pub fn tool_calls(&self) -> Vec<ToolCall> {
        self.calls.finish()
    }

    pub fn line(&mut self, line: &str) -> Option<AiEvent> {
        let data = line.strip_prefix("data:")?.trim();
        if data == "[DONE]" {
            self.ended = true;
        }
        let event: Value = serde_json::from_str(data).ok()?;
        if let Some(message) = event
            .pointer("/error/message")
            .unwrap_or(&event["error"])
            .as_str()
        {
            self.error = Some(message.to_string());
            return None;
        }
        let stop = match self.wire {
            Wire::Hosted => None,
            Wire::Anthropic => event.pointer("/delta/stop_reason"),
            Wire::OpenAi => event.pointer("/choices/0/finish_reason"),
        }
        .and_then(Value::as_str);
        if matches!(stop, Some("length" | "max_tokens")) {
            self.error = Some(CUT_OFF.into());
        }
        self.ended |= stop.is_some()
            || match self.wire {
                Wire::Hosted => event["type"] == "done",
                Wire::Anthropic => event["type"] == "message_stop",
                Wire::OpenAi => false,
            };
        match self.wire {
            Wire::Hosted => self.calls.hosted_event(&event),
            Wire::Anthropic => self.calls.anthropic_event(&event),
            Wire::OpenAi => self.calls.openai_event(&event),
        }
        let text = if self.wire == Wire::Hosted {
            if event["type"] == "done" {
                self.input_tokens = event["input_tokens"].as_u64().unwrap_or(0);
                self.output_tokens = event["output_tokens"].as_u64().unwrap_or(0);
                self.remaining = Some(event["remaining"].as_u64());
            }
            event
                .get("text")
                .and_then(Value::as_str)
                .filter(|_| event["type"] == "text")
        } else if self.wire == Wire::Anthropic {
            match event.get("type").and_then(Value::as_str) {
                Some("message_start") => {
                    self.input_tokens = event
                        .pointer("/message/usage/input_tokens")
                        .and_then(Value::as_u64)
                        .unwrap_or(0);
                    None
                }
                Some("message_delta") => {
                    if let Some(out) = event
                        .pointer("/usage/output_tokens")
                        .and_then(Value::as_u64)
                    {
                        self.output_tokens = out;
                    }
                    None
                }
                Some("content_block_delta") => event.pointer("/delta/text").and_then(Value::as_str),
                _ => None,
            }
        } else {
            if let Some(usage) = event.get("usage").filter(|u| u.is_object()) {
                self.input_tokens = usage
                    .get("prompt_tokens")
                    .and_then(Value::as_u64)
                    .unwrap_or(0);
                self.output_tokens = usage
                    .get("completion_tokens")
                    .and_then(Value::as_u64)
                    .unwrap_or(0);
            }
            event
                .pointer("/choices/0/delta/content")
                .and_then(Value::as_str)
        };
        let text = text.filter(|t| !t.is_empty())?.to_string();
        self.text.push_str(&text);
        Some(AiEvent::TextDelta { text })
    }
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_connect(Some(Duration::from_secs(15)))
        .build()
        .into()
}

/// Sends the call; on a non-2xx status returns the status and body as the error.
pub fn send(call: &HttpCall) -> Result<Box<dyn Read + Send>, String> {
    let agent = agent();
    let response = if call.method == "GET" {
        let mut req = agent.get(&call.url);
        for (k, v) in &call.headers {
            req = req.header(k, v);
        }
        req.call()
    } else {
        let mut req = agent.post(&call.url);
        for (k, v) in &call.headers {
            req = req.header(k, v);
        }
        req.send_json(call.body.clone().unwrap_or(Value::Null))
    }
    .map_err(|e| format!("Request to {} failed: {e}", call.url))?;
    let status = response.status().as_u16();
    let mut reader = response.into_body().into_reader();
    if !(200..300).contains(&status) {
        let mut body = String::new();
        let _ = reader.read_to_string(&mut body);
        return Err(format!("HTTP {status}: {}", body.trim()));
    }
    Ok(Box::new(reader))
}

/// Reads the event stream until EOF or cancellation. A failed read, or an end before
/// the reply said it was over, is the parser's error.
pub fn stream(
    reader: impl Read,
    parser: &mut SseParser,
    cancelled: &AtomicBool,
    mut emit: impl FnMut(AiEvent),
) {
    let mut failed = None;
    for line in BufReader::new(reader).lines() {
        if cancelled.load(Ordering::Relaxed) {
            return;
        }
        match line {
            Ok(line) => {
                if let Some(event) = parser.line(&line) {
                    emit(event);
                }
            }
            Err(error) => {
                failed = Some(format!("The answer is incomplete: {error}"));
                break;
            }
        }
    }
    if !parser.ended {
        parser
            .error
            .get_or_insert_with(|| failed.unwrap_or_else(|| INCOMPLETE.into()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::net::TcpListener;

    fn creds(key: &str, base_url: Option<&str>) -> ProviderCredentials {
        ProviderCredentials {
            key: key.into(),
            base_url: base_url.map(Into::into),
        }
    }

    fn msgs() -> Vec<Turn> {
        vec![Turn::User("hi".into())]
    }

    #[test]
    fn anthropic_call_uses_messages_api_and_key_header() {
        let call = chat_call(
            ByokProvider::Anthropic,
            &creds("sk-a", None),
            "m",
            Some("sys"),
            &msgs(),
            &[],
        );
        assert_eq!(call.url, "https://api.anthropic.com/v1/messages");
        assert!(call.headers.contains(&("x-api-key".into(), "sk-a".into())));
        let body = call.body.unwrap();
        assert_eq!(
            (body["system"].as_str(), body["stream"].as_bool()),
            (Some("sys"), Some(true))
        );
    }

    #[test]
    fn custom_call_uses_base_url_and_skips_auth_without_key() {
        let call = chat_call(
            ByokProvider::Custom,
            &creds("", Some("http://localhost:11434/v1")),
            "llama",
            Some("sys"),
            &msgs(),
            &[],
        );
        assert_eq!(call.url, "http://localhost:11434/v1/chat/completions");
        assert!(!call.headers.iter().any(|(k, _)| k == "authorization"));
        let body = call.body.unwrap();
        assert_eq!(
            body["messages"][0],
            json!({ "role": "system", "content": "sys" })
        );
        assert_eq!(body["stream_options"]["include_usage"], json!(true));
        let or = chat_call(
            ByokProvider::Openrouter,
            &creds("k", None),
            "m",
            None,
            &msgs(),
            &[],
        );
        assert!(or
            .headers
            .contains(&("authorization".into(), "Bearer k".into())));
    }

    #[test]
    fn parses_anthropic_stream() {
        let mut p = SseParser::new(ByokProvider::Anthropic);
        let lines = [
            r#"event: message_start"#,
            r#"data: {"type":"message_start","message":{"usage":{"input_tokens":12}}}"#,
            r#"data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hel"}}"#,
            r#"data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"lo"}}"#,
            r#"data: {"type":"message_delta","usage":{"output_tokens":7}}"#,
        ];
        let events: Vec<_> = lines.iter().filter_map(|l| p.line(l)).collect();
        assert_eq!(
            events,
            vec![
                AiEvent::TextDelta { text: "Hel".into() },
                AiEvent::TextDelta { text: "lo".into() }
            ]
        );
        assert_eq!(
            (p.text.as_str(), p.input_tokens, p.output_tokens),
            ("Hello", 12, 7)
        );
    }

    #[test]
    fn parses_openai_stream_usage_and_errors() {
        let mut p = SseParser::new(ByokProvider::Openai);
        p.line(r#"data: {"choices":[{"delta":{"content":"Hi"}}],"usage":null}"#);
        p.line(r#"data: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":3}}"#);
        p.line("data: [DONE]");
        assert_eq!(
            (p.text.as_str(), p.input_tokens, p.output_tokens),
            ("Hi", 5, 3)
        );
        p.line(r#"data: {"error":{"message":"rate limited"}}"#);
        assert_eq!(p.error.as_deref(), Some("rate limited"));
    }

    #[test]
    fn parses_hosted_proxy_stream() {
        let mut p = SseParser::hosted();
        p.line(r#"data: {"type":"text","text":"Hi"}"#);
        p.line(r#"data: {"type":"done","input_tokens":3,"output_tokens":2,"remaining":95}"#);
        assert_eq!(
            (
                p.text.as_str(),
                p.input_tokens,
                p.output_tokens,
                p.remaining
            ),
            ("Hi", 3, 2, Some(Some(95)))
        );
    }

    #[test]
    fn offers_tools_and_reads_back_tool_calls() {
        let tools = [ToolSpec {
            name: "plugin_guide".into(),
            description: "Guide".into(),
            schema: json!({ "type": "object" }),
        }];
        let anthropic = chat_call(
            ByokProvider::Anthropic,
            &creds("k", None),
            "m",
            None,
            &msgs(),
            &tools,
        )
        .body
        .unwrap();
        assert_eq!(anthropic["tools"][0]["name"], "plugin_guide");
        let openai = chat_call(
            ByokProvider::Openai,
            &creds("k", None),
            "m",
            None,
            &msgs(),
            &tools,
        )
        .body
        .unwrap();
        assert_eq!(openai["tools"][0]["function"]["name"], "plugin_guide");
        assert!(chat_call(
            ByokProvider::Openai,
            &creds("k", None),
            "m",
            None,
            &msgs(),
            &[]
        )
        .body
        .unwrap()
        .get("tools")
        .is_none());

        let mut p = SseParser::new(ByokProvider::Anthropic);
        p.line(r#"data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"t1","name":"plugin_guide"}}"#);
        p.line(r#"data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{}"}}"#);
        assert_eq!(
            p.tool_calls(),
            vec![ToolCall {
                id: "t1".into(),
                name: "plugin_guide".into(),
                input: json!({})
            }]
        );
    }

    #[test]
    fn parses_model_lists() {
        assert_eq!(
            parse_models(&json!({ "data": [{ "id": "a" }, { "id": "b" }] })),
            vec!["a", "b"]
        );
        assert!(parse_models(&json!({})).is_empty());
    }

    /// Runs one stream through the parser and returns the error it ended with.
    fn ends(provider: Option<ByokProvider>, reader: impl Read) -> Option<String> {
        let mut parser = provider.map_or_else(SseParser::hosted, SseParser::new);
        stream(reader, &mut parser, &AtomicBool::new(false), |_| {});
        parser.error
    }

    #[test]
    fn cut_off_or_failed_answers_end_with_an_error() {
        const PIECE: &str = "data: {\"choices\":[{\"delta\":{\"content\":\"Hal\"}}]}\n\n";
        let openai = Some(ByokProvider::Openai);
        let anthropic = Some(ByokProvider::Anthropic);
        for (provider, body, error) in [
            (openai, "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"length\"}]}\n\ndata: [DONE]\n\n", "length limit"),
            (anthropic, "data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"max_tokens\"}}\ndata: {\"type\":\"message_stop\"}\n", "length limit"),
            (openai, PIECE, "ended early"),
            (anthropic, "data: {\"type\":\"message_start\"}\n", "ended early"),
            (None, "data: {\"type\":\"text\",\"text\":\"Hal\"}\n", "ended early"),
            (openai, "<!doctype html><title>Sign in</title>", "ended early"),
            (openai, "data: {\"error\":\"model ran out of memory\"}\ndata: [DONE]\n", "out of memory"),
            (None, "data: {\"type\":\"error\",\"error\":\"upstream failed\"}\ndata: {\"type\":\"done\"}\n", "upstream failed"),
        ] {
            let got = ends(provider, body.as_bytes()).unwrap_or_default();
            assert!(got.contains(error), "{body}: {got:?}");
        }
        for (provider, body) in [
            (openai, "data: [DONE]\n"),
            (
                openai,
                "data: {\"choices\":[{\"finish_reason\":\"stop\"}],\"error\":null}\n",
            ),
            (
                anthropic,
                "data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"}}\n",
            ),
            (anthropic, "data: {\"type\":\"message_stop\"}\n"),
            (None, "data: {\"type\":\"done\"}\n"),
        ] {
            assert_eq!(ends(provider, body.as_bytes()), None, "{body}");
        }
    }

    #[test]
    fn a_failed_read_ends_with_an_error() {
        struct Dropped;
        impl Read for Dropped {
            fn read(&mut self, _: &mut [u8]) -> std::io::Result<usize> {
                Err(std::io::Error::other("connection reset"))
            }
        }
        let got = ends(Some(ByokProvider::Openai), Dropped).unwrap_or_default();
        assert!(got.contains("connection reset"), "{got:?}");
    }

    /// One-shot local HTTP server returning `status` and `body`.
    fn serve(status: &str, body: &'static str) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let status = status.to_string();
        std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            // Read the whole request (headers, then content-length bytes) before replying.
            let mut reader = BufReader::new(socket.try_clone().unwrap());
            let mut length = 0;
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                    length = value.trim().parse().unwrap();
                }
                if line == "\r\n" {
                    break;
                }
            }
            let mut request_body = vec![0u8; length];
            reader.read_exact(&mut request_body).unwrap();
            let _ = write!(
                socket,
                "HTTP/1.1 {status}\r\ncontent-type: text/event-stream\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            );
        });
        format!("http://{addr}/v1")
    }

    #[test]
    fn streams_from_a_real_http_server() {
        let base = serve(
            "200 OK",
            "data: {\"choices\":[{\"delta\":{\"content\":\"ok\"}}]}\n\ndata: {\"choices\":[],\"usage\":{\"prompt_tokens\":2,\"completion_tokens\":1}}\n\ndata: [DONE]\n\n",
        );
        let call = chat_call(
            ByokProvider::Custom,
            &creds("", Some(&base)),
            "m",
            None,
            &msgs(),
            &[],
        );
        let mut parser = SseParser::new(ByokProvider::Custom);
        let mut events = Vec::new();
        stream(
            send(&call).unwrap(),
            &mut parser,
            &AtomicBool::new(false),
            |e| events.push(e),
        );
        assert_eq!(events, vec![AiEvent::TextDelta { text: "ok".into() }]);
        assert_eq!((parser.input_tokens, parser.output_tokens), (2, 1));
    }

    #[test]
    fn non_2xx_responses_become_errors_with_the_body() {
        let base = serve("401 Unauthorized", "{\"error\":{\"message\":\"bad key\"}}");
        let err = send(&models_call(ByokProvider::Custom, &creds("x", Some(&base))))
            .err()
            .unwrap();
        assert!(
            err.starts_with("HTTP 401") && err.contains("bad key"),
            "{err}"
        );
    }
}
