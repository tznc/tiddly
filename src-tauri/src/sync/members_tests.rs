use sha2::{Digest, Sha256};
use tempfile::tempdir;
use uuid::Uuid;

use super::crypto::WikiKey;
use super::identity::{verify, IdentityKey};
use super::members::*;
use super::session::{FileSecretStore, SecretStore};

fn member(user_id: Uuid, role: u8, identity: &IdentityKey) -> Member {
    Member {
        user_id,
        role,
        identity: identity.public(),
    }
}

#[test]
fn only_the_canonical_encoding_decodes() {
    let [a, b] = [1, 2].map(Uuid::from_u128);
    let key = IdentityKey::generate();
    let m = |user, role| member(user, role, &key);
    let good = encode(&[m(b, EDITOR), m(a, OWNER)]);
    assert_eq!(decode(&good, a).unwrap(), [m(a, OWNER), m(b, EDITOR)]);
    let (first, second) = good.split_at(good.len() / 2);
    for bad in [
        [second, first].concat(),
        [first, first].concat(),
        good[1..].to_vec(),
        encode(&[m(a, OWNER), m(b, OWNER)]),
        encode(&[m(a, OWNER), m(b, 3)]),
        encode(&[m(a, EDITOR)]),
        Vec::new(),
    ] {
        assert!(decode(&bad, a).is_err(), "{bad:?}");
    }
    assert!(decode(&good, b).is_err(), "the signer is the owner");
}

#[test]
fn a_list_opens_only_for_its_wiki_and_its_owners_signature() {
    let [wiki, me, friend] = [1, 2, 3].map(Uuid::from_u128);
    let (mine, other) = (IdentityKey::generate(), IdentityKey::generate());
    let members = [member(me, OWNER, &mine), member(friend, VIEWER, &other)];
    let list = sign_list(&mine, wiki, 2, me, &members);
    let open = |wiki, list: &SignedList| open_list(wiki, Some(list), WikiTrust::default());
    assert_eq!(open(wiki, &list), Ok(Some(members.to_vec())));

    assert!(open(friend, &list).is_err(), "another wiki");
    for forged in [
        SignedList {
            version: 3,
            ..list.clone()
        },
        SignedList {
            members: encode(&members[..1]),
            ..list.clone()
        },
        sign_list(&other, wiki, 2, me, &members),
    ] {
        assert!(open(wiki, &forged).is_err(), "{forged:?}");
    }
}

#[test]
fn a_key_signature_covers_the_wiki_version_signer_and_key() {
    let [wiki, me] = [1, 2].map(Uuid::from_u128);
    let (identity, key) = (IdentityKey::generate(), WikiKey::from_bytes([7; 32]));
    let signature = sign_key(&identity, wiki, 3, me, &key);
    let commitment = Sha256::new()
        .chain_update(b"tiddly/sync/wiki-key-commitment/v1\0")
        .chain_update([7; 32])
        .finalize();
    let signed = [
        wiki.as_bytes().as_slice(),
        &3i32.to_be_bytes(),
        me.as_bytes(),
        &commitment,
    ]
    .concat();
    let domain = b"tiddly/sync/wiki-key/v1";
    assert_eq!(
        verify(&identity.public(), domain, &signed, &signature),
        Ok(())
    );
}

#[test]
fn a_rolled_back_missing_or_taken_over_list_is_refused() {
    let [wiki, me, thief] = [1, 2, 3].map(Uuid::from_u128);
    let key = IdentityKey::generate();
    let list =
        |version, owner| sign_list(&key, wiki, version, owner, &[member(owner, OWNER, &key)]);
    let seen = WikiTrust {
        owner: Some(me),
        list_version: 2,
        ..WikiTrust::default()
    };
    assert!(open_list(wiki, Some(&list(2, me)), seen).is_ok());
    assert!(open_list(wiki, Some(&list(1, me)), seen).is_err());
    assert!(open_list(wiki, Some(&list(3, thief)), seen).is_err());
    assert!(open_list(wiki, None, seen).is_err());
    assert_eq!(open_list(wiki, None, WikiTrust::default()), Ok(None));
}

#[test]
fn what_is_remembered_about_a_wiki_only_moves_forward() {
    let dir = tempdir().unwrap();
    let secrets = FileSecretStore::new(dir.path().to_path_buf());
    let [me, wiki, owner, thief] = [1, 2, 3, 4].map(Uuid::from_u128);
    let key = IdentityKey::generate();
    let list =
        |version, owner| sign_list(&key, wiki, version, owner, &[member(owner, OWNER, &key)]);
    remember(&secrets, me, wiki, &list(2, owner)).unwrap();
    remember(&secrets, me, wiki, &list(1, thief)).unwrap();

    let kept = trust(&secrets, me, wiki).unwrap();
    assert_eq!((kept.owner, kept.list_version), (Some(owner), 2));
    assert_eq!(trust(&secrets, thief, wiki).unwrap().owner, None);
}

#[test]
fn another_list_with_the_remembered_version_is_refused() {
    let dir = tempdir().unwrap();
    let secrets = FileSecretStore::new(dir.path().to_path_buf());
    let [me, wiki, friend] = [1, 2, 3].map(Uuid::from_u128);
    let key = IdentityKey::generate();
    let owner = member(me, OWNER, &key);
    let list = |members: &[Member]| sign_list(&key, wiki, 2, me, members);
    let first = list(std::slice::from_ref(&owner));
    let other = list(&[owner.clone(), member(friend, EDITOR, &key)]);
    remember(&secrets, me, wiki, &first).unwrap();
    // Remembering it does not replace what was seen first.
    remember(&secrets, me, wiki, &other).unwrap();

    let seen = trust(&secrets, me, wiki).unwrap();
    assert!(open_list(wiki, Some(&first), seen).is_ok());
    assert!(open_list(wiki, Some(&other), seen).is_err());
}

#[test]
fn a_remembered_wiki_with_missing_fields_still_loads() {
    let dir = tempdir().unwrap();
    let secrets = FileSecretStore::new(dir.path().to_path_buf());
    let [me, wiki] = [1, 2].map(Uuid::from_u128);
    let stored = format!(r#"{{"{wiki}":{{}}}}"#);
    secrets
        .set(&format!("wiki-trust-{me}"), stored.as_bytes())
        .unwrap();

    let kept = trust(&secrets, me, wiki).unwrap();
    assert_eq!((kept.owner, kept.list_version), (None, 0));
}
