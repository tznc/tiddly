//! Account identity and device keys.
//!
//! - Each account has one Ed25519 [`IdentityKey`]. It signs only device
//!   certificates (and, later, device revocations); it never decrypts.
//! - Each device, and the recovery backup, has its own [`DeviceKeys`]: an
//!   X25519 key and an ML-KEM-768 key for receiving wiki keys, and an
//!   Ed25519 key for signing changes. A [`DeviceCert`] from the identity key
//!   vouches for them.
//! - A wiki key reaches a device through a hybrid wrap ([`wrap_for_device`]):
//!   X25519 and ML-KEM-768 each give a shared secret, and both feed the key
//!   that seals it, so the wrap holds while either algorithm does. Wrapped
//!   keys are stored for years, so a quantum computer built later must not
//!   be able to open them. The wrap is bound to the wiki and key version.

use chacha20poly1305::{
    aead::{Aead, KeyInit, Payload},
    XChaCha20Poly1305, XNonce,
};
use crypto_box::aead::{rand_core::RngCore, OsRng};
use ed25519_dalek::{Signature, Signer, SigningKey, VerifyingKey};
use hkdf::Hkdf;
use hmac::{Hmac, Mac};
use ml_kem::{ml_kem_768, Decapsulate, KeyExport};
use sha2::{Digest, Sha256};
use uuid::Uuid;
use x25519_dalek::{PublicKey as XPublic, StaticSecret};

use super::crypto::{CryptoResult, WikiKey, KEY_LEN, NONCE_LEN};

pub const SIGNATURE_LEN: usize = 64;
pub const KEM_PUBLIC_LEN: usize = 1184;
pub const KEM_CIPHERTEXT_LEN: usize = 1088;
const KEM_SEED_LEN: usize = 64;
const DEVICE_SECRET_LEN: usize = KEY_LEN + KEM_SEED_LEN + KEY_LEN;
const WRAP_FORMAT: u8 = 3;
const WRAP_INFO: &[u8] = b"tiddly/sync/device-wrap/v3";
const CERT_DOMAIN: &[u8] = b"tiddly/identity/device-cert/v1";

fn random<const N: usize>() -> [u8; N] {
    let mut out = [0u8; N];
    OsRng.fill_bytes(&mut out);
    out
}

/// Messages are signed as `domain || 0 || message`, so a signature made for
/// one purpose never verifies for another.
fn signed_bytes(domain: &[u8], message: &[u8]) -> Vec<u8> {
    [domain, &[0], message].concat()
}

pub fn verify(
    public: &[u8; KEY_LEN],
    domain: &[u8],
    message: &[u8],
    signature: &[u8; SIGNATURE_LEN],
) -> CryptoResult<()> {
    VerifyingKey::from_bytes(public)
        .map_err(|_| "invalid signing key".to_string())?
        .verify_strict(
            &signed_bytes(domain, message),
            &Signature::from_bytes(signature),
        )
        .map_err(|_| "signature does not verify".to_string())
}

pub struct IdentityKey(SigningKey);

impl IdentityKey {
    pub fn generate() -> Self {
        Self(SigningKey::from_bytes(&random()))
    }

    pub fn from_secret(secret: [u8; KEY_LEN]) -> Self {
        Self(SigningKey::from_bytes(&secret))
    }

    pub fn secret(&self) -> [u8; KEY_LEN] {
        self.0.to_bytes()
    }

    pub fn public(&self) -> [u8; KEY_LEN] {
        self.0.verifying_key().to_bytes()
    }

    pub fn sign(&self, domain: &[u8], message: &[u8]) -> [u8; SIGNATURE_LEN] {
        self.0.sign(&signed_bytes(domain, message)).to_bytes()
    }

    pub fn certify(&self, user_id: Uuid, device_id: Uuid, public: &DevicePublic) -> DeviceCert {
        let mut cert = DeviceCert {
            user_id,
            device_id,
            public: public.clone(),
            signature: [0; SIGNATURE_LEN],
        };
        cert.signature = self.sign(CERT_DOMAIN, &cert.signed_fields());
        cert
    }
}

/// What other devices need to send to, and verify, a device.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DevicePublic {
    pub x25519: [u8; KEY_LEN],
    pub kem: Vec<u8>,
    pub signing: [u8; KEY_LEN],
}

#[derive(Clone)]
pub struct DeviceKeys {
    x25519: StaticSecret,
    kem_seed: [u8; KEM_SEED_LEN],
    kem: ml_kem_768::DecapsulationKey,
    signing: SigningKey,
}

impl DeviceKeys {
    pub fn generate() -> Self {
        Self::from_parts(random(), random(), random())
    }

    fn from_parts(
        x25519: [u8; KEY_LEN],
        kem_seed: [u8; KEM_SEED_LEN],
        signing: [u8; KEY_LEN],
    ) -> Self {
        Self {
            x25519: StaticSecret::from(x25519),
            kem_seed,
            kem: ml_kem_768::DecapsulationKey::from_seed(kem_seed.into()),
            signing: SigningKey::from_bytes(&signing),
        }
    }

    /// For the device's secret store or the recovery backup.
    pub fn secret(&self) -> Vec<u8> {
        [
            self.x25519.as_bytes().as_slice(),
            &self.kem_seed,
            &self.signing.to_bytes(),
        ]
        .concat()
    }

    pub fn from_secret(secret: &[u8]) -> CryptoResult<Self> {
        if secret.len() != DEVICE_SECRET_LEN {
            return Err("device secret has the wrong length".into());
        }
        let (x, rest) = secret.split_at(KEY_LEN);
        let (kem, signing) = rest.split_at(KEM_SEED_LEN);
        Ok(Self::from_parts(
            x.try_into().expect("checked length"),
            kem.try_into().expect("checked length"),
            signing.try_into().expect("checked length"),
        ))
    }

    pub fn public(&self) -> DevicePublic {
        DevicePublic {
            x25519: XPublic::from(&self.x25519).to_bytes(),
            kem: self.kem.encapsulation_key().to_bytes().to_vec(),
            signing: self.signing.verifying_key().to_bytes(),
        }
    }

    pub fn sign(&self, domain: &[u8], message: &[u8]) -> [u8; SIGNATURE_LEN] {
        self.signing.sign(&signed_bytes(domain, message)).to_bytes()
    }

    /// Opens a wiki key wrapped to this device for `version` of the wiki.
    pub fn unwrap(
        &self,
        wrapped: &[u8],
        wiki_id: &[u8; 16],
        version: i32,
    ) -> CryptoResult<WikiKey> {
        let raw = self
            .open_sealed(WRAP_INFO, &wrap_context(wiki_id, version), wrapped)
            .map_err(|_| format!("wrapped wiki key is not for version {version} of this wiki"))?;
        let raw: [u8; KEY_LEN] = raw
            .try_into()
            .map_err(|_| "wrapped wiki key has the wrong length")?;
        Ok(WikiKey::from_bytes(raw))
    }

    /// Opens what [`seal_to_device`] sealed to this device for `domain` and
    /// `context`.
    pub fn open_sealed(
        &self,
        domain: &[u8],
        context: &[u8],
        sealed: &[u8],
    ) -> CryptoResult<Vec<u8>> {
        let header = 1 + KEY_LEN + KEM_CIPHERTEXT_LEN;
        if sealed.len() < header + NONCE_LEN || sealed[0] != WRAP_FORMAT {
            return Err("sealed data has an unknown format".into());
        }
        let ephemeral: [u8; KEY_LEN] = sealed[1..1 + KEY_LEN].try_into().expect("checked length");
        let kem_ct = &sealed[1 + KEY_LEN..header];
        let ct = ml_kem_768::Ciphertext::try_from(kem_ct).map_err(|_| "bad KEM ciphertext")?;
        let dh = self.x25519.diffie_hellman(&XPublic::from(ephemeral));
        let kem_secret = self.kem.decapsulate(&ct);
        let cipher = hybrid_cipher(
            domain,
            dh.as_bytes(),
            &kem_secret,
            &ephemeral,
            kem_ct,
            &self.public(),
        );
        let (nonce, body) = sealed[header..].split_at(NONCE_LEN);
        cipher
            .decrypt(
                XNonce::from_slice(nonce),
                Payload {
                    msg: body,
                    aad: &[domain, context].concat(),
                },
            )
            .map_err(|_| "sealed data failed authentication".to_string())
    }
}

/// Wraps a wiki key to one device for `version` of the wiki.
pub fn wrap_for_device(
    recipient: &DevicePublic,
    wiki_id: &[u8; 16],
    version: i32,
    key: &WikiKey,
) -> CryptoResult<Vec<u8>> {
    seal_to_device(
        recipient,
        WRAP_INFO,
        &wrap_context(wiki_id, version),
        key.raw(),
    )
}

/// Seals `plaintext` to one device: `3 || ephemeral X25519 || ML-KEM
/// ciphertext || nonce || XChaCha20-Poly1305(plaintext)`. `domain` names the
/// purpose and `context` what it is bound to; both must match to open it.
pub fn seal_to_device(
    recipient: &DevicePublic,
    domain: &[u8],
    context: &[u8],
    plaintext: &[u8],
) -> CryptoResult<Vec<u8>> {
    let ephemeral = StaticSecret::from(random::<KEY_LEN>());
    let ephemeral_public = XPublic::from(&ephemeral).to_bytes();
    let dh = ephemeral.diffie_hellman(&XPublic::from(recipient.x25519));
    let ek_bytes = ml_kem::Key::<ml_kem_768::EncapsulationKey>::try_from(recipient.kem.as_slice())
        .map_err(|_| "device KEM key has the wrong length")?;
    let ek = ml_kem_768::EncapsulationKey::new(&ek_bytes).map_err(|_| "invalid device KEM key")?;
    let (kem_ct, kem_secret) = ek.encapsulate_deterministic(&random::<KEY_LEN>().into());
    let cipher = hybrid_cipher(
        domain,
        dh.as_bytes(),
        &kem_secret,
        &ephemeral_public,
        kem_ct.as_slice(),
        recipient,
    );
    let nonce: [u8; NONCE_LEN] = random();
    let body = cipher
        .encrypt(
            XNonce::from_slice(&nonce),
            Payload {
                msg: plaintext,
                aad: &[domain, context].concat(),
            },
        )
        .expect("XChaCha20-Poly1305 encryption does not fail for in-memory input");
    Ok([
        &[WRAP_FORMAT][..],
        &ephemeral_public,
        kem_ct.as_slice(),
        &nonce,
        &body,
    ]
    .concat())
}

/// Both shared secrets and the whole transcript feed the key, so neither
/// exchange can be swapped out on its own.
fn hybrid_cipher(
    domain: &[u8],
    dh: &[u8; KEY_LEN],
    kem_secret: &[u8],
    ephemeral: &[u8; KEY_LEN],
    kem_ct: &[u8],
    recipient: &DevicePublic,
) -> XChaCha20Poly1305 {
    let transcript = Sha256::new()
        .chain_update(ephemeral)
        .chain_update(kem_ct)
        .chain_update(recipient.x25519)
        .chain_update(&recipient.kem)
        .finalize();
    let mut key = [0u8; KEY_LEN];
    Hkdf::<Sha256>::new(Some(&transcript), &[dh.as_slice(), kem_secret].concat())
        .expand(domain, &mut key)
        .expect("32 bytes is a valid HKDF length");
    XChaCha20Poly1305::new(&key.into())
}

fn wrap_context(wiki_id: &[u8; 16], version: i32) -> Vec<u8> {
    [wiki_id.as_slice(), &version.to_be_bytes()].concat()
}

/// The identity key's statement that a device belongs to an account.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DeviceCert {
    pub user_id: Uuid,
    pub device_id: Uuid,
    pub public: DevicePublic,
    pub signature: [u8; SIGNATURE_LEN],
}

impl DeviceCert {
    fn signed_fields(&self) -> Vec<u8> {
        [
            self.user_id.as_bytes().as_slice(),
            self.device_id.as_bytes(),
            &self.public.x25519,
            &(self.public.kem.len() as u32).to_be_bytes(),
            &self.public.kem,
            &self.public.signing,
        ]
        .concat()
    }

    pub fn verify(&self, identity: &[u8; KEY_LEN]) -> CryptoResult<()> {
        verify(
            identity,
            CERT_DOMAIN,
            &self.signed_fields(),
            &self.signature,
        )
    }
}

const LINK_INFO: &[u8] = b"tiddly/identity/link-code/v1";
const CROCKFORD: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/// 60 random bits shown on a new device and typed into a linked one. Both
/// sides MAC what they send under it, so the server, which never sees it,
/// cannot swap the new device's keys or the answer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LinkCode(u64);

impl LinkCode {
    pub fn generate() -> Self {
        Self(u64::from_be_bytes(random()) >> 4)
    }

    /// Accepts any case, spaces or dashes, and O, I or L for 0, 1, 1.
    pub fn parse(text: &str) -> CryptoResult<Self> {
        let mut value: u64 = 0;
        let mut count = 0;
        for c in text.chars().filter(|c| !c.is_whitespace() && *c != '-') {
            let c = match c.to_ascii_uppercase() {
                'O' => '0',
                'I' | 'L' => '1',
                c => c,
            };
            let digit = CROCKFORD
                .iter()
                .position(|&a| a as char == c)
                .ok_or("a link code uses only letters and digits")?;
            value = (value << 5) | digit as u64;
            count += 1;
        }
        if count != 12 {
            return Err("a link code has 12 characters".into());
        }
        Ok(Self(value))
    }

    fn hmac(&self) -> Hmac<Sha256> {
        let mut key = [0u8; KEY_LEN];
        Hkdf::<Sha256>::new(None, &self.0.to_be_bytes())
            .expand(LINK_INFO, &mut key)
            .expect("32 bytes is a valid HKDF length");
        <Hmac<Sha256> as Mac>::new_from_slice(&key).expect("HMAC takes any key length")
    }

    fn keyed(&self, purpose: &[u8], fields: &[&[u8]]) -> Hmac<Sha256> {
        let mut mac = self.hmac();
        mac.update(purpose);
        for field in fields {
            mac.update(&(field.len() as u32).to_be_bytes());
            mac.update(field);
        }
        mac
    }

    pub fn mac(&self, purpose: &[u8], fields: &[&[u8]]) -> [u8; KEY_LEN] {
        self.keyed(purpose, fields).finalize().into_bytes().into()
    }

    pub fn verify(&self, purpose: &[u8], fields: &[&[u8]], mac: &[u8]) -> bool {
        self.keyed(purpose, fields).verify_slice(mac).is_ok()
    }
}

impl std::fmt::Display for LinkCode {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        for i in 0..12 {
            if i > 0 && i % 4 == 0 {
                f.write_str("-")?;
            }
            let digit = (self.0 >> (5 * (11 - i))) & 31;
            write!(f, "{}", CROCKFORD[digit as usize] as char)?;
        }
        Ok(())
    }
}

const SAFETY_ITERATIONS: usize = 5200;
const SAFETY_VERSION: &[u8] = b"tiddly/identity/safety-number/v1";

/// The 60-digit number two members compare in person or over another
/// channel (Signal's construction): 30 digits per side from iterated SHA-512
/// over the identity key and account id, sorted so both sides show the same.
pub fn safety_number(a: (Uuid, &[u8; KEY_LEN]), b: (Uuid, &[u8; KEY_LEN])) -> String {
    let mut halves = [half_safety_number(a.0, a.1), half_safety_number(b.0, b.1)];
    halves.sort();
    let digits = halves.concat();
    digits
        .as_bytes()
        .chunks(5)
        .map(|c| std::str::from_utf8(c).expect("ASCII digits"))
        .collect::<Vec<_>>()
        .join(" ")
}

fn half_safety_number(user_id: Uuid, identity: &[u8; KEY_LEN]) -> String {
    use sha2::Sha512;
    let mut hash = Sha512::new()
        .chain_update(SAFETY_VERSION)
        .chain_update(identity)
        .chain_update(user_id.as_bytes())
        .finalize();
    for _ in 1..SAFETY_ITERATIONS {
        hash = Sha512::new()
            .chain_update(hash)
            .chain_update(identity)
            .finalize();
    }
    hash[..30]
        .chunks(5)
        .map(|c| {
            let n = c.iter().fold(0u64, |acc, &b| (acc << 8) | b as u64);
            format!("{:05}", n % 100_000)
        })
        .collect()
}

/// What a remembered identity says about the one the server shows now.
#[derive(Debug, PartialEq, Eq)]
pub enum Pin {
    /// Never seen: remember it (trust on first use).
    FirstUse,
    Same,
    /// Different from the remembered one: warn, and block key changes until
    /// the user compares safety numbers and confirms.
    Changed,
}

pub fn check_pin(remembered: Option<&[u8; KEY_LEN]>, current: &[u8; KEY_LEN]) -> Pin {
    match remembered {
        None => Pin::FirstUse,
        Some(pin) if pin == current => Pin::Same,
        Some(_) => Pin::Changed,
    }
}
