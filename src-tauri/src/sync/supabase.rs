//! [`Remote`] over Supabase's PostgREST API (see supabase/migrations).
//!
//! - Push calls the `push_changes` RPC; pull reads `changes` under RLS.
//! - `bytea` values travel as Postgres hex strings (`\x0a1b…`).
//! - HTTP 402 (errcode PT402) means no active subscription.

use std::time::Duration;

use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use super::engine::{Remote, RemoteRow, SyncError};

pub struct SupabaseRemote {
    rest_url: String,
    api_key: String,
    access_token: String,
    agent: ureq::Agent,
}

impl SupabaseRemote {
    /// `project_url` is the project root, e.g. `https://xyz.supabase.co`.
    pub fn new(project_url: &str, api_key: &str, access_token: &str) -> Self {
        let agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .timeout_global(Some(Duration::from_secs(30)))
            .build()
            .into();
        Self {
            rest_url: format!("{}/rest/v1", project_url.trim_end_matches('/')),
            api_key: api_key.into(),
            access_token: access_token.into(),
            agent,
        }
    }

    fn send(
        &self,
        request: Result<ureq::http::Response<ureq::Body>, ureq::Error>,
    ) -> Result<String, SyncError> {
        let mut response = request.map_err(|e| SyncError::Network(e.to_string()))?;
        let status = response.status().as_u16();
        let body = response
            .body_mut()
            .read_to_string()
            .map_err(|e| SyncError::Network(e.to_string()))?;
        if (200..300).contains(&status) {
            return Ok(body);
        }
        let code = serde_json::from_str::<Value>(&body)
            .ok()
            .and_then(|v| v["code"].as_str().map(str::to_string))
            .unwrap_or_default();
        Err(match (status, code.as_str()) {
            (402, _) | (_, "PT402") => SyncError::PaymentRequired,
            (_, "40001") => SyncError::StaleKey,
            (401, _) | (403, _) | (_, "42501") => SyncError::Unauthorized,
            _ => SyncError::Network(format!("HTTP {status}: {body}")),
        })
    }
}

impl Remote for SupabaseRemote {
    fn push(
        &self,
        wiki_id: Uuid,
        device_id: Uuid,
        key_version: i32,
        batch: &[(Vec<u8>, Vec<u8>)],
    ) -> Result<(), SyncError> {
        let body = json!({
            "p_wiki_id": wiki_id,
            "p_device_id": device_id,
            "p_key_version": key_version,
            "p_tiddler_keys": batch.iter().map(|(k, _)| bytea(k)).collect::<Vec<_>>(),
            "p_payloads": batch.iter().map(|(_, p)| bytea(p)).collect::<Vec<_>>(),
        });
        let request = self
            .agent
            .post(&format!("{}/rpc/push_changes", self.rest_url))
            .header("apikey", &self.api_key)
            .header("authorization", &format!("Bearer {}", self.access_token))
            .send_json(body);
        self.send(request).map(|_| ())
    }

    fn pull(&self, wiki_id: Uuid, after: i64, limit: usize) -> Result<Vec<RemoteRow>, SyncError> {
        let url = format!(
            "{}/changes?select=sync_id,tiddler_key,key_version,payload&wiki_id=eq.{wiki_id}&sync_id=gt.{after}&order=sync_id.asc&limit={limit}",
            self.rest_url
        );
        let request = self
            .agent
            .get(&url)
            .header("apikey", &self.api_key)
            .header("authorization", &format!("Bearer {}", self.access_token))
            .call();
        let body = self.send(request)?;

        #[derive(Deserialize)]
        struct Row {
            sync_id: i64,
            tiddler_key: String,
            key_version: i32,
            payload: String,
        }
        let rows: Vec<Row> = serde_json::from_str(&body)
            .map_err(|e| SyncError::Network(format!("bad pull response: {e}")))?;
        rows.into_iter()
            .map(|row| {
                let corrupt = |e: String| SyncError::Corrupt(format!("row {}: {e}", row.sync_id));
                Ok(RemoteRow {
                    sync_id: row.sync_id,
                    tiddler_key: from_bytea(&row.tiddler_key).map_err(corrupt)?,
                    key_version: row.key_version,
                    payload: from_bytea(&row.payload).map_err(corrupt)?,
                })
            })
            .collect()
    }
}

/// Postgres hex `bytea` literal.
pub fn bytea(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(2 + bytes.len() * 2);
    out.push_str("\\x");
    for byte in bytes {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

pub fn from_bytea(text: &str) -> Result<Vec<u8>, String> {
    let hex = text
        .strip_prefix("\\x")
        .ok_or("bytea is not in hex format")?;
    if hex.len() % 2 != 0 {
        return Err("bytea hex has an odd length".into());
    }
    (0..hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).map_err(|e| e.to_string()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bytea_round_trips() {
        let bytes = [0u8, 1, 0xab, 0xff];
        assert_eq!(bytea(&bytes), "\\x0001abff");
        assert_eq!(from_bytea(&bytea(&bytes)).unwrap(), bytes);
        assert!(from_bytea("0001").is_err());
        assert!(from_bytea("\\x0").is_err());
        assert!(from_bytea("\\xzz").is_err());
    }
}
