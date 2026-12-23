//! End-to-end encryption for sync.
//!
//! - Each wiki has one random 32-byte [`WikiKey`]. Two subkeys are derived
//!   from it with HKDF: one for XChaCha20-Poly1305, one for HMAC-SHA256.
//! - `tiddler_key = HMAC(mac_key, title)` identifies a tiddler on the server
//!   without revealing its title. The same title gives the same key on every
//!   device, so concurrent offline creates converge.
//! - Each change payload is `nonce || ciphertext`. The AAD binds it to its
//!   wiki id and tiddler key, so the server cannot move it elsewhere.
//! - The wiki key reaches each device through a hybrid wrap (see
//!   [`super::identity`]).
//! - Change and asset plaintexts are padded (Padmé, minimum 256 bytes)
//!   before sealing, so the server learns only a rough size.
//! - The identity key and recovery device are backed up under a generated
//!   128-bit [`RecoveryKey`], so a new device can recover them. The server holds the
//!   backup, so a key the user chose could be guessed offline; a generated
//!   one cannot.
//! - Unlinking a device rotates the key of every wiki it could read. The
//!   previous key is sealed under a subkey of the new one
//!   ([`WikiKey::seal_previous`]), so a device holding the newest key can
//!   walk back to every older one.

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use chacha20poly1305::{
    aead::{Aead, KeyInit, Payload},
    XChaCha20Poly1305, XNonce,
};
use crypto_box::aead::{rand_core::RngCore, OsRng};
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
const RECOVERY_INFO: &[u8] = b"tiddly/sync/recovery-key/v1";
const RECOVERY_ALG: &str = "recovery-key-v1";
const CROCKFORD: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const ASSET_AAD: &[u8] = b"tiddly/sync/asset/v1";
const ASSET_NAME_INFO: &[u8] = b"tiddly/sync/asset-name/v1";
const PADDED_AAD: &[u8] = b"tiddly/sync/padded/v2";
const PRESENCE_AAD: &[u8] = b"tiddly/collab/presence/v1";
const MIN_PADDED_LEN: usize = 256;
const HISTORY_INFO: &[u8] = b"tiddly/sync/key-history/v1";
const METADATA_AAD: &[u8] = b"tiddly/sync/wiki-metadata/v1";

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

    /// The raw key, for wrapping it to a device.
    pub(crate) fn raw(&self) -> &[u8; KEY_LEN] {
        &self.raw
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
        self.seal_padded(&payload_aad(wiki_id, tiddler_key), plaintext)
    }

    fn seal_padded(&self, aad: &[u8], plaintext: &[u8]) -> Vec<u8> {
        self.seal_with_aad(&[PADDED_AAD, aad].concat(), &pad(plaintext))
    }

    fn open_padded(&self, aad: &[u8], payload: &[u8]) -> CryptoResult<Vec<u8>> {
        unpad(self.open_with_aad(&[PADDED_AAD, aad].concat(), payload)?)
    }

    pub fn open(
        &self,
        wiki_id: &[u8; 16],
        tiddler_key: &[u8; KEY_LEN],
        payload: &[u8],
    ) -> CryptoResult<Vec<u8>> {
        self.open_padded(&payload_aad(wiki_id, tiddler_key), payload)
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
        self.seal_padded(&asset_aad(wiki_id, object), plaintext)
    }

    pub fn open_asset(
        &self,
        wiki_id: &[u8; 16],
        object: &str,
        payload: &[u8],
    ) -> CryptoResult<Vec<u8>> {
        self.open_padded(&asset_aad(wiki_id, object), payload)
            .map_err(|_| "asset failed authentication".to_string())
    }

    /// Encrypts a presence payload, bound to its wiki and padded so the
    /// length does not tell titles apart.
    pub fn seal_presence(&self, wiki_id: &[u8; 16], plaintext: &[u8]) -> Vec<u8> {
        self.seal_padded(&[PRESENCE_AAD, wiki_id].concat(), plaintext)
    }

    pub fn open_presence(&self, wiki_id: &[u8; 16], payload: &[u8]) -> CryptoResult<Vec<u8>> {
        self.open_padded(&[PRESENCE_AAD, wiki_id].concat(), payload)
            .map_err(|_| "presence failed authentication".to_string())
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

    /// Encrypts the wiki's metadata (its name) for the dashboard.
    pub fn seal_metadata(&self, wiki_id: &[u8; 16], plaintext: &[u8]) -> Vec<u8> {
        self.seal_with_aad(&[METADATA_AAD, wiki_id.as_slice()].concat(), plaintext)
    }

    pub fn open_metadata(&self, wiki_id: &[u8; 16], payload: &[u8]) -> CryptoResult<Vec<u8>> {
        self.open_with_aad(&[METADATA_AAD, wiki_id.as_slice()].concat(), payload)
            .map_err(|_| "wiki metadata failed authentication".to_string())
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

/// Length of `len` bytes once padded: the data, a 0x80 marker and zeros, up
/// to a Padmé bucket (at most about 12% larger, leaking O(log log n) bits).
pub fn padded_len(len: usize) -> usize {
    let n = len + 1;
    let e = usize::BITS - 1 - n.leading_zeros();
    let s = u32::BITS - e.max(1).leading_zeros();
    let mask = (1usize << e.saturating_sub(s)) - 1;
    ((n + mask) & !mask).max(MIN_PADDED_LEN)
}

fn pad(data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(padded_len(data.len()));
    out.extend_from_slice(data);
    out.push(0x80);
    out.resize(padded_len(data.len()), 0);
    out
}

fn unpad(mut padded: Vec<u8>) -> CryptoResult<Vec<u8>> {
    let end = padded
        .iter()
        .rposition(|&b| b != 0)
        .ok_or("padding has no marker")?;
    if padded[end] != 0x80 {
        return Err("padding has no marker".into());
    }
    padded.truncate(end);
    Ok(padded)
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

/// Encrypts `secrets` (the identity and recovery device keys) under the
/// recovery key, for `user_key_backups`.
pub fn seal_backup(key: &RecoveryKey, secrets: &[u8]) -> KeyBackup {
    let kdf_params = KdfParams::new();
    let cipher = XChaCha20Poly1305::new(&kdf_params.derive(key).into());
    let mut nonce = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut nonce);
    let ciphertext = cipher
        .encrypt(
            XNonce::from_slice(&nonce),
            Payload {
                msg: secrets,
                aad: BACKUP_AAD,
            },
        )
        .expect("XChaCha20-Poly1305 encryption does not fail for in-memory input");
    KeyBackup {
        ciphertext: [nonce.as_slice(), &ciphertext].concat(),
        kdf_params,
    }
}

/// Opens a backup with the recovery key as the user typed it.
pub fn open_backup(recovery_key: &str, backup: &KeyBackup) -> CryptoResult<Vec<u8>> {
    let key = RecoveryKey::parse(recovery_key)?;
    if backup.kdf_params.alg != RECOVERY_ALG {
        return Err(format!("unsupported key backup: {}", backup.kdf_params.alg));
    }
    if backup.ciphertext.len() < NONCE_LEN {
        return Err("key backup is shorter than a nonce".into());
    }
    let cipher = XChaCha20Poly1305::new(&backup.kdf_params.derive(&key).into());
    let (nonce, ciphertext) = backup.ciphertext.split_at(NONCE_LEN);
    cipher
        .decrypt(
            XNonce::from_slice(nonce),
            Payload {
                msg: ciphertext,
                aad: BACKUP_AAD,
            },
        )
        .map_err(|_| "this recovery key does not match your account".to_string())
}

/// Stored next to the backup ciphertext (`user_key_backups.kdf_params`).
/// The recovery key has 128 bits of entropy, so HKDF with a salt suffices.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct KdfParams {
    pub alg: String,
    pub salt: String,
}

impl KdfParams {
    fn new() -> Self {
        let mut salt = [0u8; 16];
        OsRng.fill_bytes(&mut salt);
        Self {
            alg: RECOVERY_ALG.into(),
            salt: B64.encode(salt),
        }
    }

    fn derive(&self, key: &RecoveryKey) -> [u8; KEY_LEN] {
        let salt = B64.decode(&self.salt).unwrap_or_default();
        let mut out = [0u8; KEY_LEN];
        Hkdf::<Sha256>::new(Some(&salt), &key.0)
            .expand(RECOVERY_INFO, &mut out)
            .expect("32 bytes is a valid HKDF length");
        out
    }
}

pub struct KeyBackup {
    pub ciphertext: Vec<u8>,
    pub kdf_params: KdfParams,
}

/// 128 random bits the user writes down at setup. Shown as 32 Crockford
/// base32 characters in groups of four: the key and a 32-bit checksum that
/// catches typos before a restore is attempted.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RecoveryKey([u8; 16]);

impl RecoveryKey {
    pub fn generate() -> Self {
        let mut raw = [0u8; 16];
        OsRng.fill_bytes(&mut raw);
        Self(raw)
    }

    /// Accepts any case, spaces or dashes, and O, I or L for 0, 1, 1.
    pub fn parse(text: &str) -> CryptoResult<Self> {
        let mut bits: u64 = 0;
        let mut n_bits = 0;
        let mut bytes = Vec::with_capacity(20);
        for c in text.chars().filter(|c| !c.is_whitespace() && *c != '-') {
            let c = match c.to_ascii_uppercase() {
                'O' => '0',
                'I' | 'L' => '1',
                c => c,
            };
            let value = CROCKFORD
                .iter()
                .position(|&a| a as char == c)
                .ok_or("a recovery key uses only letters and digits")?;
            bits = (bits << 5) | value as u64;
            n_bits += 5;
            if n_bits >= 8 {
                n_bits -= 8;
                bytes.push((bits >> n_bits) as u8);
            }
        }
        if bytes.len() != 20 || n_bits != 0 {
            return Err("a recovery key has 32 characters".into());
        }
        let raw: [u8; 16] = bytes[..16].try_into().expect("checked length");
        if bytes[16..] != recovery_checksum(&raw) {
            return Err("this recovery key has a typo".into());
        }
        Ok(Self(raw))
    }
}

impl std::fmt::Display for RecoveryKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let data = [self.0.as_slice(), &recovery_checksum(&self.0)].concat();
        let mut bits: u64 = 0;
        let mut n_bits = 0;
        let mut chars = String::with_capacity(39);
        for byte in data {
            bits = (bits << 8) | byte as u64;
            n_bits += 8;
            while n_bits >= 5 {
                n_bits -= 5;
                if !chars.is_empty() && chars.len() % 5 == 4 {
                    chars.push('-');
                }
                chars.push(CROCKFORD[((bits >> n_bits) & 31) as usize] as char);
            }
        }
        f.write_str(&chars)
    }
}

fn recovery_checksum(raw: &[u8; 16]) -> [u8; 4] {
    use sha2::Digest;
    let digest = Sha256::new()
        .chain_update(RECOVERY_INFO)
        .chain_update(raw)
        .finalize();
    digest[..4]
        .try_into()
        .expect("SHA-256 is longer than 4 bytes")
}
