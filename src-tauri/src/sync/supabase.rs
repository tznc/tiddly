//! [`Remote`] over Supabase's PostgREST API (see supabase/migrations).
//!
//! - Push calls the `push_changes` RPC; pull reads `changes` under RLS.
//! - `bytea` values travel as Postgres hex strings (`\x0a1b…`).
//! - HTTP 402 (errcode PT402) means no active subscription.
//! - Account calls (key backup, wiki creation, membership) live here too.
//! - Encrypted asset bodies go to the private `wiki-assets` Storage bucket.

use std::collections::HashMap;
use std::time::Duration;

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

use super::crypto::{KdfParams, KeyBackup, KEY_LEN};
use super::engine::{Remote, RemoteRow, SyncError};

/// Storage bucket for encrypted asset bodies (see supabase/migrations).
const ASSET_BUCKET: &str = "wiki-assets";
/// Largest asset body read back; the bucket's own limit is 50 MiB.
const MAX_ASSET_BYTES: u64 = 64 * 1024 * 1024;

pub struct SupabaseRemote {
    rest_url: String,
    storage_url: String,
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
            storage_url: format!("{}/storage/v1", project_url.trim_end_matches('/')),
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

impl SupabaseRemote {
    fn post_json(&self, path: &str, body: Value, prefer: &str) -> Result<String, SyncError> {
        let request = self
            .agent
            .post(&format!("{}/{path}", self.rest_url))
            .header("apikey", &self.api_key)
            .header("authorization", &format!("Bearer {}", self.access_token))
            .header("prefer", prefer)
            .send_json(body);
        self.send(request)
    }

    fn get_rows<T: for<'de> Deserialize<'de>>(&self, path: &str) -> Result<Vec<T>, SyncError> {
        let request = self
            .agent
            .get(&format!("{}/{path}", self.rest_url))
            .header("apikey", &self.api_key)
            .header("authorization", &format!("Bearer {}", self.access_token))
            .call();
        let body = self.send(request)?;
        serde_json::from_str(&body)
            .map_err(|e| SyncError::Network(format!("bad response from {path}: {e}")))
    }

    /// The signed-in user, from the access token's `sub` claim.
    pub fn user_id(&self) -> Result<Uuid, SyncError> {
        let claims = self
            .access_token
            .split('.')
            .nth(1)
            .and_then(|part| URL_SAFE_NO_PAD.decode(part).ok())
            .and_then(|json| serde_json::from_slice::<Value>(&json).ok())
            .ok_or(SyncError::Unauthorized)?;
        claims["sub"]
            .as_str()
            .and_then(|sub| sub.parse().ok())
            .ok_or(SyncError::Unauthorized)
    }

    /// Publishes the user's public key with the passphrase backup of their
    /// secret key, in one transaction. The public key can be set only once;
    /// publishing the same key again replaces the backup.
    pub fn upload_keys(
        &self,
        public_key: &[u8; KEY_LEN],
        backup: &KeyBackup,
    ) -> Result<(), SyncError> {
        self.post_json(
            "rpc/publish_user_keys",
            json!({
                "p_public_key": bytea(public_key),
                "p_ciphertext": bytea(&backup.ciphertext),
                "p_kdf_params": backup.kdf_params,
            }),
            "return=minimal",
        )
        .map(|_| ())
    }

    pub fn fetch_key_backup(&self) -> Result<Option<KeyBackup>, SyncError> {
        #[derive(Deserialize)]
        struct Row {
            ciphertext: String,
            kdf_params: KdfParams,
        }
        let path = format!(
            "user_key_backups?select=ciphertext,kdf_params&user_id=eq.{}",
            self.user_id()?
        );
        let Some(row) = self.get_rows::<Row>(&path)?.into_iter().next() else {
            return Ok(None);
        };
        let ciphertext = from_bytea(&row.ciphertext).map_err(SyncError::Corrupt)?;
        Ok(Some(KeyBackup {
            ciphertext,
            kdf_params: row.kdf_params,
        }))
    }

    pub fn fetch_public_key(&self, user_id: Uuid) -> Result<Option<[u8; KEY_LEN]>, SyncError> {
        #[derive(Deserialize)]
        struct Row {
            public_key: String,
        }
        let path = format!("user_public_keys?select=public_key&user_id=eq.{user_id}");
        let Some(row) = self.get_rows::<Row>(&path)?.into_iter().next() else {
            return Ok(None);
        };
        let key = from_bytea(&row.public_key).map_err(SyncError::Corrupt)?;
        key.try_into()
            .map(Some)
            .map_err(|_| SyncError::Corrupt("public key has the wrong length".into()))
    }

    /// Creates a remote wiki owned by the signed-in user. `wrapped_key` is
    /// the wiki key sealed to the owner's own public key.
    pub fn create_wiki(&self, wrapped_key: &[u8]) -> Result<Uuid, SyncError> {
        let body = self.post_json(
            "rpc/create_wiki",
            json!({ "p_wrapped_key": bytea(wrapped_key) }),
            "return=representation",
        )?;
        serde_json::from_str::<Uuid>(&body)
            .map_err(|e| SyncError::Network(format!("bad create_wiki response: {e}")))
    }

    /// Invites an email address to a wiki the signed-in user owns.
    pub fn invite_member(&self, wiki_id: Uuid, email: &str, role: &str) -> Result<Uuid, SyncError> {
        let body = json!({ "p_wiki_id": wiki_id, "p_email": email, "p_role": role });
        let body = self.post_json("rpc/invite_wiki_member", body, "return=representation")?;
        serde_json::from_str::<Uuid>(&body)
            .map_err(|e| SyncError::Network(format!("bad invite_wiki_member response: {e}")))
    }

    /// Accepts an invite sent to the signed-in user's confirmed email.
    pub fn accept_invite(&self, invite_id: Uuid) -> Result<(), SyncError> {
        self.post_json("rpc/accept_wiki_invite", json!({ "p_invite_id": invite_id }), "return=minimal")
            .map(|_| ())
    }

    /// Adds a member who accepted an invite. `wrapped_key` is the wiki key
    /// of `key_version` sealed to their public key.
    pub fn add_member(
        &self,
        wiki_id: Uuid,
        user_id: Uuid,
        role: &str,
        wrapped_key: &[u8],
        key_version: i32,
    ) -> Result<(), SyncError> {
        let body = json!({
            "p_wiki_id": wiki_id,
            "p_user_id": user_id,
            "p_role": role,
            "p_wrapped_key": bytea(wrapped_key),
            "p_key_version": key_version,
        });
        self.post_json("rpc/add_wiki_member", body, "return=minimal")
            .map(|_| ())
    }

    /// Ids of every member of a wiki, the owner included.
    pub fn fetch_member_ids(&self, wiki_id: Uuid) -> Result<Vec<Uuid>, SyncError> {
        #[derive(Deserialize)]
        struct Row {
            user_id: Uuid,
        }
        let path = format!("wiki_members?select=user_id&wiki_id=eq.{wiki_id}");
        Ok(self.get_rows::<Row>(&path)?.into_iter().map(|r| r.user_id).collect())
    }

    /// Removes a member and stores the rotated key (`revoke_wiki_member`).
    pub fn revoke_member(
        &self,
        wiki_id: Uuid,
        user_id: Uuid,
        key_version: i32,
        last_sync_id: i64,
        members: &[Uuid],
        wrapped_keys: &[Vec<u8>],
        prev_key_sealed: &[u8],
    ) -> Result<(), SyncError> {
        let wrapped: Vec<String> = wrapped_keys.iter().map(|k| bytea(k)).collect();
        let body = json!({
            "p_wiki_id": wiki_id,
            "p_user_id": user_id,
            "p_key_version": key_version,
            "p_last_sync_id": last_sync_id,
            "p_members": members,
            "p_wrapped_keys": wrapped,
            "p_prev_key_sealed": bytea(prev_key_sealed),
        });
        self.post_json("rpc/revoke_wiki_member", body, "return=minimal")
            .map(|_| ())
    }

    /// By the version that sealed it: the rotation point and the sealed
    /// previous key.
    pub fn fetch_key_history(
        &self,
        wiki_id: Uuid,
    ) -> Result<HashMap<i32, (i64, Vec<u8>)>, SyncError> {
        #[derive(Deserialize)]
        struct Row {
            key_version: i32,
            rotated_at_sync_id: i64,
            prev_key_sealed: String,
        }
        let path = format!(
            "wiki_key_history?select=key_version,rotated_at_sync_id,prev_key_sealed&wiki_id=eq.{wiki_id}"
        );
        self.get_rows::<Row>(&path)?
            .into_iter()
            .map(|r| {
                let sealed = from_bytea(&r.prev_key_sealed).map_err(SyncError::Corrupt)?;
                Ok((r.key_version, (r.rotated_at_sync_id, sealed)))
            })
            .collect()
    }

    /// The wiki's newest sync id, the point a key rotation takes effect.
    pub fn fetch_last_sync_id(&self, wiki_id: Uuid) -> Result<i64, SyncError> {
        #[derive(Deserialize)]
        struct Row {
            last_sync_id: i64,
        }
        let path = format!("wikis?select=last_sync_id&id=eq.{wiki_id}");
        self.get_rows::<Row>(&path)?
            .into_iter()
            .next()
            .map(|r| r.last_sync_id)
            .ok_or(SyncError::Unauthorized)
    }

    /// The signed-in user's wrapped copy of a wiki key, with its version.
    pub fn fetch_wrapped_key(&self, wiki_id: Uuid) -> Result<(Vec<u8>, i32), SyncError> {
        #[derive(Deserialize)]
        struct Row {
            wrapped_key: String,
            key_version: i32,
        }
        let path = format!(
            "wiki_members?select=wrapped_key,key_version&wiki_id=eq.{wiki_id}&user_id=eq.{}",
            self.user_id()?
        );
        let row = self
            .get_rows::<Row>(&path)?
            .into_iter()
            .next()
            .ok_or(SyncError::Unauthorized)?;
        Ok((
            from_bytea(&row.wrapped_key).map_err(SyncError::Corrupt)?,
            row.key_version,
        ))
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
        self.post_json("rpc/push_changes", body, "return=minimal")
            .map(|_| ())
    }

    fn pull(&self, wiki_id: Uuid, after: i64, limit: usize) -> Result<Vec<RemoteRow>, SyncError> {
        let path = format!(
            "changes?select=sync_id,tiddler_key,key_version,payload&wiki_id=eq.{wiki_id}&sync_id=gt.{after}&order=sync_id.asc&limit={limit}"
        );
        #[derive(Deserialize)]
        struct Row {
            sync_id: i64,
            tiddler_key: String,
            key_version: i32,
            payload: String,
        }
        let rows: Vec<Row> = self.get_rows(&path)?;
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

    fn upload_asset(&self, _wiki_id: Uuid, object: &str, ciphertext: &[u8]) -> Result<(), SyncError> {
        let request = self
            .agent
            .post(&format!("{}/object/{ASSET_BUCKET}/{object}", self.storage_url))
            .header("apikey", &self.api_key)
            .header("authorization", &format!("Bearer {}", self.access_token))
            .header("content-type", "application/octet-stream")
            .header("x-upsert", "false")
            .send(ciphertext);
        match self.send(request) {
            Ok(_) => Ok(()),
            // Already uploaded by an earlier attempt: objects never change.
            Err(SyncError::Network(message)) if is_duplicate(&message) => Ok(()),
            Err(error) => Err(error),
        }
    }

    fn download_asset(&self, _wiki_id: Uuid, object: &str) -> Result<Vec<u8>, SyncError> {
        let mut response = self
            .agent
            .get(&format!("{}/object/authenticated/{ASSET_BUCKET}/{object}", self.storage_url))
            .header("apikey", &self.api_key)
            .header("authorization", &format!("Bearer {}", self.access_token))
            .call()
            .map_err(|e| SyncError::Network(e.to_string()))?;
        let status = response.status().as_u16();
        if !(200..300).contains(&status) {
            let body = response.body_mut().read_to_string().unwrap_or_default();
            return Err(match status {
                401 | 403 => SyncError::Unauthorized,
                _ => SyncError::Network(format!("HTTP {status}: {body}")),
            });
        }
        response
            .body_mut()
            .with_config()
            .limit(MAX_ASSET_BYTES)
            .read_to_vec()
            .map_err(|e| SyncError::Network(e.to_string()))
    }
}

/// Storage reports an existing object as 409, or as 400 with
/// `"statusCode":"409"` / "Duplicate".
fn is_duplicate(message: &str) -> bool {
    message.starts_with("HTTP 409") || message.contains("\"409\"") || message.contains("Duplicate")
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
