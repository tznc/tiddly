use sha2::{Digest, Sha256};
use uuid::Uuid;

use super::identity::{DeviceKeys, IdentityKey};
use super::keylog::*;

fn h(parts: &[&[u8]]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    for part in parts {
        hasher.update(part);
    }
    hasher.finalize().into()
}

#[test]
fn the_root_follows_rfc_6962() {
    let (a, b, c) = ([1u8; 32], [2u8; 32], [3u8; 32]);
    assert_eq!(root(&[]), h(&[]));
    assert_eq!(root(&[a]), a);
    assert_eq!(root(&[a, b]), h(&[&[1], &a, &b]));
    assert_eq!(root(&[a, b, c]), h(&[&[1], &h(&[&[1], &a, &b]), &c]));
}

#[test]
fn a_changed_leaf_anywhere_changes_the_root() {
    let leaves: Vec<[u8; 32]> = (0..7u8).map(|i| [i; 32]).collect();
    let before = root(&leaves);
    for i in 0..leaves.len() {
        let mut changed = leaves.clone();
        changed[i][0] ^= 1;
        assert_ne!(root(&changed), before, "leaf {i}");
    }
}

#[test]
fn the_leaf_covers_the_identity_and_every_live_device() {
    let identity = IdentityKey::generate();
    let user = Uuid::from_u128(1);
    let (phone, laptop) = (DeviceKeys::generate(), DeviceKeys::generate());
    let phone_cert = identity.certify(user, Uuid::from_u128(2), &phone.public());
    let laptop_cert = identity.certify(user, Uuid::from_u128(3), &laptop.public());
    let both = leaf(
        user,
        &identity.public(),
        &[(laptop_cert.clone(), false), (phone_cert.clone(), false)],
    );
    assert_eq!(
        both,
        leaf(
            user,
            &identity.public(),
            &[(phone_cert.clone(), false), (laptop_cert.clone(), false)]
        ),
        "device order does not matter"
    );
    assert_ne!(
        both,
        leaf(user, &identity.public(), &[(phone_cert.clone(), false)]),
        "a missing device"
    );
    assert_ne!(
        both,
        leaf(
            user,
            &IdentityKey::generate().public(),
            &[(phone_cert.clone(), false), (laptop_cert.clone(), false)]
        )
    );
    assert_ne!(
        both,
        leaf(
            user,
            &identity.public(),
            &[(phone_cert, true), (laptop_cert, false)]
        ),
        "the device kind"
    );
}

#[test]
fn a_log_that_only_grew_is_consistent_with_an_earlier_head() {
    let leaves: Vec<[u8; 32]> = (0..5u8).map(|i| [i; 32]).collect();
    let head = Head {
        size: 3,
        root: root(&leaves[..3]),
    };
    assert!(head.consistent_with(&leaves));
    let mut rewritten = leaves.clone();
    rewritten[1][0] ^= 1;
    assert!(!head.consistent_with(&rewritten), "history rewritten");
    assert!(!head.consistent_with(&leaves[..2]), "history truncated");
}
