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
            (
                "authorization".into(),
                format!("Bearer {}", self.access_token),
            ),
        ]
    }
}

/// A chat through the hosted proxy. Tools and tool turns use the proxy's neutral form.
pub fn chat_call(
    auth: &HostedAuth,
    model: &str,
    system: Option<&str>,
    turns: &[Turn],
    tools: &[ToolSpec],
) -> HttpCall {
    let mut body = json!({ "model": model, "messages": ai_turns::neutral_messages(turns) });
    if let Some(system) = system.filter(|s| !s.is_empty()) {
        body["system"] = json!(system);
    }
    if !tools.is_empty() {
        body["tools"] = ai_turns::neutral_tools(tools);
    }
    HttpCall {
        method: "POST",
        url: auth.url("functions/v1/ai-proxy"),
        headers: auth.headers(),
        body: Some(body),
    }
}

/// The enabled models with list and Tiddly prices per million tokens.
pub fn models_call(auth: &HostedAuth) -> HttpCall {
    HttpCall {
        method: "POST",
        url: auth.url("rest/v1/rpc/ai_price_list"),
        headers: auth.headers(),
        body: Some(json!({})),
    }
}

pub fn usage_call(auth: &HostedAuth) -> HttpCall {
    HttpCall {
        method: "POST",
        url: auth.url("rest/v1/rpc/ai_usage_summary"),
        headers: auth.headers(),
        body: Some(json!({})),
    }
}

/// This billing month's hosted AI. Billing is managed on tiddly.app/account.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AiUsage {
    pub plan: String,
    pub used_tokens: u64,
    /// Charged this month, before included credit and tax.
    pub billed_usd: f64,
    /// `None` on the free plan.
    pub spend_limit_usd: Option<f64>,
    pub included_usd: f64,
    /// The next billing date (RFC 3339); `None` on the free plan.
    pub resets_at: Option<String>,
}

/// USD per million tokens. A cache price is `None` when the provider does not charge it.
#[derive(Debug, Clone, Serialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct TokenPrices {
    pub input: f64,
    pub output: f64,
    pub cache_write: Option<f64>,
    pub cache_read: Option<f64>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HostedModel {
    pub id: String,
    pub provider: String,
    pub tier: String,
    /// A model the user's plan cannot use: every model on the free plan, `pro` models on Sync.
    pub locked: bool,
    /// The provider's list price.
    pub list: TokenPrices,
    /// What Tiddly bills: the list price with the markup.
    pub tiddly: TokenPrices,
}

fn prices(row: &Value, prefix: &str) -> TokenPrices {
    let get = |name: &str| row[format!("{prefix}{name}_usd_per_mtok")].as_f64();
    let charged = |name: &str| get(name).filter(|p| *p > 0.0);
    TokenPrices {
        input: get("input").unwrap_or_default(),
        output: get("output").unwrap_or_default(),
        cache_write: charged("cache_write"),
        cache_read: charged("cache_read"),
    }
}

pub fn parse_usage(body: &Value) -> Result<AiUsage, String> {
    let row = body.get(0).unwrap_or(body);
    Ok(AiUsage {
        plan: row["plan"]
            .as_str()
            .ok_or("usage summary has no plan")?
            .to_string(),
        used_tokens: row["used_tokens"].as_u64().unwrap_or(0),
        billed_usd: row["billed_usd"].as_f64().unwrap_or(0.0),
        spend_limit_usd: row["spend_limit_usd"].as_f64(),
        included_usd: row["included_usd"].as_f64().unwrap_or(0.0),
        resets_at: row["resets_at"].as_str().map(str::to_string),
    })
}

pub fn parse_models(body: &Value, plan: &str) -> Vec<HostedModel> {
    body.as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| {
            let tier = m["tier"].as_str()?.to_string();
            Some(HostedModel {
                id: m["model_id"].as_str()?.into(),
                provider: m["provider"].as_str().unwrap_or_default().into(),
                locked: !(plan == "pro" || (plan == "sync" && tier == "sync")),
                tier,
                list: prices(m, ""),
                tiddly: prices(m, "tiddly_"),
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
        "429" => (
            "Monthly AI spend limit reached. Raise it at tiddly.app/account.".into(),
            false,
        ),
        _ => (message, false),
    }
}

/// Runs a call and parses its JSON body.
pub fn fetch_json(call: &HttpCall) -> Result<Value, String> {
    let mut body = String::new();
    std::io::Read::read_to_string(&mut crate::ai_http::send(call)?, &mut body)
        .map_err(|e| e.to_string())?;
    serde_json::from_str(&body).map_err(|e| format!("Unexpected response: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn auth(url: &str, token: &str) -> HostedAuth {
        HostedAuth {
            project_url: url.into(),
            api_key: "anon".into(),
            access_token: token.into(),
        }
    }

    #[test]
    fn chat_goes_to_the_proxy_with_the_user_token() {
        let msgs = [Turn::User("hi".into())];
        let call = chat_call(
            &auth("https://x.supabase.co/", "jwt"),
            "luna",
            Some("sys"),
            &msgs,
            &[],
        );
        assert_eq!(call.url, "https://x.supabase.co/functions/v1/ai-proxy");
        assert!(call
            .headers
            .contains(&("authorization".into(), "Bearer jwt".into())));
        assert_eq!(
            call.body.unwrap(),
            json!({ "model": "luna", "system": "sys", "messages": [{ "role": "user", "content": "hi" }] })
        );
    }

    #[test]
    fn models_come_from_the_price_list_with_list_and_tiddly_prices() {
        let call = models_call(&auth("https://x.supabase.co", "jwt"));
        assert_eq!(
            (call.method, call.url.as_str()),
            ("POST", "https://x.supabase.co/rest/v1/rpc/ai_price_list")
        );
        let rows = json!([{
            "model_id": "gpt-6-luna", "provider": "openai", "tier": "sync",
            "input_usd_per_mtok": 0.1, "output_usd_per_mtok": 0.5, "cache_write_usd_per_mtok": 0, "cache_read_usd_per_mtok": 0.01,
            "tiddly_input_usd_per_mtok": 0.11, "tiddly_output_usd_per_mtok": 0.55,
            "tiddly_cache_write_usd_per_mtok": 0, "tiddly_cache_read_usd_per_mtok": 0.011
        }]);
        let luna = &parse_models(&rows, "sync")[0];
        assert_eq!((luna.id.as_str(), luna.locked), ("gpt-6-luna", false));
        assert_eq!(
            luna.list,
            TokenPrices {
                input: 0.1,
                output: 0.5,
                cache_write: None,
                cache_read: Some(0.01)
            }
        );
        assert_eq!(
            luna.tiddly,
            TokenPrices {
                input: 0.11,
                output: 0.55,
                cache_write: None,
                cache_read: Some(0.011)
            }
        );
    }

    #[test]
    fn models_unlock_by_plan() {
        let rows = json!([{ "model_id": "luna", "provider": "anthropic", "tier": "sync" }, { "model_id": "big", "provider": "openai", "tier": "pro" }]);
        assert!(parse_models(&rows, "free").iter().all(|m| m.locked));
        let sync = parse_models(&rows, "sync");
        assert_eq!((sync[0].locked, sync[1].locked), (false, true));
        assert!(parse_models(&rows, "pro").iter().all(|m| !m.locked));
    }

    #[test]
    fn parses_usage_on_free_and_paid_plans() {
        let free = parse_usage(&json!([{ "plan": "free", "used_tokens": 0, "billed_usd": 0, "spend_limit_usd": null, "included_usd": null, "resets_at": null }])).unwrap();
        assert_eq!(
            free,
            AiUsage {
                plan: "free".into(),
                used_tokens: 0,
                billed_usd: 0.0,
                spend_limit_usd: None,
                included_usd: 0.0,
                resets_at: None
            }
        );
        let sync = parse_usage(&json!([{
            "plan": "sync", "used_tokens": 1200, "billed_usd": 3.25, "spend_limit_usd": 10,
            "included_usd": 0, "resets_at": "2027-01-05T00:00:00+00:00"
        }]))
        .unwrap();
        assert_eq!(
            sync,
            AiUsage {
                plan: "sync".into(),
                used_tokens: 1200,
                billed_usd: 3.25,
                spend_limit_usd: Some(10.0),
                included_usd: 0.0,
                resets_at: Some("2027-01-05T00:00:00+00:00".into()),
            }
        );
    }

    #[test]
    fn quota_refusals_ask_for_an_upgrade() {
        let body = r#"HTTP 402: {"error":"monthly AI token budget exhausted","upgrade":true}"#;
        assert_eq!(
            describe_error(body),
            ("monthly AI token budget exhausted".into(), true)
        );
        assert_eq!(describe_error("HTTP 401: {}").1, false);
        assert_eq!(describe_error("Request failed").0, "Request failed");
    }

    #[test]
    fn a_reached_spend_limit_points_to_the_account_page() {
        let body = r#"HTTP 429: {"error":"monthly AI spend limit reached","spendLimit":true}"#;
        assert_eq!(
            describe_error(body),
            (
                "Monthly AI spend limit reached. Raise it at tiddly.app/account.".into(),
                false
            )
        );
    }

    /// Against the local stack (`npx supabase start`): set SUPABASE_TEST_URL
    /// and SUPABASE_TEST_ANON_KEY. Signs up a fresh user and reads the real
    /// usage summary and catalogue under RLS.
    #[test]
    fn local_stack_reports_free_usage_and_catalogue() {
        let (Ok(url), Ok(anon)) = (
            std::env::var("SUPABASE_TEST_URL"),
            std::env::var("SUPABASE_TEST_ANON_KEY"),
        ) else {
            return;
        };
        let signup = HttpCall {
            method: "POST",
            url: format!("{url}/auth/v1/signup"),
            headers: vec![
                ("content-type".into(), "application/json".into()),
                ("apikey".into(), anon.clone()),
            ],
            body: Some(
                json!({ "email": format!("ai-{}@test.local", uuid::Uuid::new_v4()), "password": "pw-123456" }),
            ),
        };
        let token = fetch_json(&signup).unwrap()["access_token"]
            .as_str()
            .unwrap()
            .to_string();
        let auth = HostedAuth {
            project_url: url,
            api_key: anon,
            access_token: token,
        };
        let usage = parse_usage(&fetch_json(&usage_call(&auth)).unwrap()).unwrap();
        assert_eq!(
            usage,
            AiUsage {
                plan: "free".into(),
                used_tokens: 0,
                billed_usd: 0.0,
                spend_limit_usd: None,
                included_usd: 0.0,
                resets_at: None
            }
        );
        let models = parse_models(&fetch_json(&models_call(&auth)).unwrap(), &usage.plan);
        let sonnet = models.iter().find(|m| m.id == "claude-sonnet-5-5").unwrap();
        assert!(sonnet.locked);
        assert!((sonnet.tiddly.input - 2.2).abs() < 1e-9);
    }
}
