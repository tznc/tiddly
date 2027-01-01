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

/// A server with one wiki of this account whose replies the test sets. Returns its URL and the bodies of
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
            // A stale-key reply is an error, sent once.
            let stale = reply.contains("40001");
            if stale {
                replies.lock().unwrap().retain(|(_, r)| *r != reply);
            }
            let status = if stale { "409 Conflict" } else { "200 OK" };
            write!(
                stream,
                "HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{reply}",
                reply.len()
            )
            .unwrap();
        }
    });
    (url, added)
}

/// An owner with one accepted invite, from `friend` with identity `[1; 32]`.
struct Invited {
    _dir: tempfile::TempDir,
    secrets: FileSecretStore,
    session: SyncSession,
    friend: uuid::Uuid,
    wiki: uuid::Uuid,
    replies: Arc<Mutex<Vec<(String, String)>>>,
    added: Arc<Mutex<Vec<String>>>,
}

fn identity_reply(user: uuid::Uuid, key: &[u8; 32]) -> (String, String) {
    (
        format!("account_identities?select=identity_key&user_id=eq.{user}"),
        json!([{ "identity_key": bytea(key) }]).to_string(),
    )
}

fn invited() -> Invited {
    let dir = tempdir().unwrap();
    let secrets = FileSecretStore::new(dir.path().to_path_buf());
    let [me, friend, wiki] = [1, 2, 3].map(uuid::Uuid::from_u128);
    let keys = local_keys();
    let wrap = wrap_for_device(
        &keys.device.public(),
        wiki.as_bytes(),
        1,
        &WikiKey::generate(),
    )
    .unwrap();
    let replies = Arc::new(Mutex::new(vec![
        identity_reply(friend, &[1; 32]),
        (
            "wiki_invites?".into(),
            json!([{ "accepted_by": friend, "role": "editor" }]).to_string(),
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
    ]));
    let (url, added) = invite_server(replies.clone());
    let mut session = SyncSession::default();
    session.set_auth(Some(Auth::new(&url, "anon", &fake_token(me))));
    store_local_keys(&secrets, me, &keys).unwrap();
    Invited {
        _dir: dir,
        secrets,
        session,
        friend,
        wiki,
        replies,
        added,
    }
}

#[test]
fn confirming_adds_that_account_after_one_retry_on_a_stale_key() {
    let mut t = invited();
    let shown = t.session.safety_number(&t.secrets, t.friend).unwrap();
    let stale = ("rpc/add_wiki_member".into(), r#"{"code":"40001"}"#.into());
    t.replies.lock().unwrap().push(stale);

    let moved = t
        .session
        .add_accepted_member(&t.secrets, t.wiki, t.friend, "editor", &shown);

    assert_eq!(moved, Ok(None));
    let added = t.added.lock().unwrap();
    assert_eq!(added.len(), 2);
    assert!(added[1].contains(&t.friend.to_string()));
}

#[test]
fn nothing_the_owner_did_not_see_is_added() {
    let mut t = invited();
    let shown = t.session.safety_number(&t.secrets, t.friend).unwrap();
    let add = |t: &mut Invited, role: &str| {
        t.session
            .add_accepted_member(&t.secrets, t.wiki, t.friend, role, &shown)
    };
    t.replies.lock().unwrap()[0] = identity_reply(t.friend, &[9; 32]);
    assert!(add(&mut t, "editor")
        .unwrap()
        .is_some_and(|now| now != shown));
    for (seen, invites) in [
        (
            "viewer",
            json!([{ "accepted_by": t.friend, "role": "editor" }]),
        ),
        (
            "owner",
            json!([{ "accepted_by": t.friend, "role": "owner" }]),
        ),
        ("editor", json!([])),
    ] {
        t.replies.lock().unwrap()[1].1 = invites.to_string();
        let refused = add(&mut t, seen);
        assert!(matches!(refused, Err(SyncError::Local(_))), "{refused:?}");
    }
    assert!(t.added.lock().unwrap().is_empty());
    assert_eq!(
        t.session.trusted_identity(&t.secrets, t.friend),
        Ok([9; 32])
    );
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
    assert!(!session.safety_check(&secrets, friend).unwrap().1);
    replies.lock().unwrap()[0] = identity(&[9; 32]);
    assert!(session.safety_check(&secrets, friend).unwrap().1);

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
