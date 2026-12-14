//! End-to-end encryption for sync.
//!
//! - Each wiki has one random 32-byte [`WikiKey`]. Two subkeys are derived
//!   from it with HKDF: one for XChaCha20-Poly1305, one for HMAC-SHA256.
//! - `tiddler_key = HMAC(mac_key, title)` identifies a tiddler on the server
//!   without revealing its title. The same title gives the same key on every
//!   device, so concurrent offline creates converge.
//! - Each change payload is `nonce || ciphertext`. The AAD binds it to its
//!   wiki id and tiddler key, so the server cannot move it elsewhere.
//! - The wiki key reaches members as an X25519 sealed box to their
//!   [`UserKeypair`] public key.
//! - A user's secret key is backed up under an Argon2id passphrase key, so a
//!   new device can recover it.

use argon2::{Algorithm, Argon2, Params, Version};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use chacha20poly1305::{
    aead::{Aead, KeyInit, Payload},
    XChaCha20Poly1305, XNonce,
};
use crypto_box::aead::{rand_core::RngCore, OsRng};
use crypto_box::{PublicKey, SecretKey};
use hkdf::Hkdf;
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::Sha256;

pub type CryptoResult<T> = Result<T, String>;

pub const KEY_LEN: usize = 32;
pub const NONCE_LEN: usize = 24;

const ENC_INFO: &[u8] = b"tiddly/sync/enc/v1";
const MAC_INFO: &[u8] = b"tiddly/sync/tiddler-key/v1";
const BACKUP_AAD: &[u8] = b"tiddly/sync/key-backup/v1";

pub struct WikiKey {
    raw: [u8; KEY_LEN],
    enc: XChaCha20Poly1305,
    mac_key: [u8; KEY_LEN],
}

impl WikiKey {
    pub fn generate() -> Self {
        let mut raw = [0u8; KEY_LEN];
        OsRng.fill_bytes(&mut raw);
        Self::from_bytes(raw)
    }

    pub fn from_bytes(raw: [u8; KEY_LEN]) -> Self {
        let hk = Hkdf::<Sha256>::new(None, &raw);
        let mut enc_key = [0u8; KEY_LEN];
        let mut mac_key = [0u8; KEY_LEN];
        hk.expand(ENC_INFO, &mut enc_key)
            .expect("32 bytes is a valid HKDF length");
        hk.expand(MAC_INFO, &mut mac_key)
            .expect("32 bytes is a valid HKDF length");
        Self {
            raw,
            enc: XChaCha20Poly1305::new(&enc_key.into()),
            mac_key,
        }
    }

    pub fn tiddler_key(&self, title: &str) -> [u8; KEY_LEN] {
        let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(&self.mac_key)
            .expect("HMAC takes any key length");
        mac.update(title.as_bytes());
        mac.finalize().into_bytes().into()
    }

    pub fn seal(
        &self,
        wiki_id: &[u8; 16],
        tiddler_key: &[u8; KEY_LEN],
        plaintext: &[u8],
    ) -> Vec<u8> {
        let mut nonce = [0u8; NONCE_LEN];
        OsRng.fill_bytes(&mut nonce);
        let aad = payload_aad(wiki_id, tiddler_key);
        let ciphertext = self
            .enc
            .encrypt(
                XNonce::from_slice(&nonce),
                Payload {
                    msg: plaintext,
                    aad: &aad,
                },
            )
            .expect("XChaCha20-Poly1305 encryption does not fail for in-memory input");
        let mut out = Vec::with_capacity(NONCE_LEN + ciphertext.len());
        out.extend_from_slice(&nonce);
        out.extend_from_slice(&ciphertext);
        out
    }

    pub fn open(
        &self,
        wiki_id: &[u8; 16],
        tiddler_key: &[u8; KEY_LEN],
        payload: &[u8],
    ) -> CryptoResult<Vec<u8>> {
        if payload.len() < NONCE_LEN {
            return Err("sync payload is shorter than a nonce".into());
        }
        let (nonce, ciphertext) = payload.split_at(NONCE_LEN);
        let aad = payload_aad(wiki_id, tiddler_key);
        self.enc
            .decrypt(
                XNonce::from_slice(nonce),
                Payload {
                    msg: ciphertext,
                    aad: &aad,
                },
            )
            .map_err(|_| "sync payload failed authentication".to_string())
    }
}

fn payload_aad(wiki_id: &[u8; 16], tiddler_key: &[u8; KEY_LEN]) -> [u8; 16 + KEY_LEN] {
    let mut aad = [0u8; 16 + KEY_LEN];
    aad[..16].copy_from_slice(wiki_id);
    aad[16..].copy_from_slice(tiddler_key);
    aad
}

/// Seals a wiki key to a member's X25519 public key.
pub fn wrap_wiki_key(recipient: &[u8; KEY_LEN], key: &WikiKey) -> Vec<u8> {
    PublicKey::from(*recipient)
        .seal(&mut OsRng, &key.raw)
        .expect("sealed box encryption does not fail for in-memory input")
}

pub struct UserKeypair {
    secret: SecretKey,
}

impl UserKeypair {
    pub fn generate() -> Self {
        Self {
            secret: SecretKey::generate(&mut OsRng),
        }
    }

    pub fn public_key(&self) -> [u8; KEY_LEN] {
        *self.secret.public_key().as_bytes()
    }

    /// The raw X25519 secret key, for the device's secret store.
    pub fn secret_bytes(&self) -> [u8; KEY_LEN] {
        self.secret.to_bytes()
    }

    pub fn from_secret_bytes(secret: [u8; KEY_LEN]) -> Self {
        Self {
            secret: SecretKey::from(secret),
        }
    }

    pub fn unwrap_wiki_key(&self, wrapped: &[u8]) -> CryptoResult<WikiKey> {
        let raw = self
            .secret
            .unseal(wrapped)
            .map_err(|_| "wrapped wiki key failed authentication".to_string())?;
        let raw: [u8; KEY_LEN] = raw
            .try_into()
            .map_err(|_| "wrapped wiki key has the wrong length".to_string())?;
        Ok(WikiKey::from_bytes(raw))
    }

    pub fn backup(&self, passphrase: &str, kdf_params: KdfParams) -> CryptoResult<KeyBackup> {
        let cipher = XChaCha20Poly1305::new(&kdf_params.derive(passphrase)?.into());
        let mut nonce = [0u8; NONCE_LEN];
        OsRng.fill_bytes(&mut nonce);
        let secret = self.secret.to_bytes();
        let ciphertext = cipher
            .encrypt(
                XNonce::from_slice(&nonce),
                Payload {
                    msg: &secret,
                    aad: BACKUP_AAD,
                },
            )
            .map_err(|_| "key backup encryption failed".to_string())?;
        Ok(KeyBackup {
            ciphertext: [nonce.as_slice(), &ciphertext].concat(),
            kdf_params,
        })
    }

    pub fn restore(passphrase: &str, backup: &KeyBackup) -> CryptoResult<Self> {
        if backup.ciphertext.len() < NONCE_LEN {
            return Err("key backup is shorter than a nonce".into());
        }
        let cipher = XChaCha20Poly1305::new(&backup.kdf_params.derive(passphrase)?.into());
        let (nonce, ciphertext) = backup.ciphertext.split_at(NONCE_LEN);
        let secret = cipher
            .decrypt(
                XNonce::from_slice(nonce),
                Payload {
                    msg: ciphertext,
                    aad: BACKUP_AAD,
                },
            )
            .map_err(|_| "wrong recovery passphrase or corrupted key backup".to_string())?;
        let secret: [u8; KEY_LEN] = secret
            .try_into()
            .map_err(|_| "key backup has the wrong length".to_string())?;
        Ok(Self {
            secret: SecretKey::from(secret),
        })
    }
}

/// Stored next to the backup ciphertext (`user_key_backups.kdf_params`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct KdfParams {
    pub alg: String,
    pub m_kib: u32,
    pub t: u32,
    pub p: u32,
    pub salt: String,
}

impl KdfParams {
    /// Argon2id with 64 MiB, 3 passes, 1 lane, and a fresh 16-byte salt.
    pub fn new_default() -> Self {
        Self::with_cost(64 * 1024, 3, 1)
    }

    #[cfg(test)]
    pub fn for_tests() -> Self {
        Self::with_cost(8, 1, 1)
    }

    fn with_cost(m_kib: u32, t: u32, p: u32) -> Self {
        let mut salt = [0u8; 16];
        OsRng.fill_bytes(&mut salt);
        Self {
            alg: "argon2id".into(),
            m_kib,
            t,
            p,
            salt: B64.encode(salt),
        }
    }

    fn derive(&self, passphrase: &str) -> CryptoResult<[u8; KEY_LEN]> {
        if self.alg != "argon2id" {
            return Err(format!("unsupported key backup KDF: {}", self.alg));
        }
        let salt = B64
            .decode(&self.salt)
            .map_err(|e| format!("invalid key backup salt: {e}"))?;
        let params =
            Params::new(self.m_kib, self.t, self.p, Some(KEY_LEN)).map_err(|e| e.to_string())?;
        let mut out = [0u8; KEY_LEN];
        Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
            .hash_password_into(passphrase.as_bytes(), &salt, &mut out)
            .map_err(|e| e.to_string())?;
        Ok(out)
    }
}

pub struct KeyBackup {
    pub ciphertext: Vec<u8>,
    pub kdf_params: KdfParams,
}
