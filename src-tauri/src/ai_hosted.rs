//! Hosted model access through the `ai-proxy` Edge Function, signed in with
//! the user's Supabase session. The proxy holds the provider keys, enforces
//! the plan and meters usage (see supabase/migrations/*_ai_quota.sql).

use serde::Serialize;
use serde_json::{json, Value};

use crate::ai_http::HttpCall;
use crate::ai_turns::{self, ToolSpec, Turn};

#[derive(Debug, Clone)]
pub struct HostedAuth {
    pub project_url: String,
    pub api_key: String,
    pub access_token: String,
}

impl HostedAuth {
    fn url(&self, path: &str) -> String {
        format!("{}/{path}", self.project_url.trim_end_matches('/'))
    }

    fn headers(&self) -> Vec<(String, String)> {
        vec![
            ("content-type".into(), "application/json".into()),
            ("apikey".into(), self.api_key.clone()),
            ("authorization".into(), format!("Bearer {}", self.access_token)),
        ]
    }
}

/// A chat through the hosted proxy. Tools and tool turns use the proxy's neutral form.
pub fn chat_call(auth: &HostedAuth, model: &str, system: Option<&str>, turns: &[Turn], tools: &[ToolSpec]) -> HttpCall {
    let mut body = json!({ "model": model, "messages": ai_turns::neutral_messages(turns) });
    if let Some(system) = system.filter(|s| !s.is_empty()) {
        body["system"] = json!(system);
    }
    if !tools.is_empty() {
        body["tools"] = ai_turns::neutral_tools(tools);
    }
    HttpCall { method: "POST", url: auth.url("functions/v1/ai-proxy"), headers: auth.headers(), body: Some(body) }
}

pub fn models_call(auth: &HostedAuth) -> HttpCall {
    HttpCall {
        method: "GET",
        url: auth.url("rest/v1/ai_models?select=id,provider,tier&enabled=eq.true&order=tier,id"),
        headers: auth.headers(),
        body: None,
    }
}

pub fn usage_call(auth: &HostedAuth) -> HttpCall {
    HttpCall { method: "POST", url: auth.url("rest/v1/rpc/ai_usage_summary"), headers: auth.headers(), body: Some(json!({})) }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiUsage {
    pub plan: String,
    pub used_tokens: u64,
    /// `None` when the plan has no ceiling.
    pub limit_tokens: Option<u64>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HostedModel {
    pub id: String,
    pub provider: String,
    pub tier: String,
    /// A model the user's plan cannot use: every model on the free plan, `pro` models on Sync.
    pub locked: bool,
}

pub fn parse_usage(body: &Value) -> Result<AiUsage, String> {
    let row = body.get(0).unwrap_or(body);
    Ok(AiUsage {
        plan: row["plan"].as_str().ok_or("usage summary has no plan")?.to_string(),
        used_tokens: row["used_tokens"].as_u64().unwrap_or(0),
        limit_tokens: row["limit_tokens"].as_u64(),
    })
}

pub fn parse_models(body: &Value, plan: &str) -> Vec<HostedModel> {
    body.as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| {
            let tier = m["tier"].as_str()?.to_string();
            Some(HostedModel {
                id: m["id"].as_str()?.into(),
                provider: m["provider"].as_str().unwrap_or_default().into(),
                locked: !(plan == "pro" || (plan == "sync" && tier == "sync")),
                tier,
            })
        })
        .collect()
}

/// Maps an `ai_http::send` error to a message and whether it needs an upgrade
/// (HTTP 402: hosted AI needs Sync or Pro, or the model needs Pro).
pub fn describe_error(error: &str) -> (String, bool) {
    let Some(rest) = error.strip_prefix("HTTP ") else {
        return (error.to_string(), false);
    };
    let (status, body) = rest.split_once(": ").unwrap_or((rest, ""));
    let message = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| v["error"].as_str().map(str::to_string))
        .unwrap_or_else(|| error.to_string());
    match status {
        "402" => (message, true),
        "401" => ("Sign in to use hosted models.".into(), false),
        _ => (message, false),
    }
}

/// Runs a call and parses its JSON body.
pub fn fetch_json(call: &HttpCall) -> Result<Value, String> {
    let mut body = String::new();
    std::io::Read::read_to_string(&mut crate::ai_http::send(call)?, &mut body).map_err(|e| e.to_string())?;
    serde_json::from_str(&body).map_err(|e| format!("Unexpected response: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn auth(url: &str, token: &str) -> HostedAuth {
        HostedAuth { project_url: url.into(), api_key: "anon".into(), access_token: token.into() }
    }

    #[test]
    fn chat_goes_to_the_proxy_with_the_user_token() {
        let msgs = [Turn::User("hi".into())];
        let call = chat_call(&auth("https://x.supabase.co/", "jwt"), "luna", Some("sys"), &msgs, &[]);
        assert_eq!(call.url, "https://x.supabase.co/functions/v1/ai-proxy");
        assert!(call.headers.contains(&("authorization".into(), "Bearer jwt".into())));
        assert_eq!(call.body.unwrap(), json!({ "model": "luna", "system": "sys", "messages": [{ "role": "user", "content": "hi" }] }));
    }

    #[test]
    fn models_unlock_by_plan() {
        let rows = json!([{ "id": "luna", "provider": "anthropic", "tier": "sync" }, { "id": "big", "provider": "openai", "tier": "pro" }]);
        assert!(parse_models(&rows, "free").iter().all(|m| m.locked));
        let sync = parse_models(&rows, "sync");
        assert_eq!((sync[0].locked, sync[1].locked), (false, true));
        assert!(parse_models(&rows, "pro").iter().all(|m| !m.locked));
    }

    #[test]
    fn parses_usage_with_and_without_a_ceiling() {
        let free = parse_usage(&json!([{ "plan": "free", "used_tokens": 10, "limit_tokens": 200000 }])).unwrap();
        assert_eq!(free, AiUsage { plan: "free".into(), used_tokens: 10, limit_tokens: Some(200000) });
        let paid = parse_usage(&json!([{ "plan": "pro", "used_tokens": 10, "limit_tokens": null }])).unwrap();
        assert_eq!(paid.limit_tokens, None);
    }

    #[test]
    fn quota_refusals_ask_for_an_upgrade() {
        let body = r#"HTTP 402: {"error":"monthly AI token budget exhausted","upgrade":true}"#;
        assert_eq!(describe_error(body), ("monthly AI token budget exhausted".into(), true));
        assert_eq!(describe_error("HTTP 401: {}").1, false);
        assert_eq!(describe_error("Request failed").0, "Request failed");
    }

    /// Against the local stack (`npx supabase start`): set SUPABASE_TEST_URL
    /// and SUPABASE_TEST_ANON_KEY. Signs up a fresh user and reads the real
    /// usage summary and catalogue under RLS.
    #[test]
    fn local_stack_reports_free_usage_and_catalogue() {
        let (Ok(url), Ok(anon)) = (std::env::var("SUPABASE_TEST_URL"), std::env::var("SUPABASE_TEST_ANON_KEY")) else {
            return;
        };
        let signup = HttpCall {
            method: "POST",
            url: format!("{url}/auth/v1/signup"),
            headers: vec![("content-type".into(), "application/json".into()), ("apikey".into(), anon.clone())],
            body: Some(json!({ "email": format!("ai-{}@test.local", uuid::Uuid::new_v4()), "password": "pw-123456" })),
        };
        let token = fetch_json(&signup).unwrap()["access_token"].as_str().unwrap().to_string();
        let auth = HostedAuth { project_url: url, api_key: anon, access_token: token };
        let usage = parse_usage(&fetch_json(&usage_call(&auth)).unwrap()).unwrap();
        assert_eq!(usage, AiUsage { plan: "free".into(), used_tokens: 0, limit_tokens: None });
        assert!(fetch_json(&models_call(&auth)).unwrap().is_array());
    }
}
