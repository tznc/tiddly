use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

use serde_json::json;
use tempfile::tempdir;

use super::crypto::WikiKey;
use super::engine::SyncError;
use super::identity::{wrap_for_device, DeviceKeys, IdentityKey};
use super::keylog::leaf;
use super::session::*;
use super::supabase::bytea;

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

/// A server with one wiki of this account and two accepted invites; the first
/// invitee's identity can be swapped. Returns its URL and the bodies of
/// `add_wiki_member`.
fn invite_server(replies: Arc<Mutex<Vec<(String, String)>>>) -> (String, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let added = Arc::new(Mutex::new(Vec::new()));
    let log = added.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let mut stream = stream.unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let (mut request, mut length) = (String::new(), 0);
            reader.read_line(&mut request).unwrap();
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                if let Some((name, value)) = line.split_once(':') {
                    if name.eq_ignore_ascii_case("content-length") {
                        length = value.trim().parse().unwrap();
                    }
                }
                if line.trim().is_empty() {
                    break;
                }
            }
            let mut body = vec![0; length];
            reader.read_exact(&mut body).unwrap();
            if request.contains("rpc/add_wiki_member") {
                log.lock().unwrap().push(String::from_utf8(body).unwrap());
            }
            let reply = replies
                .lock()
                .unwrap()
                .iter()
                .find(|(part, _)| request.contains(part))
                .map_or_else(|| "[]".to_string(), |(_, reply)| reply.clone());
            write!(
                stream,
                "HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{reply}",
                reply.len()
            )
            .unwrap();
        }
    });
    (url, added)
}

#[test]
fn a_changed_safety_number_holds_back_only_that_invitee() {
    let dir = tempdir().unwrap();
    let secrets = FileSecretStore::new(dir.path().to_path_buf());
    let [me, changed, other, wiki] = [1, 2, 3, 4].map(uuid::Uuid::from_u128);
    let keys = local_keys();
    let wrap = wrap_for_device(
        &keys.device.public(),
        wiki.as_bytes(),
        1,
        &WikiKey::generate(),
    )
    .unwrap();
    let identity = |user: uuid::Uuid, key: &[u8; 32]| {
        (
            format!("account_identities?select=identity_key&user_id=eq.{user}"),
            json!([{ "identity_key": bytea(key) }]).to_string(),
        )
    };
    let replies = Arc::new(Mutex::new(vec![
        (
            "wiki_invites?".into(),
            json!([
                { "accepted_by": changed, "role": "editor" },
                { "accepted_by": other, "role": "viewer" },
            ])
            .to_string(),
        ),
        (
            "wiki_device_keys?".into(),
            json!([{ "wrapped_key": bytea(&wrap), "key_version": 1 }]).to_string(),
        ),
        (
            "key_log?".into(),
            json!([{
                "seq": 1,
                "user_id": me,
                "leaf": bytea(&leaf(me, &keys.identity.public(), &[])),
            }])
            .to_string(),
        ),
        identity(changed, &[1; 32]),
        identity(other, &[2; 32]),
    ]));
    let (url, added) = invite_server(replies.clone());
    let mut session = SyncSession::default();
    session.set_auth(Some(Auth::new(&url, "anon", &fake_token(me))));
    store_local_keys(&secrets, me, &keys).unwrap();
    session.trusted_identity(&secrets, changed).unwrap();
    replies.lock().unwrap()[3] = identity(changed, &[9; 32]);

    let shared = session.add_accepted_members(&secrets, wiki).unwrap();

    assert_eq!((shared.added, shared.changed), (1, vec![changed]));
    let added = added.lock().unwrap();
    assert_eq!(added.len(), 1);
    assert!(added[0].contains(&other.to_string()));
}

#[test]
fn verifying_pins_only_the_identity_whose_number_was_shown() {
    let dir = tempdir().unwrap();
    let secrets = FileSecretStore::new(dir.path().to_path_buf());
    let [me, friend] = [1, 2].map(uuid::Uuid::from_u128);
    let identity = |key: &[u8; 32]| {
        (
            "account_identities?".to_string(),
            json!([{ "identity_key": bytea(key) }]).to_string(),
        )
    };
    let replies = Arc::new(Mutex::new(vec![identity(&[1; 32])]));
    let (url, _) = invite_server(replies.clone());
    let mut session = SyncSession::default();
    session.set_auth(Some(Auth::new(&url, "anon", &fake_token(me))));
    store_local_keys(&secrets, me, &local_keys()).unwrap();
    session.trusted_identity(&secrets, friend).unwrap();
    let shown = session.safety_number(&secrets, friend).unwrap();
    replies.lock().unwrap()[0] = identity(&[9; 32]);

    let now = session.confirm_identity(&secrets, friend, &shown).unwrap();

    let now = now.expect("the key changed after its number was shown");
    assert_ne!(now, shown);
    assert_eq!(
        session.trusted_identity(&secrets, friend),
        Err(SyncError::IdentityChanged(friend))
    );
    assert_eq!(session.confirm_identity(&secrets, friend, &now), Ok(None));
    assert_eq!(session.trusted_identity(&secrets, friend), Ok([9; 32]));
}

#[test]
fn an_invitee_who_fails_or_is_a_member_does_not_stop_the_others() {
    let dir = tempdir().unwrap();
    let secrets = FileSecretStore::new(dir.path().to_path_buf());
    let [me, member, broken, other, wiki] = [1, 2, 3, 4, 5].map(uuid::Uuid::from_u128);
    let keys = local_keys();
    let wrap = wrap_for_device(
        &keys.device.public(),
        wiki.as_bytes(),
        1,
        &WikiKey::generate(),
    )
    .unwrap();
    let replies = Arc::new(Mutex::new(vec![
        (
            "wiki_invites?".into(),
            json!([
                { "accepted_by": member, "role": "viewer" },
                { "accepted_by": broken, "role": "editor" },
                { "accepted_by": other, "role": "viewer" },
            ])
            .to_string(),
        ),
        (
            "wiki_members?".into(),
            json!([{ "user_id": me }, { "user_id": member }]).to_string(),
        ),
        (
            "wiki_device_keys?".into(),
            json!([{ "wrapped_key": bytea(&wrap), "key_version": 1 }]).to_string(),
        ),
        (
            "key_log?".into(),
            json!([
                { "seq": 1, "user_id": me, "leaf": bytea(&leaf(me, &keys.identity.public(), &[])) },
                { "seq": 2, "user_id": member, "leaf": bytea(&leaf(member, &[1; 32], &[])) },
            ])
            .to_string(),
        ),
        (
            format!("account_identities?select=identity_key&user_id=eq.{member}"),
            json!([{ "identity_key": bytea(&[1; 32]) }]).to_string(),
        ),
        (
            format!("account_identities?select=identity_key&user_id=eq.{other}"),
            json!([{ "identity_key": bytea(&[2; 32]) }]).to_string(),
        ),
    ]));
    let (url, added) = invite_server(replies);
    let mut session = SyncSession::default();
    session.set_auth(Some(Auth::new(&url, "anon", &fake_token(me))));
    store_local_keys(&secrets, me, &keys).unwrap();

    let shared = session.add_accepted_members(&secrets, wiki).unwrap();

    assert_eq!(shared.added, 1);
    let failed: Vec<_> = shared.failed.iter().map(|f| f.user_id).collect();
    assert_eq!(failed, [broken]);
    let added = added.lock().unwrap();
    assert_eq!(added.len(), 1);
    assert!(added[0].contains(&other.to_string()));
}
