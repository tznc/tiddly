use uuid::Uuid;

use super::crypto::WikiKey;
use super::identity::*;

const WIKI: [u8; 16] = [9; 16];
const USER: Uuid = Uuid::from_u128(1);
const DEVICE: Uuid = Uuid::from_u128(2);

#[test]
fn an_identity_signs_and_only_its_public_key_verifies() {
    let identity = IdentityKey::generate();
    let signature = identity.sign(b"tiddly/test", b"hello");
    verify(&identity.public(), b"tiddly/test", b"hello", &signature).unwrap();
    assert!(verify(&identity.public(), b"tiddly/test", b"hellO", &signature).is_err());
    assert!(
        verify(&identity.public(), b"tiddly/other", b"hello", &signature).is_err(),
        "domain"
    );
    assert!(verify(
        &IdentityKey::generate().public(),
        b"tiddly/test",
        b"hello",
        &signature
    )
    .is_err());
    let restored = IdentityKey::from_secret(identity.secret());
    assert_eq!(restored.public(), identity.public());
}

#[test]
fn device_keys_survive_export_and_import() {
    let device = DeviceKeys::generate();
    let restored = DeviceKeys::from_secret(&device.secret()).unwrap();
    assert_eq!(restored.public(), device.public());
    assert_eq!(device.public().kem.len(), KEM_PUBLIC_LEN);
    assert!(DeviceKeys::from_secret(&[0u8; 5]).is_err());
}

#[test]
fn a_device_certificate_verifies_only_for_its_identity_and_fields() {
    let identity = IdentityKey::generate();
    let device = DeviceKeys::generate();
    let cert = identity.certify(USER, DEVICE, &device.public());
    cert.verify(&identity.public()).unwrap();
    assert!(
        cert.verify(&IdentityKey::generate().public()).is_err(),
        "another identity"
    );

    let mut moved = cert.clone();
    moved.device_id = Uuid::from_u128(3);
    assert!(
        moved.verify(&identity.public()).is_err(),
        "another device id"
    );
    let mut stolen = cert.clone();
    stolen.user_id = Uuid::from_u128(4);
    assert!(stolen.verify(&identity.public()).is_err(), "another user");
    let mut swapped = cert.clone();
    swapped.public.kem = DeviceKeys::generate().public().kem;
    assert!(
        swapped.verify(&identity.public()).is_err(),
        "a substituted KEM key"
    );
}

#[test]
fn a_wiki_key_wraps_to_a_device_with_both_x25519_and_ml_kem() {
    let device = DeviceKeys::generate();
    let key = WikiKey::generate();
    let wrapped = wrap_for_device(&device.public(), &WIKI, 3, &key).unwrap();
    let opened = device.unwrap(&wrapped, &WIKI, 3).unwrap();
    assert_eq!(opened.tiddler_key("Note"), key.tiddler_key("Note"));
    assert_ne!(
        wrapped,
        wrap_for_device(&device.public(), &WIKI, 3, &key).unwrap(),
        "fresh randomness"
    );
    assert!(
        DeviceKeys::generate().unwrap(&wrapped, &WIKI, 3).is_err(),
        "another device"
    );
}

#[test]
fn a_wrapped_key_is_bound_to_its_wiki_and_version() {
    let device = DeviceKeys::generate();
    let wrapped = wrap_for_device(&device.public(), &WIKI, 3, &WikiKey::generate()).unwrap();
    assert!(
        device.unwrap(&wrapped, &[8; 16], 3).is_err(),
        "another wiki"
    );
    assert!(
        device.unwrap(&wrapped, &WIKI, 2).is_err(),
        "a relabelled version"
    );
}

#[test]
fn tampering_with_either_key_exchange_is_detected() {
    let device = DeviceKeys::generate();
    let wrapped = wrap_for_device(&device.public(), &WIKI, 1, &WikiKey::generate()).unwrap();
    for at in [1, 40, 33 + KEM_CIPHERTEXT_LEN - 1, wrapped.len() - 1] {
        let mut bad = wrapped.clone();
        bad[at] ^= 1;
        assert!(device.unwrap(&bad, &WIKI, 1).is_err(), "byte {at}");
    }
    assert!(
        device.unwrap(&wrapped[..100], &WIKI, 1).is_err(),
        "truncated"
    );
}

#[test]
fn a_link_code_reads_as_three_groups_and_parses_back() {
    let code = LinkCode::generate();
    let shown = code.to_string();
    assert_eq!(shown.len(), 14, "{shown}");
    assert_eq!(shown.split('-').count(), 3);
    assert_eq!(
        LinkCode::parse(&shown.to_lowercase().replace('-', " ")).unwrap(),
        code
    );
    assert!(LinkCode::parse("ABCD").is_err());
}

#[test]
fn a_link_mac_binds_the_code_and_every_field() {
    let code = LinkCode::generate();
    let mac = code.mac(b"request", &[b"id", b"keys"]);
    assert!(code.verify(b"request", &[b"id", b"keys"], &mac));
    assert!(
        !code.verify(b"request", &[b"id", b"other keys"], &mac),
        "swapped keys"
    );
    assert!(
        !code.verify(b"response", &[b"id", b"keys"], &mac),
        "another purpose"
    );
    assert!(
        !LinkCode::generate().verify(b"request", &[b"id", b"keys"], &mac),
        "another code"
    );
    assert!(
        !code.verify(b"request", &[b"idk", b"eys"], &mac),
        "field boundaries count"
    );
}

#[test]
fn a_secret_seals_to_a_device_for_one_purpose() {
    let device = DeviceKeys::generate();
    let sealed = seal_to_device(
        &device.public(),
        b"tiddly/test",
        b"context",
        b"identity secret",
    )
    .unwrap();
    assert_eq!(
        device
            .open_sealed(b"tiddly/test", b"context", &sealed)
            .unwrap(),
        b"identity secret"
    );
    assert!(
        device
            .open_sealed(b"tiddly/other", b"context", &sealed)
            .is_err(),
        "another purpose"
    );
    assert!(
        device
            .open_sealed(b"tiddly/test", b"other", &sealed)
            .is_err(),
        "another context"
    );
    assert!(DeviceKeys::generate()
        .open_sealed(b"tiddly/test", b"context", &sealed)
        .is_err());
}

#[test]
fn a_safety_number_is_the_same_on_both_sides_and_reads_as_twelve_groups() {
    let (alice, bob) = (
        IdentityKey::generate().public(),
        IdentityKey::generate().public(),
    );
    let (a, b) = (Uuid::from_u128(10), Uuid::from_u128(11));
    let number = safety_number((a, &alice), (b, &bob));
    assert_eq!(number, safety_number((b, &bob), (a, &alice)));
    let groups: Vec<&str> = number.split(' ').collect();
    assert_eq!(groups.len(), 12, "{number}");
    assert!(groups
        .iter()
        .all(|g| g.len() == 5 && g.chars().all(|c| c.is_ascii_digit())));
}

#[test]
fn a_safety_number_changes_with_either_identity_or_account() {
    let (alice, bob) = (
        IdentityKey::generate().public(),
        IdentityKey::generate().public(),
    );
    let (a, b) = (Uuid::from_u128(10), Uuid::from_u128(11));
    let number = safety_number((a, &alice), (b, &bob));
    assert_ne!(
        number,
        safety_number((a, &alice), (b, &IdentityKey::generate().public()))
    );
    assert_ne!(
        number,
        safety_number((a, &alice), (Uuid::from_u128(12), &bob))
    );
}

#[test]
fn an_identity_is_remembered_on_first_use_and_a_change_is_flagged() {
    let (first, other) = ([1u8; 32], [2u8; 32]);
    assert_eq!(check_pin(None, &first), Pin::FirstUse);
    assert_eq!(check_pin(Some(&first), &first), Pin::Same);
    assert_eq!(check_pin(Some(&first), &other), Pin::Changed);
}
