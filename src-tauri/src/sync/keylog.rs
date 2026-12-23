//! Key transparency: leaves and the RFC 6962 Merkle tree of the server's
//! append-only `key_log` (see the e2ee_key_log migration).
//!
//! A leaf commits to an account's identity key and live devices. A device
//! checks that the log only grows from the head it remembers, that the
//! newest leaf for its own account matches its real keys, and that the
//! newest leaf for every member matches the keys it is shown. The server
//! therefore cannot show one member a key without logging it where the key's
//! owner will see it.

use sha2::{Digest, Sha256};
use uuid::Uuid;

use super::identity::DeviceCert;

pub type Hash = [u8; 32];

const LEAF_DOMAIN: &[u8] = b"tiddly/keylog/v1";

/// The leaf for an account with `devices` (certificate, is the recovery
/// device) live. Must match `key_log_leaf` in the migration.
pub fn leaf(user_id: Uuid, identity: &[u8; 32], devices: &[(DeviceCert, bool)]) -> Hash {
    let mut sorted: Vec<&(DeviceCert, bool)> = devices.iter().collect();
    sorted.sort_by_key(|(cert, _)| cert.device_id);
    let mut list = Sha256::new();
    for (cert, recovery) in sorted {
        list.update(cert.device_id.as_bytes());
        list.update([*recovery as u8]);
        list.update(cert.public.x25519);
        list.update(Sha256::digest(&cert.public.kem));
        list.update(cert.public.signing);
        list.update(cert.signature);
    }
    Sha256::new()
        .chain_update([0u8])
        .chain_update(LEAF_DOMAIN)
        .chain_update(user_id.as_bytes())
        .chain_update(identity)
        .chain_update(list.finalize())
        .finalize()
        .into()
}

/// RFC 6962 Merkle tree hash over leaf hashes.
pub fn root(leaves: &[Hash]) -> Hash {
    match leaves.len() {
        0 => Sha256::digest([]).into(),
        1 => leaves[0],
        n => {
            let k = 1usize << (usize::BITS - 1 - (n - 1).leading_zeros());
            Sha256::new()
                .chain_update([1u8])
                .chain_update(root(&leaves[..k]))
                .chain_update(root(&leaves[k..]))
                .finalize()
                .into()
        }
    }
}

/// A log size and its root, as a device last verified it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Head {
    pub size: u64,
    pub root: Hash,
}

impl Head {
    pub fn of(leaves: &[Hash]) -> Self {
        Self {
            size: leaves.len() as u64,
            root: root(leaves),
        }
    }

    /// Whether `leaves` extends the log this head describes.
    pub fn consistent_with(&self, leaves: &[Hash]) -> bool {
        let size = self.size as usize;
        size <= leaves.len() && root(&leaves[..size]) == self.root
    }

    pub fn to_bytes(self) -> [u8; 40] {
        let mut out = [0u8; 40];
        out[..8].copy_from_slice(&self.size.to_be_bytes());
        out[8..].copy_from_slice(&self.root);
        out
    }

    pub fn from_bytes(bytes: &[u8]) -> Option<Self> {
        let bytes: &[u8; 40] = bytes.try_into().ok()?;
        Some(Self {
            size: u64::from_be_bytes(bytes[..8].try_into().expect("8 bytes")),
            root: bytes[8..].try_into().expect("32 bytes"),
        })
    }
}
