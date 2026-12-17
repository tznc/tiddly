use super::crypto::*;

const WIKI_A: [u8; 16] = [1; 16];
const WIKI_B: [u8; 16] = [2; 16];

#[test]
fn tiddler_key_is_deterministic_per_wiki_key_and_title() {
    let key = WikiKey::generate();
    assert_eq!(key.tiddler_key("Note"), key.tiddler_key("Note"));
    assert_ne!(key.tiddler_key("Note"), key.tiddler_key("note"));
    assert_ne!(
        key.tiddler_key("Note"),
        WikiKey::generate().tiddler_key("Note")
    );
}

#[test]
fn seal_then_open_round_trips() {
    let key = WikiKey::generate();
    let tk = key.tiddler_key("Note");
    let payload = key.seal(&WIKI_A, &tk, b"hello");
    assert_ne!(&payload[NONCE_LEN..], b"hello");
    assert_eq!(key.open(&WIKI_A, &tk, &payload).unwrap(), b"hello");
}

#[test]
fn seal_uses_a_fresh_nonce_each_time() {
    let key = WikiKey::generate();
    let tk = key.tiddler_key("Note");
    assert_ne!(key.seal(&WIKI_A, &tk, b"x"), key.seal(&WIKI_A, &tk, b"x"));
}

#[test]
fn open_rejects_payload_moved_to_another_tiddler_or_wiki() {
    let key = WikiKey::generate();
    let payload = key.seal(&WIKI_A, &key.tiddler_key("Note"), b"hello");
    assert!(key
        .open(&WIKI_A, &key.tiddler_key("Other"), &payload)
        .is_err());
    assert!(key
        .open(&WIKI_B, &key.tiddler_key("Note"), &payload)
        .is_err());
}

#[test]
fn open_rejects_wrong_key_and_tampering() {
    let key = WikiKey::generate();
    let tk = key.tiddler_key("Note");
    let mut payload = key.seal(&WIKI_A, &tk, b"hello");
    assert!(WikiKey::generate().open(&WIKI_A, &tk, &payload).is_err());
    let last = payload.len() - 1;
    payload[last] ^= 1;
    assert!(key.open(&WIKI_A, &tk, &payload).is_err());
    assert!(key.open(&WIKI_A, &tk, &[0u8; 3]).is_err());
}

#[test]
fn wiki_key_wraps_for_a_member_and_only_they_can_unwrap() {
    let owner = UserKeypair::generate();
    let member = UserKeypair::generate();
    let key = WikiKey::generate();
    let wrapped = owner_wraps(&key, &member);
    let unwrapped = member.unwrap_wiki_key_for(&wrapped, &WIKI_A, 1).unwrap();
    assert_eq!(unwrapped.tiddler_key("t"), key.tiddler_key("t"));
    assert!(owner.unwrap_wiki_key_for(&wrapped, &WIKI_A, 1).is_err());
}

fn owner_wraps(key: &WikiKey, member: &UserKeypair) -> Vec<u8> {
    wrap_wiki_key(&member.public_key(), key)
}

#[test]
fn keypair_backup_restores_with_the_right_passphrase_only() {
    let user = UserKeypair::generate();
    let backup = user
        .backup("correct horse", KdfParams::for_tests())
        .unwrap();
    let restored = UserKeypair::restore("correct horse", &backup).unwrap();
    assert_eq!(restored.public_key(), user.public_key());
    assert!(UserKeypair::restore("wrong", &backup).is_err());
}

#[test]
fn kdf_params_serialize_for_the_server() {
    let params = KdfParams::for_tests();
    let json = serde_json::to_value(&params).unwrap();
    assert_eq!(json["alg"], "argon2id");
    let back: KdfParams = serde_json::from_value(json).unwrap();
    assert_eq!(back, params);
}

#[test]
fn a_rotated_key_recovers_the_previous_key() {
    let old = WikiKey::generate();
    let new = WikiKey::generate();
    let sealed = new.seal_previous(&WIKI_A, 2, 7, &old);
    let opened = new.open_previous(&WIKI_A, 2, 7, &sealed).unwrap();
    assert_eq!(opened.tiddler_key("Note"), old.tiddler_key("Note"));
    let payload = old.seal(&WIKI_A, &old.tiddler_key("Note"), b"hello");
    assert_eq!(opened.open(&WIKI_A, &old.tiddler_key("Note"), &payload).unwrap(), b"hello");
}

#[test]
fn a_sealed_previous_key_is_bound_to_its_wiki_version_and_key() {
    let old = WikiKey::generate();
    let new = WikiKey::generate();
    let sealed = new.seal_previous(&WIKI_A, 2, 7, &old);
    assert!(new.open_previous(&WIKI_B, 2, 7, &sealed).is_err(), "another wiki");
    assert!(new.open_previous(&WIKI_A, 3, 7, &sealed).is_err(), "another version");
    assert!(new.open_previous(&WIKI_A, 2, 9, &sealed).is_err(), "a moved rotation point");
    assert!(old.open_previous(&WIKI_A, 2, 7, &sealed).is_err(), "the old key itself");
    assert!(WikiKey::generate().open_previous(&WIKI_A, 2, 7, &sealed).is_err());
}

#[test]
fn a_sealed_previous_key_cannot_pass_as_a_change_payload() {
    let old = WikiKey::generate();
    let new = WikiKey::generate();
    let sealed = new.seal_previous(&WIKI_A, 2, 7, &old);
    let tk = [0u8; KEY_LEN];
    assert!(new.open(&WIKI_A, &tk, &sealed).is_err());
}

#[test]
fn a_wrapped_key_is_bound_to_its_wiki_and_version() {
    let member = UserKeypair::generate();
    let key = WikiKey::generate();
    let wrapped = wrap_wiki_key_for(&member.public_key(), &WIKI_A, 3, &key);
    let opened = member.unwrap_wiki_key_for(&wrapped, &WIKI_A, 3).unwrap();
    assert_eq!(opened.tiddler_key("Note"), key.tiddler_key("Note"));
    assert!(member.unwrap_wiki_key_for(&wrapped, &WIKI_B, 3).is_err(), "another wiki");
    assert!(member.unwrap_wiki_key_for(&wrapped, &WIKI_A, 2).is_err(), "a relabelled version");
}

#[test]
fn an_unbound_wrapped_key_is_accepted_only_as_version_one() {
    let member = UserKeypair::generate();
    let wrapped = wrap_wiki_key(&member.public_key(), &WikiKey::generate());
    assert!(member.unwrap_wiki_key_for(&wrapped, &WIKI_A, 1).is_ok());
    assert!(member.unwrap_wiki_key_for(&wrapped, &WIKI_A, 2).is_err());
}
