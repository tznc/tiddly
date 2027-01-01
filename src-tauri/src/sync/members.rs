//! The owner's signed member list, the signature over a wiki key, and what
//! this device remembers about a wiki.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use super::crypto::{CryptoResult, WikiKey, KEY_LEN};
use super::identity::{verify, IdentityKey, SIGNATURE_LEN};
use super::session::SecretStore;

const LIST_DOMAIN: &[u8] = b"tiddly/sync/member-list/v1";
const KEY_DOMAIN: &[u8] = b"tiddly/sync/wiki-key/v1";
const COMMITMENT_DOMAIN: &[u8] = b"tiddly/sync/wiki-key-commitment/v1\0";
const TRUST_PREFIX: &str = "wiki-trust-";
const RECORD_LEN: usize = 16 + 1 + KEY_LEN;

pub const OWNER: u8 = 0;
pub const EDITOR: u8 = 1;
pub const VIEWER: u8 = 2;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Member {
    pub user_id: Uuid,
    pub role: u8,
    pub identity: [u8; KEY_LEN],
}

/// A member list as the server stores it.
#[derive(Clone, Debug)]
pub struct SignedList {
    pub version: u32,
    pub signed_by: Uuid,
    pub members: Vec<u8>,
    pub signature: [u8; SIGNATURE_LEN],
}

pub fn encode(members: &[Member]) -> Vec<u8> {
    let mut sorted: Vec<&Member> = members.iter().collect();
    sorted.sort_by_key(|m| m.user_id);
    let record = |m: &Member| [m.user_id.as_bytes().as_slice(), &[m.role], &m.identity].concat();
    sorted.into_iter().flat_map(record).collect()
}

/// Accepts only what [`encode`] writes, with `owner` as the one owner.
pub fn decode(blob: &[u8], owner: Uuid) -> CryptoResult<Vec<Member>> {
    let (records, rest) = blob.as_chunks::<RECORD_LEN>();
    let members: Vec<Member> = records
        .iter()
        .map(|r| Member {
            user_id: Uuid::from_bytes(r[..16].try_into().expect("16 bytes")),
            role: r[16],
            identity: r[17..].try_into().expect("32 bytes"),
        })
        .collect();
    let mut owners = members.iter().filter(|m| m.role == OWNER);
    let one_owner = owners.next().is_some_and(|m| m.user_id == owner) && owners.next().is_none();
    if !rest.is_empty()
        || !members.windows(2).all(|w| w[0].user_id < w[1].user_id)
        || members.iter().any(|m| m.role > VIEWER)
        || !one_owner
    {
        return Err("the member list is malformed".into());
    }
    Ok(members)
}

fn message(wiki_id: Uuid, version: u32, owner: Uuid, blob: &[u8]) -> Vec<u8> {
    let (wiki, version) = (wiki_id.as_bytes(), version.to_be_bytes());
    [wiki.as_slice(), &version, owner.as_bytes(), blob].concat()
}

fn hash(wiki_id: Uuid, list: &SignedList) -> [u8; 32] {
    let signed = message(wiki_id, list.version, list.signed_by, &list.members);
    Sha256::digest(signed).into()
}

pub fn sign_list(
    identity: &IdentityKey,
    wiki_id: Uuid,
    version: u32,
    owner: Uuid,
    members: &[Member],
) -> SignedList {
    let blob = encode(members);
    let signature = identity.sign(LIST_DOMAIN, &message(wiki_id, version, owner, &blob));
    SignedList {
        version,
        signed_by: owner,
        members: blob,
        signature,
    }
}

/// The signature of the member `signer` who made `key_version` of the wiki
/// key. One signature covers every wrap of that version.
pub fn sign_key(
    identity: &IdentityKey,
    wiki_id: Uuid,
    key_version: i32,
    signer: Uuid,
    key: &WikiKey,
) -> [u8; SIGNATURE_LEN] {
    let commitment = Sha256::new()
        .chain_update(COMMITMENT_DOMAIN)
        .chain_update(key.raw())
        .finalize();
    let (wiki, version) = (wiki_id.as_bytes(), key_version.to_be_bytes());
    let message = [wiki.as_slice(), &version, signer.as_bytes(), &commitment].concat();
    identity.sign(KEY_DOMAIN, &message)
}

/// What this device last verified about a wiki. It only moves forward.
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct WikiTrust {
    pub owner: Option<Uuid>,
    pub list_version: u32,
    /// SHA-256 of the signed message of the list with that version.
    pub list_hash: Option<[u8; 32]>,
}

/// The list's members, after checking it against what is remembered and
/// against its owner's signature. `None` is a wiki that never had a list.
/// The signature is checked with the identity inside the list, so the server
/// can sign a whole list with its own key. Do not trust the result before the
/// owner's identity matches the local key or the pin.
pub fn open_list(
    wiki_id: Uuid,
    list: Option<&SignedList>,
    trust: WikiTrust,
) -> CryptoResult<Option<Vec<Member>>> {
    let Some(list) = list else {
        return match trust.list_version {
            0 => Ok(None),
            _ => Err("the server no longer shows this wiki's member list".into()),
        };
    };
    if trust.owner.is_some_and(|owner| owner != list.signed_by) {
        return Err("the member list is not signed by the wiki's owner".into());
    }
    if list.version < trust.list_version {
        return Err("the server shows an old member list".into());
    }
    let members = decode(&list.members, list.signed_by)?;
    let owner = members.iter().find(|m| m.role == OWNER).expect("decoded");
    let signed = message(wiki_id, list.version, list.signed_by, &list.members);
    verify(&owner.identity, LIST_DOMAIN, &signed, &list.signature)?;
    let other = trust
        .list_hash
        .is_some_and(|seen| seen != hash(wiki_id, list));
    if list.version == trust.list_version && other {
        return Err("the server shows another member list with the same version".into());
    }
    Ok(Some(members))
}

fn all_trust(secrets: &dyn SecretStore, me: Uuid) -> CryptoResult<HashMap<Uuid, WikiTrust>> {
    let Some(bytes) = secrets.get(&format!("{TRUST_PREFIX}{me}"))? else {
        return Ok(HashMap::new());
    };
    serde_json::from_slice(&bytes).map_err(|e| format!("remembered wikis are corrupt: {e}"))
}

pub fn trust(secrets: &dyn SecretStore, me: Uuid, wiki_id: Uuid) -> CryptoResult<WikiTrust> {
    Ok(all_trust(secrets, me)?.remove(&wiki_id).unwrap_or_default())
}

/// Call only with a verified or self-signed list, and only while the session
/// is held (`&mut self` or its mutex): the store has no lock of its own.
pub fn remember(
    secrets: &dyn SecretStore,
    me: Uuid,
    wiki_id: Uuid,
    list: &SignedList,
) -> CryptoResult<()> {
    update(secrets, me, wiki_id, |trust| {
        trust.owner = trust.owner.or(Some(list.signed_by));
        if list.version > trust.list_version {
            trust.list_version = list.version;
            trust.list_hash = Some(hash(wiki_id, list));
        }
    })
}

/// A wiki created here is owned by `me`. Same locking rule as [`remember`].
pub fn remember_own(secrets: &dyn SecretStore, me: Uuid, wiki_id: Uuid) -> CryptoResult<()> {
    update(secrets, me, wiki_id, |trust| {
        trust.owner = trust.owner.or(Some(me));
    })
}

fn update(
    secrets: &dyn SecretStore,
    me: Uuid,
    wiki_id: Uuid,
    change: impl FnOnce(&mut WikiTrust),
) -> CryptoResult<()> {
    let mut all = all_trust(secrets, me)?;
    change(all.entry(wiki_id).or_default());
    let bytes = serde_json::to_vec(&all).map_err(|e| e.to_string())?;
    secrets.set(&format!("{TRUST_PREFIX}{me}"), &bytes)
}
