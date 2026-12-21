use std::sync::Arc;

use uuid::Uuid;

use super::crypto::WikiKey;
use super::engine::{SyncError, WikiCrypto};
use super::identity::DeviceKeys;
use super::presence::{open, seal, MAX_AGE_MS};

const WIKI: Uuid = Uuid::from_u128(42);
const NOW: i64 = 1_800_000_000_000;
const ALICE: Uuid = Uuid::from_u128(1);
const ALICE_DEVICE: Uuid = Uuid::from_u128(11);

/// Alice's device, and Bob's view of the same wiki key that knows her device.
fn pair() -> (WikiCrypto, WikiCrypto) {
    let key = WikiKey::generate();
    let device = Arc::new(DeviceKeys::generate());
    let mut alice = WikiCrypto::new(WIKI, key.clone(), 3);
    alice.signer = Some((ALICE_DEVICE, device.clone()));
    let mut bob = WikiCrypto::new(WIKI, key, 3);
    bob.signers
        .insert(ALICE_DEVICE, (ALICE, device.public().signing));
    bob.signers_fresh = true;
    (alice, bob)
}

#[test]
fn a_member_opens_presence_sealed_by_another() {
    let (alice, bob) = pair();
    let sealed = seal(&alice, br#"{"editing":"Plan"}"#, NOW).unwrap();
    let presence = open(&bob, &sealed, NOW + 1_000).unwrap();
    assert_eq!(presence.user_id, ALICE);
    assert_eq!(presence.device_id, ALICE_DEVICE);
    assert_eq!(presence.at_ms, NOW);
    assert_eq!(presence.state, br#"{"editing":"Plan"}"#);
}

#[test]
fn the_title_is_not_visible_and_short_states_look_alike() {
    let (alice, _) = pair();
    let a = seal(&alice, br#"{"editing":"Plan"}"#, NOW).unwrap();
    let b = seal(&alice, br#"{"editing":"A much longer secret title"}"#, NOW).unwrap();
    assert!(!a.windows(4).any(|w| w == b"Plan"));
    assert_eq!(a.len(), b.len());
}

#[test]
fn a_tampered_payload_is_refused() {
    let (alice, bob) = pair();
    let mut sealed = seal(&alice, b"{}", NOW).unwrap();
    let last = sealed.len() - 1;
    sealed[last] ^= 1;
    assert!(matches!(
        open(&bob, &sealed, NOW),
        Err(SyncError::Corrupt(_))
    ));
}

#[test]
fn presence_under_a_replaced_key_is_refused() {
    let (alice, bob) = pair();
    // A removed member keeps the old key, but the wiki moved on to a new one.
    let mut removed = WikiCrypto::new(WIKI, alice.key.clone(), 2);
    removed.signer = alice.signer.clone();
    let sealed = seal(&removed, b"{}", NOW).unwrap();
    assert!(matches!(
        open(&bob, &sealed, NOW),
        Err(SyncError::Corrupt(_))
    ));
}

#[test]
fn a_newer_key_asks_for_a_refresh() {
    let (alice, mut bob) = pair();
    let sealed = seal(&alice, b"{}", NOW).unwrap();
    bob.key_version = 2;
    assert!(matches!(open(&bob, &sealed, NOW), Err(SyncError::StaleKey)));
}

#[test]
fn an_unknown_device_asks_for_a_refresh_then_is_refused() {
    let (alice, mut bob) = pair();
    bob.signers.clear();
    bob.signers_fresh = false;
    let sealed = seal(&alice, b"{}", NOW).unwrap();
    assert!(matches!(open(&bob, &sealed, NOW), Err(SyncError::StaleKey)));
    bob.signers_fresh = true;
    assert!(matches!(
        open(&bob, &sealed, NOW),
        Err(SyncError::Corrupt(_))
    ));
}

#[test]
fn a_device_cannot_claim_another_members_presence() {
    let (alice, mut bob) = pair();
    // Mallory's device signs, but claims Alice's device id.
    let mut mallory = WikiCrypto::new(WIKI, alice.key.clone(), 3);
    mallory.signer = Some((ALICE_DEVICE, Arc::new(DeviceKeys::generate())));
    bob.signers_fresh = true;
    let sealed = seal(&mallory, b"{}", NOW).unwrap();
    assert!(matches!(
        open(&bob, &sealed, NOW),
        Err(SyncError::Corrupt(_))
    ));
}

#[test]
fn old_or_far_future_presence_is_refused() {
    let (alice, bob) = pair();
    let sealed = seal(&alice, b"{}", NOW).unwrap();
    assert!(open(&bob, &sealed, NOW + MAX_AGE_MS).is_ok());
    assert!(matches!(
        open(&bob, &sealed, NOW + MAX_AGE_MS + 1),
        Err(SyncError::Corrupt(_))
    ));
    assert!(matches!(
        open(&bob, &sealed, NOW - MAX_AGE_MS - 1),
        Err(SyncError::Corrupt(_))
    ));
}

#[test]
fn presence_for_another_wiki_is_refused() {
    let (alice, _) = pair();
    let sealed = seal(&alice, b"{}", NOW).unwrap();
    let mut other = WikiCrypto::new(Uuid::from_u128(43), alice.key.clone(), 3);
    other.signers.insert(
        ALICE_DEVICE,
        (ALICE, alice.signer.as_ref().unwrap().1.public().signing),
    );
    other.signers_fresh = true;
    assert!(matches!(
        open(&other, &sealed, NOW),
        Err(SyncError::Corrupt(_))
    ));
}
