//! Bring-your-own-key provider credentials. Keys live in the OS keychain
//! (macOS/iOS Keychain, Windows Credential Manager, Secret Service on Linux)
//! and are only ever sent to the provider itself, never to Tiddly's backend.
//! Commands report whether a key is set but never return it.

use std::collections::HashMap;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::app_core::AppResult;

const SERVICE: &str = "com.tiddly.app.ai";

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum ByokProvider {
    Anthropic,
    Openai,
    Openrouter,
    /// Any OpenAI-compatible server (Ollama, LM Studio, …) at a user-set base URL.
    Custom,
}

impl ByokProvider {
    pub const ALL: [ByokProvider; 4] = [
        Self::Anthropic,
        Self::Openai,
        Self::Openrouter,
        Self::Custom,
    ];

    fn account(self) -> &'static str {
        match self {
            Self::Anthropic => "anthropic",
            Self::Openai => "openai",
            Self::Openrouter => "openrouter",
            Self::Custom => "custom",
        }
    }
}

const CUSTOM_BASE_URL: &str = "custom-base-url";

/// Keychain access, behind a trait so tests can use memory.
pub trait SecretStore: Send + Sync {
    fn get(&self, account: &str) -> AppResult<Option<String>>;
    fn set(&self, account: &str, value: &str) -> AppResult<()>;
    fn delete(&self, account: &str) -> AppResult<()>;
}

pub struct Keychain;

impl SecretStore for Keychain {
    fn get(&self, account: &str) -> AppResult<Option<String>> {
        match keyring::Entry::new(SERVICE, account).and_then(|entry| entry.get_password()) {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(format!("Keychain read failed: {error}")),
        }
    }

    fn set(&self, account: &str, value: &str) -> AppResult<()> {
        keyring::Entry::new(SERVICE, account)
            .and_then(|entry| entry.set_password(value))
            .map_err(|error| format!("Keychain write failed: {error}"))
    }

    fn delete(&self, account: &str) -> AppResult<()> {
        match keyring::Entry::new(SERVICE, account).and_then(|entry| entry.delete_credential()) {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(format!("Keychain delete failed: {error}")),
        }
    }
}

#[derive(Default)]
pub struct MemoryStore(Mutex<HashMap<String, String>>);

impl SecretStore for MemoryStore {
    fn get(&self, account: &str) -> AppResult<Option<String>> {
        Ok(self
            .0
            .lock()
            .map_err(|e| e.to_string())?
            .get(account)
            .cloned())
    }
    fn set(&self, account: &str, value: &str) -> AppResult<()> {
        self.0
            .lock()
            .map_err(|e| e.to_string())?
            .insert(account.into(), value.into());
        Ok(())
    }
    fn delete(&self, account: &str) -> AppResult<()> {
        self.0.lock().map_err(|e| e.to_string())?.remove(account);
        Ok(())
    }
}

/// What a provider needs to make a call: its key (empty for keyless local
/// servers) and, for `Custom`, the base URL.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProviderCredentials {
    pub key: String,
    pub base_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiKeyStatus {
    pub provider: ByokProvider,
    pub configured: bool,
    pub base_url: Option<String>,
}

fn valid_base_url(url: &str) -> bool {
    (url.starts_with("https://") || url.starts_with("http://")) && url.len() > "http://".len()
}

pub fn save_key(
    store: &dyn SecretStore,
    provider: ByokProvider,
    key: &str,
    base_url: Option<&str>,
) -> AppResult<()> {
    let key = key.trim();
    if provider == ByokProvider::Custom {
        let url = base_url
            .map(str::trim)
            .unwrap_or_default()
            .trim_end_matches('/');
        if !valid_base_url(url) {
            return Err(
                "A custom provider needs an http(s) base URL, e.g. http://localhost:11434/v1"
                    .into(),
            );
        }
        store.set(CUSTOM_BASE_URL, url)?;
    } else if key.is_empty() {
        return Err("Enter an API key.".into());
    }
    store.set(provider.account(), key)
}

pub fn clear_key(store: &dyn SecretStore, provider: ByokProvider) -> AppResult<()> {
    if provider == ByokProvider::Custom {
        store.delete(CUSTOM_BASE_URL)?;
    }
    store.delete(provider.account())
}

pub fn credentials(
    store: &dyn SecretStore,
    provider: ByokProvider,
) -> AppResult<Option<ProviderCredentials>> {
    let Some(key) = store.get(provider.account())? else {
        return Ok(None);
    };
    let base_url = match provider {
        ByokProvider::Custom => match store.get(CUSTOM_BASE_URL)? {
            Some(url) => Some(url),
            None => return Ok(None),
        },
        _ => None,
    };
    Ok(Some(ProviderCredentials { key, base_url }))
}

pub fn key_status(store: &dyn SecretStore) -> AppResult<Vec<AiKeyStatus>> {
    ByokProvider::ALL
        .iter()
        .map(|&provider| {
            let creds = credentials(store, provider)?;
            Ok(AiKeyStatus {
                provider,
                configured: creds.is_some(),
                base_url: creds.and_then(|c| c.base_url),
            })
        })
        .collect()
}

#[tauri::command]
pub fn ai_set_key(provider: ByokProvider, key: String, base_url: Option<String>) -> AppResult<()> {
    save_key(&Keychain, provider, &key, base_url.as_deref())
}

#[tauri::command]
pub fn ai_clear_key(provider: ByokProvider) -> AppResult<()> {
    clear_key(&Keychain, provider)
}

#[tauri::command]
pub fn ai_key_status() -> AppResult<Vec<AiKeyStatus>> {
    key_status(&Keychain)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_and_reads_back_a_key_without_exposing_it_in_status() {
        let store = MemoryStore::default();
        save_key(&store, ByokProvider::Anthropic, "  sk-ant-1  ", None).unwrap();
        assert_eq!(
            credentials(&store, ByokProvider::Anthropic).unwrap(),
            Some(ProviderCredentials {
                key: "sk-ant-1".into(),
                base_url: None
            })
        );
        let status = key_status(&store).unwrap();
        assert_eq!(
            status[0],
            AiKeyStatus {
                provider: ByokProvider::Anthropic,
                configured: true,
                base_url: None
            }
        );
        assert!(!status[1].configured);
        assert!(!serde_json::to_string(&status).unwrap().contains("sk-ant-1"));
    }

    #[test]
    fn hosted_providers_need_a_key() {
        let store = MemoryStore::default();
        assert!(save_key(&store, ByokProvider::Openai, "  ", None).is_err());
        assert_eq!(credentials(&store, ByokProvider::Openai).unwrap(), None);
    }

    #[test]
    fn custom_needs_a_base_url_but_the_key_may_be_empty() {
        let store = MemoryStore::default();
        assert!(save_key(&store, ByokProvider::Custom, "", None).is_err());
        assert!(save_key(&store, ByokProvider::Custom, "", Some("localhost:11434")).is_err());
        save_key(
            &store,
            ByokProvider::Custom,
            "",
            Some("http://localhost:11434/v1/"),
        )
        .unwrap();
        assert_eq!(
            credentials(&store, ByokProvider::Custom).unwrap(),
            Some(ProviderCredentials {
                key: "".into(),
                base_url: Some("http://localhost:11434/v1".into())
            })
        );
    }

    #[test]
    fn clear_removes_key_and_base_url() {
        let store = MemoryStore::default();
        save_key(
            &store,
            ByokProvider::Custom,
            "k",
            Some("https://llm.local/v1"),
        )
        .unwrap();
        clear_key(&store, ByokProvider::Custom).unwrap();
        assert_eq!(credentials(&store, ByokProvider::Custom).unwrap(), None);
        clear_key(&store, ByokProvider::Openrouter).unwrap();
    }

    #[test]
    fn provider_ids_serialize_lowercase() {
        assert_eq!(
            serde_json::to_string(&ByokProvider::Openrouter).unwrap(),
            "\"openrouter\""
        );
    }
}
