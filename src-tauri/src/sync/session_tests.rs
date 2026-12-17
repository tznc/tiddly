use tempfile::tempdir;

use super::crypto::UserKeypair;
use super::engine::SyncError;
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
fn user_keys_load_from_the_secret_store_for_the_signed_in_user() {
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
        session.user_keys(&secrets).err(),
        Some(SyncError::KeysMissing)
    );

    let keys = UserKeypair::generate();
    store_user_keys(&secrets, user, &keys).unwrap();
    assert_eq!(
        session.user_keys(&secrets).unwrap().public_key(),
        keys.public_key()
    );

    // Another user signing in does not see the first user's keys.
    session.set_auth(Some(Auth::new(
        "http://localhost",
        "anon",
        &fake_token(uuid::Uuid::from_u128(2)),
    )));
    assert_eq!(
        session.user_keys(&secrets).err(),
        Some(SyncError::KeysMissing)
    );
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
    store_user_keys(&secrets, user, &UserKeypair::generate()).unwrap();
    let mut session = SyncSession::default();
    session.set_auth(Some(Auth::new("http://localhost", "anon", &fake_token(user))));
    assert!(session.user_keys(&secrets).is_ok());

    session.sign_out(&secrets).unwrap();
    assert_eq!(session.remote().err(), Some(SyncError::Unauthorized));
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0, "no key file is left");

    session.set_auth(Some(Auth::new("http://localhost", "anon", &fake_token(user))));
    assert_eq!(session.user_keys(&secrets).err(), Some(SyncError::KeysMissing));
}

#[test]
fn signing_out_after_the_session_lapsed_still_wipes_the_key() {
    let dir = tempdir().unwrap();
    let secrets = FileSecretStore::new(dir.path().to_path_buf());
    let user = uuid::Uuid::from_u128(1);
    store_user_keys(&secrets, user, &UserKeypair::generate()).unwrap();
    let mut session = SyncSession::default();
    session.set_auth(Some(Auth::new("http://localhost", "anon", &fake_token(user))));
    // A failed token refresh signs the client out before the user clicks Sign out.
    session.set_auth(None);

    session.sign_out(&secrets).unwrap();
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0, "no key file is left");
}
