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
//!   [`UserKeypair`] public key, bound to the wiki and key version
//!   ([`wrap_wiki_key_for`]), so the server cannot pass off an older key as
//!   the current one. Only the owner's first copy, made before the wiki has
//!   an id, is unbound, and it is accepted only as version 1.
//! - Removing a member rotates the wiki key. The previous key is sealed
//!   under a subkey of the new one ([`WikiKey::seal_previous`]), so a member
//!   holding the newest key can walk back to every older one.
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
const ASSET_AAD: &[u8] = b"tiddly/sync/asset/v1";
const ASSET_NAME_INFO: &[u8] = b"tiddly/sync/asset-name/v1";
const HISTORY_INFO: &[u8] = b"tiddly/sync/key-history/v1";

#[derive(Clone)]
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
        self.seal_with_aad(&payload_aad(wiki_id, tiddler_key), plaintext)
    }

    pub fn open(
        &self,
        wiki_id: &[u8; 16],
        tiddler_key: &[u8; KEY_LEN],
        payload: &[u8],
    ) -> CryptoResult<Vec<u8>> {
        self.open_with_aad(&payload_aad(wiki_id, tiddler_key), payload)
            .map_err(|_| "sync payload failed authentication".to_string())
    }

    /// Storage object name (64 hex) for the asset of one change. Keyed, so
    /// the server cannot link it to a title; the same change always gets the
    /// same name, so a retried upload does not leave a second object.
    pub fn asset_name(&self, title: &str, stamp: &str) -> String {
        let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(&self.mac_key)
            .expect("HMAC takes any key length");
        mac.update(ASSET_NAME_INFO);
        mac.update(&[0]);
        mac.update(title.as_bytes());
        mac.update(&[0]);
        mac.update(stamp.as_bytes());
        mac.finalize()
            .into_bytes()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect()
    }

    /// Encrypts an asset body. The AAD binds it to its wiki and object, so
    /// the server cannot serve one asset in place of another.
    pub fn seal_asset(&self, wiki_id: &[u8; 16], object: &str, plaintext: &[u8]) -> Vec<u8> {
        self.seal_with_aad(&asset_aad(wiki_id, object), plaintext)
    }

    pub fn open_asset(
        &self,
        wiki_id: &[u8; 16],
        object: &str,
        payload: &[u8],
    ) -> CryptoResult<Vec<u8>> {
        self.open_with_aad(&asset_aad(wiki_id, object), payload)
            .map_err(|_| "asset failed authentication".to_string())
    }

    /// Seals `previous` (the key of version `version - 1`) under this key,
    /// which is version `version` and took over after sync id `rotated_at`.
    /// Uses its own subkey and binds the wiki, version and rotation point, so
    /// the result cannot pass as a change or another rotation, and the server
    /// cannot move the point at which the previous key stops being valid.
    pub fn seal_previous(
        &self,
        wiki_id: &[u8; 16],
        version: i32,
        rotated_at: i64,
        previous: &WikiKey,
    ) -> Vec<u8> {
        let mut nonce = [0u8; NONCE_LEN];
        OsRng.fill_bytes(&mut nonce);
        let ciphertext = self
            .history_cipher()
            .encrypt(
                XNonce::from_slice(&nonce),
                Payload {
                    msg: &previous.raw,
                    aad: &history_aad(wiki_id, version, rotated_at),
                },
            )
            .expect("XChaCha20-Poly1305 encryption does not fail for in-memory input");
        [nonce.as_slice(), &ciphertext].concat()
    }

    pub fn open_previous(
        &self,
        wiki_id: &[u8; 16],
        version: i32,
        rotated_at: i64,
        sealed: &[u8],
    ) -> CryptoResult<WikiKey> {
        if sealed.len() < NONCE_LEN {
            return Err("sealed key is shorter than a nonce".into());
        }
        let (nonce, ciphertext) = sealed.split_at(NONCE_LEN);
        let raw = self
            .history_cipher()
            .decrypt(
                XNonce::from_slice(nonce),
                Payload {
                    msg: ciphertext,
                    aad: &history_aad(wiki_id, version, rotated_at),
                },
            )
            .map_err(|_| format!("previous key of version {version} failed authentication"))?;
        let raw: [u8; KEY_LEN] = raw
            .try_into()
            .map_err(|_| "previous key has the wrong length".to_string())?;
        Ok(WikiKey::from_bytes(raw))
    }

    fn history_cipher(&self) -> XChaCha20Poly1305 {
        let mut key = [0u8; KEY_LEN];
        Hkdf::<Sha256>::new(None, &self.raw)
            .expand(HISTORY_INFO, &mut key)
            .expect("32 bytes is a valid HKDF length");
        XChaCha20Poly1305::new(&key.into())
    }

    fn seal_with_aad(&self, aad: &[u8], plaintext: &[u8]) -> Vec<u8> {
        let mut nonce = [0u8; NONCE_LEN];
        OsRng.fill_bytes(&mut nonce);
        let ciphertext = self
            .enc
            .encrypt(
                XNonce::from_slice(&nonce),
                Payload {
                    msg: plaintext,
                    aad,
                },
            )
            .expect("XChaCha20-Poly1305 encryption does not fail for in-memory input");
        let mut out = Vec::with_capacity(NONCE_LEN + ciphertext.len());
        out.extend_from_slice(&nonce);
        out.extend_from_slice(&ciphertext);
        out
    }

    fn open_with_aad(&self, aad: &[u8], payload: &[u8]) -> CryptoResult<Vec<u8>> {
        if payload.len() < NONCE_LEN {
            return Err("payload is shorter than a nonce".into());
        }
        let (nonce, ciphertext) = payload.split_at(NONCE_LEN);
        self.enc
            .decrypt(
                XNonce::from_slice(nonce),
                Payload {
                    msg: ciphertext,
                    aad,
                },
            )
            .map_err(|_| "payload failed authentication".to_string())
    }
}

fn history_aad(wiki_id: &[u8; 16], version: i32, rotated_at: i64) -> Vec<u8> {
    [
        HISTORY_INFO,
        wiki_id.as_slice(),
        &version.to_be_bytes(),
        &rotated_at.to_be_bytes(),
    ]
    .concat()
}

fn asset_aad(wiki_id: &[u8; 16], object: &str) -> Vec<u8> {
    [ASSET_AAD, wiki_id.as_slice(), object.as_bytes()].concat()
}

fn payload_aad(wiki_id: &[u8; 16], tiddler_key: &[u8; KEY_LEN]) -> [u8; 16 + KEY_LEN] {
    let mut aad = [0u8; 16 + KEY_LEN];
    aad[..16].copy_from_slice(wiki_id);
    aad[16..].copy_from_slice(tiddler_key);
    aad
}

const WRAP_MAGIC: &[u8; 4] = b"TWK2";
const BOUND_WRAP_LEN: usize = 4 + 16 + 4 + KEY_LEN;

/// Seals a wiki key to a member's X25519 public key, bound to its wiki and
/// key version.
pub fn wrap_wiki_key_for(
    recipient: &[u8; KEY_LEN],
    wiki_id: &[u8; 16],
    version: i32,
    key: &WikiKey,
) -> Vec<u8> {
    let plaintext = [WRAP_MAGIC.as_slice(), wiki_id, &version.to_be_bytes(), &key.raw].concat();
    PublicKey::from(*recipient)
        .seal(&mut OsRng, &plaintext)
        .expect("sealed box encryption does not fail for in-memory input")
}

/// Seals a wiki key to a member's X25519 public key, unbound. Only for the
/// owner's copy at wiki creation, before the wiki has an id.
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

    /// Unwraps the key of `version` of the wiki. A bound key must name that
    /// wiki and version; an unbound one passes only as version 1.
    pub fn unwrap_wiki_key_for(
        &self,
        wrapped: &[u8],
        wiki_id: &[u8; 16],
        version: i32,
    ) -> CryptoResult<WikiKey> {
        let plain = self
            .secret
            .unseal(wrapped)
            .map_err(|_| "wrapped wiki key failed authentication".to_string())?;
        let raw = match plain.len() {
            KEY_LEN if version == 1 => &plain[..],
            BOUND_WRAP_LEN
                if &plain[..4] == WRAP_MAGIC
                    && &plain[4..20] == wiki_id
                    && plain[20..24] == version.to_be_bytes() =>
            {
                &plain[24..]
            }
            _ => return Err(format!("wrapped wiki key is not for version {version} of this wiki")),
        };
        let raw: [u8; KEY_LEN] = raw.try_into().expect("checked length");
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
