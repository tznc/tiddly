use tempfile::tempdir;

use super::engine::SyncError;
use super::identity::{DeviceKeys, IdentityKey};
use super::session::*;

#[test]
fn file_secret_store_round_trips_and_is_owner_only() {
    let dir = tempdir().unwrap();
    let secrets = FileSecretStore::new(dir.path().join("secrets"));
    assert_eq!(secrets.get("k").unwrap(), None);
    secrets.set("k", b"value").unwrap();
    assert_eq!(secrets.get("k").unwrap().as_deref(), Some(&b"value"[..]));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(dir.path().join("secrets/k"))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o777, 0o600);
    }
    assert!(secrets.set("../escape", b"x").is_err());
}

#[test]
fn signed_out_session_has_no_remote() {
    let session = SyncSession::default();
    assert_eq!(session.remote().err(), Some(SyncError::Unauthorized));
}

#[test]
fn device_keys_load_from_the_secret_store_for_the_signed_in_user() {
    let dir = tempdir().unwrap();
    let secrets = FileSecretStore::new(dir.path().to_path_buf());
    let user = uuid::Uuid::from_u128(1);
    let mut session = SyncSession::default();
    session.set_auth(Some(Auth::new(
        "http://localhost",
        "anon",
        &fake_token(user),
    )));
    assert_eq!(
        session.local_keys(&secrets).err(),
        Some(SyncError::KeysMissing)
    );

    let keys = local_keys();
    let (identity, device) = (keys.identity.public(), keys.device.public());
    store_local_keys(&secrets, user, &keys).unwrap();
    let loaded = session.local_keys(&secrets).unwrap();
    assert_eq!(loaded.identity.public(), identity);
    assert_eq!(loaded.device.public(), device);
    assert_eq!(loaded.device_id, keys.device_id);

    // Another user signing in does not see the first user's keys.
    session.set_auth(Some(Auth::new(
        "http://localhost",
        "anon",
        &fake_token(uuid::Uuid::from_u128(2)),
    )));
    assert_eq!(
        session.local_keys(&secrets).err(),
        Some(SyncError::KeysMissing)
    );
}

fn local_keys() -> LocalKeys {
    LocalKeys {
        identity: IdentityKey::generate(),
        device_id: uuid::Uuid::new_v4(),
        device: DeviceKeys::generate(),
    }
}

/// An unsigned JWT carrying only `sub`; the client only reads claims.
fn fake_token(user: uuid::Uuid) -> String {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
    let claims = URL_SAFE_NO_PAD.encode(format!(r#"{{"sub":"{user}"}}"#));
    format!("e30.{claims}.sig")
}

#[test]
fn signing_out_wipes_the_secret_key_from_this_device() {
    let dir = tempdir().unwrap();
    let secrets = FileSecretStore::new(dir.path().to_path_buf());
    let user = uuid::Uuid::from_u128(1);
    store_local_keys(&secrets, user, &local_keys()).unwrap();
    let mut session = SyncSession::default();
    session.set_auth(Some(Auth::new(
        "http://localhost",
        "anon",
        &fake_token(user),
    )));
    assert!(session.local_keys(&secrets).is_ok());

    session.sign_out(&secrets).unwrap();
    assert_eq!(session.remote().err(), Some(SyncError::Unauthorized));
    assert_eq!(
        std::fs::read_dir(dir.path()).unwrap().count(),
        0,
        "no key file is left"
    );

    session.set_auth(Some(Auth::new(
        "http://localhost",
        "anon",
        &fake_token(user),
    )));
    assert_eq!(
        session.local_keys(&secrets).err(),
        Some(SyncError::KeysMissing)
    );
}

#[test]
fn signing_out_after_the_session_lapsed_still_wipes_the_key() {
    let dir = tempdir().unwrap();
    let secrets = FileSecretStore::new(dir.path().to_path_buf());
    let user = uuid::Uuid::from_u128(1);
    store_local_keys(&secrets, user, &local_keys()).unwrap();
    let mut session = SyncSession::default();
    session.set_auth(Some(Auth::new(
        "http://localhost",
        "anon",
        &fake_token(user),
    )));
    // A failed token refresh signs the client out before the user clicks Sign out.
    session.set_auth(None);

    session.sign_out(&secrets).unwrap();
    assert_eq!(
        std::fs::read_dir(dir.path()).unwrap().count(),
        0,
        "no key file is left"
    );
}

#[test]
fn wiki_slug_candidates_follow_the_name_then_number() {
    let slugs: Vec<String> = super::session::wiki_slug_candidates("My Thesis!")
        .take(3)
        .collect();
    assert_eq!(slugs, ["my-thesis", "my-thesis-2", "my-thesis-3"]);
    assert_eq!(
        super::session::wiki_slug_candidates("???").next().unwrap(),
        "wiki"
    );
    let long = super::session::wiki_slug_candidates(&"a".repeat(100))
        .nth(1)
        .unwrap();
    assert!(long.len() <= 64 && long.ends_with("-2"), "{long}");
}

#[test]
fn wiki_metadata_is_json_with_the_name() {
    assert_eq!(
        super::session::wiki_metadata_json("Thesis"),
        br#"{"name":"Thesis"}"#.to_vec()
    );
}
