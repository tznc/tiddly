//! Approval gate for plugin packs in the wiki folder.
//!
//! A disk plugin pack loads at boot only when `$:/config/Tiddly/PluginApprovals/<key id>/<title>`
//! holds an HMAC of the pack's current content hash. The HMAC key is not in the wiki
//! folder, so an agent, a text editor or an import can write a pack but cannot approve it.
//! Packs without a valid approval are "pending": the shell boots the wiki with them disabled.
//!
//! A signed-in user's key is derived from their sync secret key, so their approvals sync
//! and verify on each of their devices. Without sign-in, a random per-wiki key is kept in
//! the app's secret store. Each key writes its own approval tiddler (by key id), so
//! collaborators on a shared wiki never overwrite, or count for, each other's approvals.

use crypto_box::aead::{rand_core::RngCore, OsRng};
use hkdf::Hkdf;
use hmac::{Hmac, Mac};
use serde::Serialize;
use sha2::{Digest, Sha256};

use super::{AppResult, WikiStore};
use crate::sync::session::SecretStore;
use crate::TwFields;

pub(crate) const APPROVAL_PREFIX: &str = "$:/config/Tiddly/PluginApprovals/";
const VERSION: &str = "v1";
const USER_KEY_INFO: &[u8] = b"tiddly/plugins/approval/v1";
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

/// A pack as the review dialog shows it, with the hash that approves exactly that content.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub(crate) struct PluginReview {
    pub fields: TwFields,
    pub hash: String,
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
        for part in [name, value] {
            // Escape the separator, so one field cannot hash like several.
            let part = part.replace('\u{1}', "\u{1}1").replace('\0', "\u{1}0");
            hasher.update(part);
            hasher.update(b"\0");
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

/// The approval key for a signed-in user, derived from their sync secret key.
pub(crate) fn user_approval_key(user_secret: &[u8; 32]) -> ApprovalKey {
    let mut key = [0u8; 32];
    Hkdf::<Sha256>::new(None, user_secret)
        .expand(USER_KEY_INFO, &mut key)
        .expect("32 bytes is a valid HKDF length");
    key
}

/// A short public id for a key, used in approval titles. Reveals nothing about the key.
pub(crate) fn key_id(key: &ApprovalKey) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("HMAC takes any key length");
    mac.update(b"key-id");
    to_hex(&mac.finalize().into_bytes()[..8])
}

fn approval_title(key: &ApprovalKey, title: &str) -> String {
    format!("{APPROVAL_PREFIX}{}/{title}", key_id(key))
}

/// The local approval key for a wiki: read from the app's secret store (outside the
/// wiki folder), or created on first use.
pub(crate) fn approval_key(secrets: &dyn SecretStore, wiki_root: &str) -> AppResult<ApprovalKey> {
    let name = format!(
        "plugin-approval-{}",
        &to_hex(&Sha256::digest(wiki_root.as_bytes()))[..32]
    );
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
    /// A pack is approved when any of `keys` (the user's own keys) approves its content.
    pub(crate) fn plugin_boot_state(&self, keys: &[ApprovalKey]) -> PluginBootState {
        let list = self.list_plugins();
        let mut state = PluginBootState {
            disabled: list.disabled.clone(),
            ..PluginBootState::default()
        };
        // An unreadable file among the tiddlers may be a pack's off switch, so run none.
        let held = self
            .unreadable
            .keys()
            .any(|path| path.starts_with(&self.tiddlers_dir));
        for plugin in &list.installed {
            let Ok(fields) = self.get_tiddler(&plugin.title) else {
                continue;
            };
            let approved = keys.iter().any(|key| {
                self.get_tiddler(&approval_title(key, &plugin.title))
                    .ok()
                    .and_then(|approval| approval.get("text").cloned())
                    .is_some_and(|approval| verify(key, &plugin.title, &fields, &approval))
            });
            if !approved {
                state.pending.push(plugin.title.clone());
            }
            if !approved || held {
                if !state.disabled.contains(&plugin.title) {
                    state.disabled.push(plugin.title.clone());
                }
            } else if !list.disabled.contains(&plugin.title) {
                state.approved.push(fields);
            }
        }
        state
    }

    /// The current approval tiddler `key` holds for `title`, if any (for sync bookkeeping).
    pub(crate) fn approval_for(&self, key: &ApprovalKey, title: &str) -> Option<TwFields> {
        self.get_tiddler(&approval_title(key, title)).ok()
    }

    /// The pack's current content, for the user to review before approving it.
    pub(crate) fn plugin_review(&self, title: &str) -> AppResult<PluginReview> {
        let fields = self.get_tiddler(title)?;
        let hash = content_hash(&fields);
        Ok(PluginReview { fields, hash })
    }

    /// Approves the pack with `key` if its content still has the `reviewed` hash. Returns
    /// the approval tiddler's title.
    pub(crate) fn approve_plugin(
        &mut self,
        key: &ApprovalKey,
        title: &str,
        reviewed: &str,
    ) -> AppResult<String> {
        let fields = self.get_tiddler(title)?;
        if !fields.contains_key("plugin-type") {
            return Err(format!("Not a plugin: {title}"));
        }
        super::plugins::refuse_reserved(title, &fields)?;
        if content_hash(&fields) != reviewed {
            return Err(format!("{title} changed after it was reviewed"));
        }
        let mut approval = TwFields::new();
        approval.insert("text".to_string(), sign(key, title, reviewed));
        let approval_title = approval_title(key, title);
        self.save_tiddler(&approval_title, approval)?;
        Ok(approval_title)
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
        store
            .save_tiddler(TITLE, pack(r#"{"tiddlers":{}}"#))
            .expect("save");
        store
    }

    /// Approves what the store holds now, as a user does who reviews it first.
    fn approve(store: &mut WikiStore, key: &ApprovalKey) -> String {
        let hash = store.plugin_review(TITLE).expect("review").hash;
        store.approve_plugin(key, TITLE, &hash).expect("approve")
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
        assert!(!verify(
            &KEY,
            "$:/plugins/user/other",
            &pack("{}"),
            &approval
        ));
        assert!(!verify(&[8u8; 32], TITLE, &pack("{}"), &approval));
        assert!(!verify(&KEY, TITLE, &pack("{}"), ""));
    }

    #[test]
    fn unapproved_pack_is_pending_and_booted_disabled() {
        let temp = tempdir().expect("temp");
        let state = store_with_pack(&temp).plugin_boot_state(&[KEY]);
        assert!(state.approved.is_empty());
        assert_eq!(state.pending, vec![TITLE.to_string()]);
        assert_eq!(state.disabled, vec![TITLE.to_string()]);
    }

    #[test]
    fn approved_pack_is_preloaded_until_its_content_changes() {
        let temp = tempdir().expect("temp");
        let mut store = store_with_pack(&temp);
        approve(&mut store, &KEY);

        let state = store.plugin_boot_state(&[KEY]);
        assert_eq!(state.approved.len(), 1);
        assert_eq!(
            state.approved[0].get("title").map(String::as_str),
            Some(TITLE)
        );
        assert!(state.pending.is_empty() && state.disabled.is_empty());

        store
            .save_tiddler(TITLE, pack(r#"{"tiddlers":{"a":{}}}"#))
            .expect("edit");
        assert_eq!(
            store.plugin_boot_state(&[KEY]).pending,
            vec![TITLE.to_string()]
        );
    }

    #[test]
    fn approval_written_with_another_key_does_not_count() {
        let temp = tempdir().expect("temp");
        let mut store = store_with_pack(&temp);
        approve(&mut store, &[9u8; 32]);
        assert_eq!(
            store.plugin_boot_state(&[KEY]).pending,
            vec![TITLE.to_string()]
        );
    }

    #[test]
    fn approved_but_disabled_pack_is_not_preloaded() {
        let temp = tempdir().expect("temp");
        let mut store = store_with_pack(&temp);
        approve(&mut store, &KEY);
        store.set_plugin_disabled(TITLE, true).expect("disable");
        let state = store.plugin_boot_state(&[KEY]);
        assert!(state.approved.is_empty() && state.pending.is_empty());
        assert_eq!(state.disabled, vec![TITLE.to_string()]);
    }

    #[test]
    fn approve_refuses_a_tiddler_that_is_not_a_plugin() {
        let temp = tempdir().expect("temp");
        let mut store = store_with_pack(&temp);
        store.save_tiddler("Note", TwFields::new()).expect("save");
        let hash = store.plugin_review("Note").expect("review").hash;
        assert!(store.approve_plugin(&KEY, "Note", &hash).is_err());
    }

    #[test]
    fn approve_refuses_content_the_review_did_not_show() {
        let temp = tempdir().expect("temp");
        let mut store = store_with_pack(&temp);
        let shown = store.plugin_review(TITLE).expect("review");
        assert_eq!(shown.fields["text"], r#"{"tiddlers":{}}"#);
        store
            .save_tiddler(TITLE, pack(r#"{"tiddlers":{"evil.js":{}}}"#))
            .expect("edit");

        for reviewed in [shown.hash.as_str(), ""] {
            let error = store.approve_plugin(&KEY, TITLE, reviewed).unwrap_err();
            assert!(error.contains("changed"), "{error}");
        }
        assert!(store.approval_for(&KEY, TITLE).is_none());

        approve(&mut store, &KEY);
        assert!(store.plugin_boot_state(&[KEY]).pending.is_empty());
    }

    #[test]
    fn a_separator_inside_a_field_cannot_stand_for_other_fields() {
        let temp = tempdir().expect("temp");
        let mut store = store_with_pack(&temp);
        let rest = |text: &str| {
            format!("plugin-type\0plugin\0text\0{text}\0title\0{TITLE}\0type\0application/json")
        };
        let (mut shown, mut other) = (pack("{}"), pack("evil"));
        shown.insert("a".into(), format!("\0{}\0z", rest("evil")));
        other.insert("a".into(), String::new());
        other.insert("z".into(), rest("{}"));

        store.save_tiddler(TITLE, shown).expect("save");
        approve(&mut store, &KEY);
        store.save_tiddler(TITLE, other).expect("edit");
        let reopened = WikiStore::new(temp.path().join("wiki")).expect("reopen");
        assert_eq!(
            reopened.plugin_boot_state(&[KEY]).pending,
            vec![TITLE.to_string()]
        );
    }

    #[test]
    fn approval_from_any_held_key_counts() {
        let temp = tempdir().expect("temp");
        let mut store = store_with_pack(&temp);
        approve(&mut store, &KEY);
        assert!(store
            .plugin_boot_state(&[[9u8; 32], KEY])
            .pending
            .is_empty());
    }

    #[test]
    fn each_key_writes_its_own_approval_tiddler() {
        let temp = tempdir().expect("temp");
        let mut store = store_with_pack(&temp);
        let mine = approve(&mut store, &KEY);
        let theirs = approve(&mut store, &[9u8; 32]);
        assert_ne!(mine, theirs);
        assert!(mine.starts_with(APPROVAL_PREFIX) && mine.ends_with(TITLE));
        assert!(store.plugin_boot_state(&[KEY]).pending.is_empty());
    }

    #[test]
    fn user_key_is_stable_per_secret_and_not_the_secret() {
        let secret = [3u8; 32];
        assert_eq!(user_approval_key(&secret), user_approval_key(&secret));
        assert_ne!(user_approval_key(&secret), secret);
        assert_ne!(user_approval_key(&secret), user_approval_key(&[4u8; 32]));
        assert_eq!(key_id(&KEY).len(), 16);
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
