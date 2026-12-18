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
use super::identity::{DeviceCert, DevicePublic};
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

    /// Key setup: the identity key, the recovery device and the backup of
    /// both secrets, in one transaction (`publish_identity`).
    pub fn publish_identity(
        &self,
        identity: &[u8; KEY_LEN],
        recovery: &DeviceCert,
        backup: &KeyBackup,
    ) -> Result<(), SyncError> {
        let body = json!({
            "p_identity_key": bytea(identity),
            "p_recovery_id": recovery.device_id,
            "p_x25519": bytea(&recovery.public.x25519),
            "p_kem": bytea(&recovery.public.kem),
            "p_signing": bytea(&recovery.public.signing),
            "p_cert_sig": bytea(&recovery.signature),
            "p_backup": bytea(&backup.ciphertext),
            "p_kdf_params": backup.kdf_params,
        });
        self.post_json("rpc/publish_identity", body, "return=minimal").map(|_| ())
    }

    /// Registers one of the signed-in user's devices with its certificate.
    pub fn register_device(&self, cert: &DeviceCert) -> Result<(), SyncError> {
        let body = json!({
            "p_id": cert.device_id,
            "p_kind": "device",
            "p_x25519": bytea(&cert.public.x25519),
            "p_kem": bytea(&cert.public.kem),
            "p_signing": bytea(&cert.public.signing),
            "p_cert_sig": bytea(&cert.signature),
        });
        self.post_json("rpc/register_device", body, "return=minimal").map(|_| ())
    }

    pub fn fetch_identity(&self, user_id: Uuid) -> Result<Option<[u8; KEY_LEN]>, SyncError> {
        #[derive(Deserialize)]
        struct Row {
            identity_key: String,
        }
        let path = format!("account_identities?select=identity_key&user_id=eq.{user_id}");
        let Some(row) = self.get_rows::<Row>(&path)?.into_iter().next() else {
            return Ok(None);
        };
        fixed(&row.identity_key).map(Some)
    }

    /// A user's live devices, the recovery device included, as certificates
    /// the caller must verify against the user's identity key.
    pub fn fetch_devices(&self, user_id: Uuid) -> Result<Vec<DeviceCert>, SyncError> {
        self.fetch_device_certs(user_id, false)
    }

    /// Every device a user ever linked, unlinked ones included: their
    /// earlier changes stay valid, so their signing keys are still needed.
    pub fn fetch_all_devices(&self, user_id: Uuid) -> Result<Vec<DeviceCert>, SyncError> {
        self.fetch_device_certs(user_id, true)
    }

    fn fetch_device_certs(&self, user_id: Uuid, include_unlinked: bool) -> Result<Vec<DeviceCert>, SyncError> {
        #[derive(Deserialize)]
        struct Row {
            id: Uuid,
            x25519: String,
            kem: String,
            signing: String,
            cert_sig: String,
        }
        let live = if include_unlinked { "" } else { "&revoked_at=is.null" };
        let path = format!("devices?select=id,x25519,kem,signing,cert_sig&user_id=eq.{user_id}{live}&order=id");
        self.get_rows::<Row>(&path)?
            .into_iter()
            .map(|r| {
                Ok(DeviceCert {
                    user_id,
                    device_id: r.id,
                    public: DevicePublic {
                        x25519: fixed(&r.x25519)?,
                        kem: from_bytea(&r.kem).map_err(SyncError::Corrupt)?,
                        signing: fixed(&r.signing)?,
                    },
                    signature: fixed(&r.cert_sig)?,
                })
            })
            .collect()
    }

    /// Creates a wiki with the id the client chose, its first key wrapped to
    /// every live device of the signed-in user.
    pub fn create_device_wiki(
        &self,
        wiki_id: Uuid,
        device_ids: &[Uuid],
        wrapped_keys: &[Vec<u8>],
    ) -> Result<Uuid, SyncError> {
        let wraps: Vec<String> = wrapped_keys.iter().map(|k| bytea(k)).collect();
        let body = json!({ "p_wiki_id": wiki_id, "p_device_ids": device_ids, "p_wrapped_keys": wraps });
        let body = self.post_json("rpc/create_device_wiki", body, "return=representation")?;
        serde_json::from_str::<Uuid>(&body)
            .map_err(|e| SyncError::Network(format!("bad create_device_wiki response: {e}")))
    }

    /// The newest wiki key wrapped to `device_id`, with its version.
    pub fn fetch_device_wrap(&self, wiki_id: Uuid, device_id: Uuid) -> Result<Option<(Vec<u8>, i32)>, SyncError> {
        #[derive(Deserialize)]
        struct Row {
            wrapped_key: String,
            key_version: i32,
        }
        let path = format!(
            "wiki_device_keys?select=wrapped_key,key_version&wiki_id=eq.{wiki_id}&device_id=eq.{device_id}&order=key_version.desc&limit=1"
        );
        let Some(row) = self.get_rows::<Row>(&path)?.into_iter().next() else {
            return Ok(None);
        };
        Ok(Some((from_bytea(&row.wrapped_key).map_err(SyncError::Corrupt)?, row.key_version)))
    }

    /// Adds the current wiki key wrapped for devices that lack it.
    pub fn add_device_wraps(
        &self,
        wiki_id: Uuid,
        key_version: i32,
        device_ids: &[Uuid],
        wrapped_keys: &[Vec<u8>],
    ) -> Result<(), SyncError> {
        let wraps: Vec<String> = wrapped_keys.iter().map(|k| bytea(k)).collect();
        let body = json!({
            "p_wiki_id": wiki_id,
            "p_key_version": key_version,
            "p_device_ids": device_ids,
            "p_wrapped_keys": wraps,
        });
        self.post_json("rpc/add_device_wraps", body, "return=minimal").map(|_| ())
    }

    /// A new device asks to be linked (`request_device_link`).
    pub fn request_device_link(&self, id: Uuid, public: &DevicePublic, mac: &[u8]) -> Result<(), SyncError> {
        let body = json!({
            "p_id": id,
            "p_x25519": bytea(&public.x25519),
            "p_kem": bytea(&public.kem),
            "p_signing": bytea(&public.signing),
            "p_request_mac": bytea(mac),
        });
        self.post_json("rpc/request_device_link", body, "return=minimal").map(|_| ())
    }

    /// Unanswered link requests of the signed-in user: id, keys and MAC.
    pub fn fetch_open_link_requests(&self) -> Result<Vec<(Uuid, DevicePublic, Vec<u8>)>, SyncError> {
        #[derive(Deserialize)]
        struct Row {
            id: Uuid,
            x25519: String,
            kem: String,
            signing: String,
            request_mac: String,
        }
        let path = "device_link_requests?select=id,x25519,kem,signing,request_mac&response=is.null";
        self.get_rows::<Row>(path)?
            .into_iter()
            .map(|r| {
                let public = DevicePublic {
                    x25519: fixed(&r.x25519)?,
                    kem: from_bytea(&r.kem).map_err(SyncError::Corrupt)?,
                    signing: fixed(&r.signing)?,
                };
                Ok((r.id, public, from_bytea(&r.request_mac).map_err(SyncError::Corrupt)?))
            })
            .collect()
    }

    pub fn answer_device_link(&self, id: Uuid, response: &[u8], mac: &[u8]) -> Result<(), SyncError> {
        let body = json!({ "p_id": id, "p_response": bytea(response), "p_response_mac": bytea(mac) });
        self.post_json("rpc/answer_device_link", body, "return=minimal").map(|_| ())
    }

    /// The answer to this device's link request, once a linked device gave it.
    pub fn fetch_link_answer(&self, id: Uuid) -> Result<Option<(Vec<u8>, Vec<u8>)>, SyncError> {
        #[derive(Deserialize)]
        struct Row {
            response: Option<String>,
            response_mac: Option<String>,
        }
        let path = format!("device_link_requests?select=response,response_mac&id=eq.{id}");
        let Some(row) = self.get_rows::<Row>(&path)?.into_iter().next() else {
            return Err(SyncError::Local("the link request expired; start again".into()));
        };
        match (row.response, row.response_mac) {
            (Some(response), Some(mac)) => Ok(Some((
                from_bytea(&response).map_err(SyncError::Corrupt)?,
                from_bytea(&mac).map_err(SyncError::Corrupt)?,
            ))),
            _ => Ok(None),
        }
    }

    pub fn delete_device_link(&self, id: Uuid) -> Result<(), SyncError> {
        self.post_json("rpc/delete_device_link", json!({ "p_id": id }), "return=minimal").map(|_| ())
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

    /// By the version that sealed it: the rotation point and the sealed
    /// previous key.
    pub fn fetch_key_history(&self, wiki_id: Uuid) -> Result<HashMap<i32, (i64, Vec<u8>)>, SyncError> {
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
        self.get_rows::<Row>(&path)?.into_iter().next().map(|r| r.last_sync_id).ok_or(SyncError::Unauthorized)
    }

    /// Stores a rotated key (`rotate_wiki_key`).
    pub fn rotate_wiki_key(
        &self,
        wiki_id: Uuid,
        key_version: i32,
        last_sync_id: i64,
        device_ids: &[Uuid],
        wrapped_keys: &[Vec<u8>],
        prev_key_sealed: &[u8],
    ) -> Result<(), SyncError> {
        let wraps: Vec<String> = wrapped_keys.iter().map(|k| bytea(k)).collect();
        let body = json!({
            "p_wiki_id": wiki_id,
            "p_key_version": key_version,
            "p_last_sync_id": last_sync_id,
            "p_device_ids": device_ids,
            "p_wrapped_keys": wraps,
            "p_prev_key_sealed": bytea(prev_key_sealed),
        });
        self.post_json("rpc/rotate_wiki_key", body, "return=minimal").map(|_| ())
    }

    /// A user's live devices: id, kind and when they were linked.
    pub fn fetch_device_list(&self, user_id: Uuid) -> Result<Vec<(Uuid, String, String)>, SyncError> {
        #[derive(Deserialize)]
        struct Row {
            id: Uuid,
            kind: String,
            created_at: String,
        }
        let path = format!("devices?select=id,kind,created_at&user_id=eq.{user_id}&revoked_at=is.null&order=created_at");
        Ok(self.get_rows::<Row>(&path)?.into_iter().map(|r| (r.id, r.kind, r.created_at)).collect())
    }

    /// Key log leaves after `after_seq`, in order: (seq, user id, leaf).
    pub fn fetch_key_log(&self, after_seq: i64) -> Result<Vec<(i64, Uuid, [u8; 32])>, SyncError> {
        #[derive(Deserialize)]
        struct Row {
            seq: i64,
            user_id: Uuid,
            leaf: String,
        }
        let mut out = Vec::new();
        let mut after = after_seq;
        loop {
            let path = format!("key_log?select=seq,user_id,leaf&seq=gt.{after}&order=seq&limit=1000");
            let rows = self.get_rows::<Row>(&path)?;
            let done = rows.len() < 1000;
            for r in rows {
                after = r.seq;
                out.push((r.seq, r.user_id, fixed(&r.leaf)?));
            }
            if done {
                return Ok(out);
            }
        }
    }

    /// A user's live devices with whether each is the recovery device, for
    /// rebuilding their key log leaf.
    pub fn fetch_device_kinds(&self, user_id: Uuid) -> Result<HashMap<Uuid, bool>, SyncError> {
        #[derive(Deserialize)]
        struct Row {
            id: Uuid,
            kind: String,
        }
        let path = format!("devices?select=id,kind&user_id=eq.{user_id}&revoked_at=is.null");
        Ok(self.get_rows::<Row>(&path)?.into_iter().map(|r| (r.id, r.kind == "recovery")).collect())
    }

    /// Removes a member and stores the rotated key (`remove_wiki_member`).
    #[allow(clippy::too_many_arguments)]
    pub fn remove_member(
        &self,
        wiki_id: Uuid,
        user_id: Uuid,
        key_version: i32,
        last_sync_id: i64,
        device_ids: &[Uuid],
        wrapped_keys: &[Vec<u8>],
        prev_key_sealed: &[u8],
    ) -> Result<(), SyncError> {
        let wraps: Vec<String> = wrapped_keys.iter().map(|k| bytea(k)).collect();
        let body = json!({
            "p_wiki_id": wiki_id,
            "p_user_id": user_id,
            "p_key_version": key_version,
            "p_last_sync_id": last_sync_id,
            "p_device_ids": device_ids,
            "p_wrapped_keys": wraps,
            "p_prev_key_sealed": bytea(prev_key_sealed),
        });
        self.post_json("rpc/remove_wiki_member", body, "return=minimal").map(|_| ())
    }

    pub fn revoke_device(&self, device_id: Uuid) -> Result<(), SyncError> {
        self.post_json("rpc/revoke_device", json!({ "p_device_id": device_id }), "return=minimal").map(|_| ())
    }

    /// Wikis the signed-in user is a member of.
    pub fn fetch_my_wiki_ids(&self) -> Result<Vec<Uuid>, SyncError> {
        #[derive(Deserialize)]
        struct Row {
            wiki_id: Uuid,
        }
        let path = format!("wiki_members?select=wiki_id&user_id=eq.{}&order=created_at", self.user_id()?);
        Ok(self.get_rows::<Row>(&path)?.into_iter().map(|r| r.wiki_id).collect())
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

    /// Members of a wiki as members see each other.
    pub fn fetch_member_directory(&self, wiki_id: Uuid) -> Result<Vec<Member>, SyncError> {
        let body = self.post_json("rpc/wiki_member_directory", json!({ "p_wiki_id": wiki_id }), "return=representation")?;
        serde_json::from_str(&body).map_err(|e| SyncError::Network(format!("bad member directory: {e}")))
    }

    /// Open invites of a wiki the signed-in user owns.
    pub fn fetch_wiki_invites(&self, wiki_id: Uuid) -> Result<Vec<WikiInvite>, SyncError> {
        #[derive(Deserialize)]
        struct Row {
            id: Uuid,
            email: String,
            role: String,
            accepted_by: Option<Uuid>,
        }
        let path = format!("wiki_invites?select=id,email,role,accepted_by&wiki_id=eq.{wiki_id}&order=created_at");
        Ok(self
            .get_rows::<Row>(&path)?
            .into_iter()
            .map(|r| WikiInvite { id: r.id, email: r.email, role: r.role, accepted: r.accepted_by.is_some() })
            .collect())
    }

    /// Invites addressed to the signed-in user's confirmed email.
    pub fn fetch_my_invites(&self) -> Result<Vec<MyInvite>, SyncError> {
        let body = self.post_json("rpc/my_wiki_invites", json!({}), "return=representation")?;
        serde_json::from_str(&body).map_err(|e| SyncError::Network(format!("bad invites: {e}")))
    }

    /// The owner cancels an invite, or the invitee declines it.
    pub fn cancel_invite(&self, invite_id: Uuid) -> Result<(), SyncError> {
        self.post_json("rpc/cancel_wiki_invite", json!({ "p_invite_id": invite_id }), "return=minimal").map(|_| ())
    }

    /// Accepted invites of a wiki the signed-in user owns: (invitee, role).
    pub fn fetch_accepted_invites(&self, wiki_id: Uuid) -> Result<Vec<(Uuid, String)>, SyncError> {
        #[derive(Deserialize)]
        struct Row {
            accepted_by: Uuid,
            role: String,
        }
        let path = format!("wiki_invites?select=accepted_by,role&wiki_id=eq.{wiki_id}&accepted_by=not.is.null");
        Ok(self.get_rows::<Row>(&path)?.into_iter().map(|r| (r.accepted_by, r.role)).collect())
    }

    /// Adds a member who accepted an invite, with the wiki key of
    /// `key_version` wrapped to each of their live devices.
    pub fn add_member(
        &self,
        wiki_id: Uuid,
        user_id: Uuid,
        role: &str,
        key_version: i32,
        device_ids: &[Uuid],
        wrapped_keys: &[Vec<u8>],
    ) -> Result<(), SyncError> {
        let wraps: Vec<String> = wrapped_keys.iter().map(|k| bytea(k)).collect();
        let body = json!({
            "p_wiki_id": wiki_id,
            "p_user_id": user_id,
            "p_role": role,
            "p_key_version": key_version,
            "p_device_ids": device_ids,
            "p_wrapped_keys": wraps,
        });
        self.post_json("rpc/add_wiki_member", body, "return=minimal").map(|_| ())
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
/// A member of a shared wiki, as `wiki_member_directory` returns it.
#[derive(Clone, Debug, Deserialize, serde::Serialize)]
#[serde(rename_all(serialize = "camelCase"))]
pub struct Member {
    pub user_id: Uuid,
    pub role: String,
    pub display_name: String,
    pub email: String,
    pub is_me: bool,
}

/// An open invite to a wiki the signed-in user owns.
#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WikiInvite {
    pub id: Uuid,
    pub email: String,
    pub role: String,
    pub accepted: bool,
}

/// An invite addressed to the signed-in user (`my_wiki_invites`).
#[derive(Clone, Debug, Deserialize, serde::Serialize)]
#[serde(rename_all(serialize = "camelCase"))]
pub struct MyInvite {
    pub id: Uuid,
    pub wiki_id: Uuid,
    pub role: String,
    pub invited_by_email: String,
    pub accepted: bool,
}

/// A fixed-length bytea column.
fn fixed<const N: usize>(text: &str) -> Result<[u8; N], SyncError> {
    from_bytea(text)
        .map_err(SyncError::Corrupt)?
        .try_into()
        .map_err(|_| SyncError::Corrupt(format!("expected {N} bytes")))
}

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
