use sha2::{Digest, Sha256};
use tempfile::tempdir;
use uuid::Uuid;

use super::crypto::WikiKey;
use super::identity::{verify, IdentityKey};
use super::members::*;
use super::session::FileSecretStore;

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
    remember(&secrets, me, wiki, owner, 2).unwrap();
    remember(&secrets, me, wiki, thief, 1).unwrap();

    let kept = trust(&secrets, me, wiki).unwrap();
    assert_eq!((kept.owner, kept.list_version), (Some(owner), 2));
    assert_eq!(trust(&secrets, thief, wiki).unwrap().owner, None);
}
