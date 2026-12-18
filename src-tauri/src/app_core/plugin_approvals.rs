//! Approval gate for plugin packs in the wiki folder.
//!
//! A disk plugin pack loads at boot only when `$:/config/Tiddly/PluginApprovals/<title>`
//! holds an HMAC of the pack's current content hash. The HMAC key is not in the wiki
//! folder, so an agent, a text editor or an import can write a pack but cannot approve it.
//! Packs without a valid approval are "pending": the shell boots the wiki with them disabled.

use hmac::{Hmac, Mac};
use crypto_box::aead::{rand_core::RngCore, OsRng};
use serde::Serialize;
use sha2::{Digest, Sha256};

use super::{AppResult, WikiStore};
use crate::sync::session::SecretStore;
use crate::TwFields;

pub(crate) const APPROVAL_PREFIX: &str = "$:/config/Tiddly/PluginApprovals/";
const VERSION: &str = "v1";
/// Fields that change on every save without changing what the plugin does.
const VOLATILE_FIELDS: [&str; 4] = ["bag", "created", "modified", "revision"];

pub(crate) type ApprovalKey = [u8; 32];

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PluginBootState {
    /// Approved, enabled packs, preloaded into the wiki before boot.
    pub approved: Vec<TwFields>,
    /// Packs with no valid approval for their current content.
    pub pending: Vec<String>,
    /// Titles the wiki must boot disabled: the user's disabled list plus every pending pack.
    pub disabled: Vec<String>,
}

fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// SHA-256 over the pack's fields, sorted, without volatile fields.
pub(crate) fn content_hash(fields: &TwFields) -> String {
    let mut hasher = Sha256::new();
    for (name, value) in fields {
        if VOLATILE_FIELDS.contains(&name.as_str()) {
            continue;
        }
        for part in [name.as_bytes(), b"\0", value.as_bytes(), b"\0"] {
            hasher.update(part);
        }
    }
    to_hex(&hasher.finalize())
}

fn mac(key: &ApprovalKey, title: &str, hash: &str) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("HMAC takes any key length");
    mac.update(format!("{VERSION}\0{title}\0{hash}").as_bytes());
    to_hex(&mac.finalize().into_bytes())
}

/// The approval text for `title` at `hash`: `v1:<hash>:<hmac>`.
pub(crate) fn sign(key: &ApprovalKey, title: &str, hash: &str) -> String {
    format!("{VERSION}:{hash}:{}", mac(key, title, hash))
}

/// True when `approval` approves exactly this content of `title`.
pub(crate) fn verify(key: &ApprovalKey, title: &str, fields: &TwFields, approval: &str) -> bool {
    let hash = content_hash(fields);
    let expected = sign(key, title, &hash);
    // Both sides are fixed-length hex built by `sign`, so compare in constant time.
    let (a, b) = (expected.as_bytes(), approval.trim().as_bytes());
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// The approval key for a wiki: read from the app's secret store (outside the wiki
/// folder), or created on first use.
pub(crate) fn approval_key(secrets: &dyn SecretStore, wiki_root: &str) -> AppResult<ApprovalKey> {
    let name = format!("plugin-approval-{}", &to_hex(&Sha256::digest(wiki_root.as_bytes()))[..32]);
    if let Some(stored) = secrets.get(&name)? {
        return stored
            .try_into()
            .map_err(|_| "Stored plugin approval key has the wrong length".to_string());
    }
    let mut key = [0u8; 32];
    OsRng.fill_bytes(&mut key);
    secrets.set(&name, &key)?;
    Ok(key)
}

impl WikiStore {
    pub(crate) fn plugin_boot_state(&self, key: &ApprovalKey) -> PluginBootState {
        let list = self.list_plugins();
        let mut state = PluginBootState {
            disabled: list.disabled.clone(),
            ..PluginBootState::default()
        };
        for plugin in &list.installed {
            let Ok(fields) = self.get_tiddler(&plugin.title) else {
                continue;
            };
            let approval = self
                .get_tiddler(&format!("{APPROVAL_PREFIX}{}", plugin.title))
                .ok()
                .and_then(|approval| approval.get("text").cloned())
                .unwrap_or_default();
            if !verify(key, &plugin.title, &fields, &approval) {
                state.pending.push(plugin.title.clone());
                if !state.disabled.contains(&plugin.title) {
                    state.disabled.push(plugin.title.clone());
                }
            } else if !list.disabled.contains(&plugin.title) {
                state.approved.push(fields);
            }
        }
        state
    }

    /// Approves the pack's current content.
    pub(crate) fn approve_plugin(&mut self, key: &ApprovalKey, title: &str) -> AppResult<()> {
        let fields = self.get_tiddler(title)?;
        if !fields.contains_key("plugin-type") {
            return Err(format!("Not a plugin: {title}"));
        }
        let mut approval = TwFields::new();
        approval.insert("text".to_string(), sign(key, title, &content_hash(&fields)));
        self.save_tiddler(&format!("{APPROVAL_PREFIX}{title}"), approval)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::session::FileSecretStore;
    use tempfile::tempdir;

    const KEY: ApprovalKey = [7u8; 32];
    const TITLE: &str = "$:/plugins/user/habits";

    fn pack(text: &str) -> TwFields {
        let mut fields = TwFields::new();
        fields.insert("type".into(), "application/json".into());
        fields.insert("plugin-type".into(), "plugin".into());
        fields.insert("text".into(), text.into());
        fields
    }

    fn store_with_pack(temp: &tempfile::TempDir) -> WikiStore {
        let mut store = WikiStore::new(temp.path().join("wiki")).expect("store");
        store.save_tiddler(TITLE, pack(r#"{"tiddlers":{}}"#)).expect("save");
        store
    }

    #[test]
    fn hash_ignores_volatile_fields() {
        let mut saved = pack("{}");
        saved.insert("modified".into(), "20261218000000000".into());
        saved.insert("revision".into(), "4".into());
        assert_eq!(content_hash(&saved), content_hash(&pack("{}")));
        assert_ne!(content_hash(&pack("{}")), content_hash(&pack("{ }")));
    }

    #[test]
    fn verify_rejects_other_content_title_or_key() {
        let approval = sign(&KEY, TITLE, &content_hash(&pack("{}")));
        assert!(verify(&KEY, TITLE, &pack("{}"), &approval));
        assert!(!verify(&KEY, TITLE, &pack(r#"{"x":1}"#), &approval));
        assert!(!verify(&KEY, "$:/plugins/user/other", &pack("{}"), &approval));
        assert!(!verify(&[8u8; 32], TITLE, &pack("{}"), &approval));
        assert!(!verify(&KEY, TITLE, &pack("{}"), ""));
    }

    #[test]
    fn unapproved_pack_is_pending_and_booted_disabled() {
        let temp = tempdir().expect("temp");
        let state = store_with_pack(&temp).plugin_boot_state(&KEY);
        assert!(state.approved.is_empty());
        assert_eq!(state.pending, vec![TITLE.to_string()]);
        assert_eq!(state.disabled, vec![TITLE.to_string()]);
    }

    #[test]
    fn approved_pack_is_preloaded_until_its_content_changes() {
        let temp = tempdir().expect("temp");
        let mut store = store_with_pack(&temp);
        store.approve_plugin(&KEY, TITLE).expect("approve");

        let state = store.plugin_boot_state(&KEY);
        assert_eq!(state.approved.len(), 1);
        assert_eq!(state.approved[0].get("title").map(String::as_str), Some(TITLE));
        assert!(state.pending.is_empty() && state.disabled.is_empty());

        store.save_tiddler(TITLE, pack(r#"{"tiddlers":{"a":{}}}"#)).expect("edit");
        assert_eq!(store.plugin_boot_state(&KEY).pending, vec![TITLE.to_string()]);
    }

    #[test]
    fn approval_written_with_another_key_does_not_count() {
        let temp = tempdir().expect("temp");
        let mut store = store_with_pack(&temp);
        store.approve_plugin(&[9u8; 32], TITLE).expect("approve");
        assert_eq!(store.plugin_boot_state(&KEY).pending, vec![TITLE.to_string()]);
    }

    #[test]
    fn approved_but_disabled_pack_is_not_preloaded() {
        let temp = tempdir().expect("temp");
        let mut store = store_with_pack(&temp);
        store.approve_plugin(&KEY, TITLE).expect("approve");
        store.set_plugin_disabled(TITLE, true).expect("disable");
        let state = store.plugin_boot_state(&KEY);
        assert!(state.approved.is_empty() && state.pending.is_empty());
        assert_eq!(state.disabled, vec![TITLE.to_string()]);
    }

    #[test]
    fn approve_refuses_a_tiddler_that_is_not_a_plugin() {
        let temp = tempdir().expect("temp");
        let mut store = store_with_pack(&temp);
        store.save_tiddler("Note", TwFields::new()).expect("save");
        assert!(store.approve_plugin(&KEY, "Note").is_err());
    }

    #[test]
    fn approval_key_is_created_once_and_reused() {
        let temp = tempdir().expect("temp");
        let secrets = FileSecretStore::new(temp.path().join("secrets"));
        let first = approval_key(&secrets, "/wiki").expect("key");
        assert_eq!(approval_key(&secrets, "/wiki").expect("key"), first);
        assert_ne!(approval_key(&secrets, "/other").expect("key"), first);
    }
}
