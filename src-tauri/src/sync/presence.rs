//! Presence: who else has the wiki open, and what they edit. The server
//! relays it over the realtime channel, so each payload is sealed with the
//! current wiki key (a removed member's old key does not work) and signed by
//! the sender's device (a member cannot speak for another).
//!
//! Wire format: `key_version (4) || seal(device_id || signature || at_ms (8) || state)`.
use serde::Serialize;
use uuid::Uuid;

use super::engine::{SyncError, WikiCrypto};
use super::identity::{verify, SIGNATURE_LEN};

const PRESENCE_SIGNATURE: &[u8] = b"tiddly/collab/presence-signature/v1";

/// How far a payload's time may be from now, either way, so the server
/// cannot replay old presence.
pub const MAX_AGE_MS: i64 = 120_000;

#[derive(Debug)]
pub struct Presence {
    pub user_id: Uuid,
    pub device_id: Uuid,
    pub at_ms: i64,
    pub state: Vec<u8>,
}

/// Another member's presence, as `collab_open_presence` answers.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PresencePeer {
    user_id: Uuid,
    device_id: Uuid,
    at_ms: i64,
    /// The JSON the sender sealed.
    state: String,
}

impl TryFrom<Presence> for PresencePeer {
    type Error = SyncError;

    fn try_from(peer: Presence) -> Result<Self, SyncError> {
        Ok(Self {
            user_id: peer.user_id,
            device_id: peer.device_id,
            at_ms: peer.at_ms,
            state: String::from_utf8(peer.state)
                .map_err(|e| SyncError::Corrupt(format!("presence: {e}")))?,
        })
    }
}

pub fn seal(crypto: &WikiCrypto, state: &[u8], now_ms: i64) -> Result<Vec<u8>, SyncError> {
    let (device_id, device) = crypto
        .signer
        .as_ref()
        .ok_or_else(|| SyncError::Local("this device has no signing key".into()))?;
    let body = [now_ms.to_be_bytes().as_slice(), state].concat();
    let signature = device.sign(
        PRESENCE_SIGNATURE,
        &signed_message(crypto, crypto.key_version, &body),
    );
    let inner = [device_id.as_bytes().as_slice(), &signature, &body].concat();
    let sealed = crypto.key.seal_presence(crypto.wiki_id.as_bytes(), &inner);
    Ok([crypto.key_version.to_be_bytes().as_slice(), &sealed].concat())
}

pub fn open(crypto: &WikiCrypto, sealed: &[u8], now_ms: i64) -> Result<Presence, SyncError> {
    let corrupt = |why: &str| SyncError::Corrupt(format!("presence {why}"));
    if sealed.len() < 4 {
        return Err(corrupt("is too short"));
    }
    let (version, sealed) = sealed.split_at(4);
    let version = i32::from_be_bytes(version.try_into().expect("4 bytes"));
    if version > crypto.key_version {
        return Err(SyncError::StaleKey);
    }
    if version < crypto.key_version {
        return Err(corrupt("uses a replaced key"));
    }
    let inner = crypto
        .key
        .open_presence(crypto.wiki_id.as_bytes(), sealed)
        .map_err(SyncError::Corrupt)?;
    if inner.len() < 16 + SIGNATURE_LEN + 8 {
        return Err(corrupt("is too short"));
    }
    let (device_id, rest) = inner.split_at(16);
    let (signature, body) = rest.split_at(SIGNATURE_LEN);
    let device_id = Uuid::from_slice(device_id).expect("16 bytes");
    let Some((user_id, signing)) = crypto.signers.get(&device_id) else {
        return Err(if crypto.signers_fresh {
            corrupt("is from an unknown device")
        } else {
            SyncError::StaleKey
        });
    };
    let signature: [u8; SIGNATURE_LEN] = signature.try_into().expect("checked length");
    verify(
        signing,
        PRESENCE_SIGNATURE,
        &signed_message(crypto, version, body),
        &signature,
    )
    .map_err(|e| corrupt(&format!("signature: {e}")))?;
    let (at, state) = body.split_at(8);
    let at_ms = i64::from_be_bytes(at.try_into().expect("8 bytes"));
    if (now_ms - at_ms).abs() > MAX_AGE_MS {
        return Err(corrupt("is out of date"));
    }
    Ok(Presence {
        user_id: *user_id,
        device_id,
        at_ms,
        state: state.to_vec(),
    })
}

fn signed_message(crypto: &WikiCrypto, version: i32, body: &[u8]) -> Vec<u8> {
    [
        crypto.wiki_id.as_bytes().as_slice(),
        &version.to_be_bytes(),
        body,
    ]
    .concat()
}
