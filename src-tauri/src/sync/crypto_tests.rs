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
    let unwrapped = member.unwrap_wiki_key(&wrapped).unwrap();
    assert_eq!(unwrapped.tiddler_key("t"), key.tiddler_key("t"));
    assert!(owner.unwrap_wiki_key(&wrapped).is_err());
}

fn owner_wraps(key: &WikiKey, member: &UserKeypair) -> Vec<u8> {
    wrap_wiki_key(&member.public_key(), key)
}

#[test]
fn kdf_params_serialize_for_the_server() {
    let backup = UserKeypair::generate().backup_with_recovery_key(&RecoveryKey::generate());
    let json = serde_json::to_value(&backup.kdf_params).unwrap();
    assert_eq!(json["alg"], "recovery-key-v1");
    let back: KdfParams = serde_json::from_value(json).unwrap();
    assert_eq!(back, backup.kdf_params);
}

#[test]
fn padded_length_hides_small_differences_and_stays_within_twelve_percent() {
    assert_eq!(padded_len(1), 256);
    assert_eq!(padded_len(200), 256);
    for len in [257, 1000, 4097, 65_537, 1 << 20, 10 << 20, 47 << 20] {
        let padded = padded_len(len);
        assert!(padded > len, "{len} needs room for the pad marker");
        assert!(padded as f64 <= len as f64 * 1.12 + 256.0, "{len} -> {padded}");
    }
    // Lengths in one bucket share a size.
    assert_eq!(padded_len(1_000_000), padded_len(1_010_000));
}

#[test]
fn changes_of_similar_size_seal_to_the_same_length() {
    let key = WikiKey::generate();
    let tk = key.tiddler_key("Note");
    let short = key.seal(&WIKI_A, &tk, b"x");
    let longer = key.seal(&WIKI_A, &tk, &[b'y'; 200]);
    assert_eq!(short.len(), longer.len());
}

#[test]
fn padded_payloads_round_trip_whatever_their_last_bytes() {
    let key = WikiKey::generate();
    let tk = key.tiddler_key("Note");
    for body in [&b""[..], b"}", b"a\x80", b"a\x00\x00", &[0x80; 255], &[7u8; 300]] {
        let payload = key.seal(&WIKI_A, &tk, body);
        assert_eq!(key.open(&WIKI_A, &tk, &payload).unwrap(), body);
        let object = "w/obj";
        let asset = key.seal_asset(&WIKI_A, object, body);
        assert_eq!(key.open_asset(&WIKI_A, object, &asset).unwrap(), body);
    }
}

#[test]
fn a_recovery_key_reads_as_eight_groups_and_parses_back() {
    let key = RecoveryKey::generate();
    let shown = key.to_string();
    let groups: Vec<&str> = shown.split('-').collect();
    assert_eq!(groups.len(), 8, "{shown}");
    assert!(groups.iter().all(|g| g.len() == 4
        && g.chars().all(|c| "0123456789ABCDEFGHJKMNPQRSTVWXYZ".contains(c))));
    assert_eq!(RecoveryKey::parse(&shown).unwrap(), key);
    assert_ne!(RecoveryKey::generate(), key);
}

#[test]
fn a_recovery_key_tolerates_case_spacing_and_lookalike_letters() {
    let key = RecoveryKey::generate();
    let shown = key.to_string();
    let sloppy = shown.to_lowercase().replace('-', " ").replace('0', "o").replace('1', "l");
    assert_eq!(RecoveryKey::parse(&sloppy).unwrap(), key);
}

#[test]
fn a_mistyped_recovery_key_is_caught_by_its_checksum() {
    let shown = RecoveryKey::generate().to_string();
    let mut chars: Vec<char> = shown.chars().collect();
    chars[0] = if chars[0] == 'A' { 'B' } else { 'A' };
    let typo: String = chars.into_iter().collect();
    assert!(RecoveryKey::parse(&typo).is_err());
    assert!(RecoveryKey::parse(&shown[..shown.len() - 5]).is_err(), "too short");
}

#[test]
fn a_recovery_key_backup_restores_with_that_key_only() {
    let user = UserKeypair::generate();
    let key = RecoveryKey::generate();
    let backup = user.backup_with_recovery_key(&key);
    assert_eq!(backup.kdf_params.alg, "recovery-key-v1");
    let restored = UserKeypair::restore(&key.to_string(), &backup).unwrap();
    assert_eq!(restored.public_key(), user.public_key());
    let other = RecoveryKey::generate().to_string();
    assert!(UserKeypair::restore(&other, &backup).is_err());
    assert!(UserKeypair::restore("not a key", &backup).is_err());
}

#[test]
fn a_backup_holds_any_secret_and_opens_only_with_its_recovery_key() {
    let key = RecoveryKey::generate();
    let backup = seal_backup(&key, b"identity and recovery device secrets");
    assert_eq!(open_backup(&key.to_string(), &backup).unwrap(), b"identity and recovery device secrets");
    assert!(open_backup(&RecoveryKey::generate().to_string(), &backup).is_err());
}
