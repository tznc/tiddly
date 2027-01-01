use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

use serde_json::json;
use tempfile::tempdir;

use super::crypto::WikiKey;
use super::engine::SyncError;
use super::identity::{wrap_for_device, DeviceKeys, IdentityKey, LinkCode};
use super::keylog::leaf;
use super::members::{self, Member};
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

/// A server with one wiki of this account whose replies the test sets; a `once:` reply is sent once.
/// Returns its URL and the bodies of the calls that write wiki members or keys.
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
            if request.contains("rpc/add_") || request.contains("_wiki_") {
                log.lock().unwrap().push(String::from_utf8(body).unwrap());
            }
            let reply = {
                let mut replies = replies.lock().unwrap();
                let found = replies.iter().position(|(part, _)| {
                    request.contains(part.strip_prefix("once:").unwrap_or(part))
                });
                match found {
                    Some(at) if replies[at].0.starts_with("once:") => replies.remove(at).1,
                    Some(at) => replies[at].1.clone(),
                    None => "[]".to_string(),
                }
            };
            // A reply with an error code is an error; a stale-key one is sent once.
            let failed = reply.contains(r#""code":"#);
            let stale = reply.contains("40001");
            if stale {
                replies.lock().unwrap().retain(|(_, r)| *r != reply);
            }
            let status = if failed { "409 Conflict" } else { "200 OK" };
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

#[test]
fn the_owner_adds_only_what_they_saw_after_one_retry_on_a_stale_key() {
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
    let identity = |user: uuid::Uuid, key: &[u8; 32]| {
        (
            format!("account_identities?select=identity_key&user_id=eq.{user}"),
            json!([{ "identity_key": bytea(key) }]).to_string(),
        )
    };
    let invite = |by, role| json!([{ "accepted_by": by, "role": role }]).to_string();
    let replies = Arc::new(Mutex::new(vec![
        ("wiki_invites?".into(), invite(friend, "editor")),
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
        identity(friend, &[1; 32]),
        (ROWS.into(), json!([{ "user_id": me }]).to_string()),
        (LIST.into(), list_of_one(wiki, me, &keys)),
    ]));
    let (url, added) = invite_server(replies.clone());
    let mut session = SyncSession::default();
    session.set_auth(Some(Auth::new(&url, "anon", &fake_token(me))));
    store_local_keys(&secrets, me, &keys).unwrap();
    session.trusted_identity(&secrets, friend).unwrap();
    let shown = session.safety_number(&secrets, friend).unwrap();
    let mut add =
        |role: &str, shown: &str| session.add_accepted_member(&secrets, wiki, friend, role, shown);
    for (seen, by, now) in [
        ("viewer", friend, "editor"),
        ("owner", friend, "owner"),
        ("editor", wiki, "editor"),
    ] {
        replies.lock().unwrap()[0].1 = invite(by, now);
        let refused = add(seen, &shown);
        assert!(matches!(refused, Err(SyncError::Local(_))), "{refused:?}");
    }
    replies.lock().unwrap()[0].1 = invite(friend, "editor");
    replies.lock().unwrap()[3] = identity(friend, &[9; 32]);
    let (now, differs) = add("editor", &shown).unwrap().unwrap();
    assert!(differs && now != shown);
    assert!(added.lock().unwrap().is_empty());
    let stale = ("rpc/add_".into(), r#"{"code":"40001"}"#.into());
    replies.lock().unwrap().push(stale);

    assert_eq!(add("editor", &now), Ok(None));

    let added = added.lock().unwrap();
    assert_eq!(added.len(), 2);
    assert!(added[1].contains(&friend.to_string()));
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

    let (now, differs) = now.expect("the key changed after its number was shown");
    assert!(differs);
    assert_ne!(now, shown);
    assert_eq!(
        session.trusted_identity(&secrets, friend),
        Err(SyncError::IdentityChanged(friend))
    );
    assert_eq!(session.confirm_identity(&secrets, friend, &now), Ok(None));
    assert_eq!(session.trusted_identity(&secrets, friend), Ok([9; 32]));
}

type Account = (uuid::Uuid, LocalKeys);

fn list_of_one(wiki: uuid::Uuid, me: uuid::Uuid, keys: &LocalKeys) -> String {
    let alone = [Member {
        user_id: me,
        role: members::OWNER,
        identity: keys.identity.public(),
    }];
    let s = members::sign_list(&keys.identity, wiki, 1, me, &alone);
    json!([{ "version": 1, "signed_by": me, "members": bytea(&s.members), "signature": bytea(&s.signature) }])
    .to_string()
}

/// A lying server for one wiki of `me`, shared with `friend`. `ghost` is an
/// account the server can add to the rows.
struct Shared {
    _dir: tempfile::TempDir,
    secrets: FileSecretStore,
    session: SyncSession,
    wiki: uuid::Uuid,
    me: Account,
    friend: Account,
    ghost: Account,
    replies: Arc<Mutex<Vec<(String, String)>>>,
    written: Arc<Mutex<Vec<String>>>,
}

const ROWS: &str = "wiki_members?select=user_id";
const LIST: &str = "wiki_member_lists?";

fn member((user_id, keys): &Account, role: u8) -> Member {
    Member {
        user_id: *user_id,
        role,
        identity: keys.identity.public(),
    }
}

fn rows(accounts: &[&Account]) -> String {
    json!(accounts
        .iter()
        .map(|(id, _)| json!({ "user_id": id }))
        .collect::<Vec<_>>())
    .to_string()
}

impl Shared {
    /// The session is the owner's, or the friend's `as_member`.
    fn new(as_member: bool) -> Self {
        let dir = tempdir().unwrap();
        let secrets = FileSecretStore::new(dir.path().to_path_buf());
        let [me, friend, ghost] = [1, 2, 4].map(|n| (uuid::Uuid::from_u128(n), local_keys()));
        let wiki = uuid::Uuid::from_u128(3);
        let replies = Arc::new(Mutex::new(Vec::new()));
        let (url, written) = invite_server(replies.clone());
        let user = if as_member { &friend } else { &me };
        let wrap = wrap_for_device(
            &user.1.device.public(),
            wiki.as_bytes(),
            1,
            &WikiKey::generate(),
        )
        .unwrap();
        store_local_keys(&secrets, user.0, &user.1).unwrap();
        let mut session = SyncSession::default();
        session.set_auth(Some(Auth::new(&url, "anon", &fake_token(user.0))));
        let mut log = Vec::new();
        let shared = Self {
            _dir: dir,
            secrets,
            session,
            wiki,
            me,
            friend,
            ghost,
            replies,
            written,
        };
        for (user, keys) in [&shared.me, &shared.friend, &shared.ghost] {
            let public = keys.device.public();
            let cert = keys.identity.certify(*user, keys.device_id, &public);
            shared.set(
                &format!("account_identities?select=identity_key&user_id=eq.{user}"),
                json!([{ "identity_key": bytea(&keys.identity.public()) }]).to_string(),
            );
            shared.set(
                &format!("devices?select=id,x25519,kem,signing,cert_sig&user_id=eq.{user}"),
                json!([{
                    "id": keys.device_id,
                    "x25519": bytea(&public.x25519),
                    "kem": bytea(&public.kem),
                    "signing": bytea(&public.signing),
                    "cert_sig": bytea(&cert.signature),
                }])
                .to_string(),
            );
            let leaf = leaf(*user, &keys.identity.public(), &[(cert, false)]);
            shared.set(
                &format!("devices?select=id,kind&user_id=eq.{user}"),
                json!([{ "id": keys.device_id, "kind": "device" }]).to_string(),
            );
            log.push(json!({ "seq": log.len() + 1, "user_id": user, "leaf": bytea(&leaf) }));
        }
        shared.set("key_log?", json!(log).to_string());
        shared.set(
            "wiki_device_keys?",
            json!([{ "wrapped_key": bytea(&wrap), "key_version": 1 }]).to_string(),
        );
        shared.set(
            "wikis?select=last_sync_id",
            r#"[{"last_sync_id":0}]"#.into(),
        );
        shared.set(ROWS, rows(&[&shared.me, &shared.friend]));
        shared
    }

    fn set(&self, part: &str, reply: String) {
        let mut replies = self.replies.lock().unwrap();
        replies.retain(|(old, _)| old != part);
        replies.push((part.into(), reply));
    }

    /// A list signed by `owner`'s key, whatever identities it holds.
    fn signed(&self, version: u32, owner: &Account, list: &[Member]) -> String {
        let s = members::sign_list(&owner.1.identity, self.wiki, version, owner.0, list);
        json!([{
            "version": s.version,
            "signed_by": s.signed_by,
            "members": bytea(&s.members),
            "signature": bytea(&s.signature),
        }])
        .to_string()
    }

    /// The honest list of the owner and the friend.
    fn honest(&self, version: u32) -> String {
        let list = [
            member(&self.me, members::OWNER),
            member(&self.friend, members::EDITOR),
        ];
        self.signed(version, &self.me, &list)
    }

    /// Opens the wiki as a new session would.
    fn open(&mut self) -> Result<(), SyncError> {
        self.session.forget_wiki_key(self.wiki);
        self.session
            .wiki_crypto(&self.secrets, self.wiki)
            .map(|_| ())
    }

    fn rotate(&mut self) -> Result<(), SyncError> {
        self.session.rotate_wiki_key(&self.secrets, self.wiki)
    }

    /// Whether the first write wraps a key to the friend's device.
    fn wrapped_to_friend(&self) -> bool {
        self.written.lock().unwrap()[0].contains(&self.friend.1.device_id.to_string())
    }

    fn refused(&mut self, why: &str) {
        let opened = self.open();
        assert!(
            matches!(&opened, Err(SyncError::Corrupt(m)) if m.contains(why)),
            "{why}: {opened:?}"
        );
    }
}

#[test]
fn a_ghost_in_the_rows_gets_no_key_and_is_named() {
    let mut shared = Shared::new(false);
    shared.set(LIST, shared.honest(1));
    shared.set(ROWS, rows(&[&shared.me, &shared.friend, &shared.ghost]));
    shared.set(
        "rpc/wiki_member_directory",
        json!([{ "user_id": shared.ghost.0, "role": "editor", "display_name": "",
                 "email": "ghost@example.test", "is_me": false }])
        .to_string(),
    );
    let named = |done: Result<(), SyncError>| {
        let ghost = format!("ghost@example.test ({})", uuid::Uuid::from_u128(4));
        assert!(
            matches!(&done, Err(SyncError::Corrupt(m)) if m.contains(&ghost)),
            "{done:?}"
        );
    };

    named(shared.rotate());

    let (code, id, device) = (
        LinkCode::generate(),
        uuid::Uuid::new_v4(),
        DeviceKeys::generate(),
    );
    let public = device.public();
    let mac = code.mac(
        b"tiddly/identity/link-request/v1",
        &[id.as_bytes(), &public.x25519, &public.kem, &public.signing],
    );
    shared.set(
        "device_link_requests?",
        json!([{ "id": id, "x25519": bytea(&public.x25519), "kem": bytea(&public.kem),
                 "signing": bytea(&public.signing), "request_mac": bytea(&mac) }])
        .to_string(),
    );
    shared.set(
        "wiki_members?select=wiki_id",
        json!([{ "wiki_id": shared.wiki }]).to_string(),
    );
    named(
        shared
            .session
            .approve_link(&shared.secrets, &code.to_string()),
    );

    let newcomer = uuid::Uuid::from_u128(5);
    shared.set(
        "wiki_invites?",
        json!([{ "accepted_by": newcomer, "role": "editor" }]).to_string(),
    );
    shared.set(
        &format!("account_identities?select=identity_key&user_id=eq.{newcomer}"),
        json!([{ "identity_key": bytea(&[7; 32]) }]).to_string(),
    );
    shared.set(ROWS, rows(&[&shared.me, &shared.friend]));
    shared.open().unwrap();
    shared.set(ROWS, rows(&[&shared.me, &shared.friend, &shared.ghost]));
    let (secrets, wiki) = (&shared.secrets, shared.wiki);
    let number = shared.session.safety_number(secrets, newcomer).unwrap();
    let added = shared
        .session
        .add_accepted_member(secrets, wiki, newcomer, "editor", &number);
    named(added.map(|_| ()));

    assert_eq!(*shared.written.lock().unwrap(), Vec::<String>::new());
}

#[test]
fn an_old_or_replaced_or_missing_list_is_refused() {
    let mut shared = Shared::new(false);
    shared.set(LIST, shared.honest(2));
    shared.open().unwrap();

    shared.set(LIST, shared.honest(1));
    shared.refused("old member list");
    let alone = [member(&shared.me, members::OWNER)];
    shared.set(LIST, shared.signed(2, &shared.me, &alone));
    shared.refused("same version");
    let theirs = [
        member(&shared.me, members::EDITOR),
        member(&shared.ghost, members::OWNER),
    ];
    shared.set(LIST, shared.signed(3, &shared.ghost, &theirs));
    shared.refused("not signed by the wiki's owner");
    shared.set(LIST, "[]".into());
    shared.refused("no longer shows");
    let without_me = [member(&shared.friend, members::OWNER)];
    let mut other = Shared::new(false);
    other.set(LIST, other.signed(1, &shared.friend, &without_me));
    other.refused("not on this wiki's member list");
}

#[test]
fn a_listed_identity_that_differs_from_the_pin_is_refused() {
    let mut shared = Shared::new(false);
    let friend = shared.friend.0;
    shared.set(LIST, shared.honest(1));
    shared.open().unwrap();

    let list = [
        member(&shared.me, members::OWNER),
        member(&(friend, local_keys()), members::EDITOR),
    ];
    shared.set(LIST, shared.signed(2, &shared.me, &list));

    assert_eq!(shared.open(), Err(SyncError::IdentityChanged(friend)));
}

#[test]
fn a_list_signed_again_with_a_server_key_is_refused() {
    for as_member in [false, true] {
        let mut shared = Shared::new(as_member);
        shared.set(LIST, shared.honest(1));
        shared.open().unwrap();
        let fake = (shared.me.0, local_keys());
        let list = [
            member(&fake, members::OWNER),
            member(&shared.friend, members::EDITOR),
        ];
        shared.set(LIST, shared.signed(2, &fake, &list));
        if as_member {
            shared.set(ROWS, rows(&[&shared.friend]));
            assert_eq!(shared.open(), Err(SyncError::IdentityChanged(shared.me.0)));
        } else {
            shared.refused("not on this wiki's member list");
        }
    }
}

#[test]
fn an_account_that_deleted_itself_gets_nothing_and_stops_nothing() {
    let mut shared = Shared::new(false);
    shared.set(LIST, shared.honest(1));
    shared.set(ROWS, rows(&[&shared.me]));
    shared.rotate().unwrap();
    assert!(!shared.wrapped_to_friend());
}

#[test]
fn an_add_between_the_two_requests_is_fetched_again() {
    let mut shared = Shared::new(false);
    let alone = [member(&shared.me, members::OWNER)];
    let before = shared.signed(1, &shared.me, &alone);
    shared.set(&format!("once:{LIST}"), before);
    shared.set(LIST, shared.honest(2));
    shared.rotate().unwrap();
    assert!(shared.wrapped_to_friend());
}

#[test]
fn a_wiki_without_a_list_works_as_before() {
    let mut shared = Shared::new(false);
    shared.rotate().unwrap();
    assert!(shared.wrapped_to_friend());

    // Unsigned until the server asks for a signature.
    let asks = r#"{"code":"P0001","message":"update Tiddly to change this wiki"}"#;
    shared.set("rpc/rotate_wiki_key", asks.into());
    shared.rotate().unwrap();
    let written = shared.written.lock().unwrap();
    assert!(!written[1].contains("p_key_signature"));
    assert!(written[2].contains("p_key_signature"));
}

#[test]
fn a_new_list_is_remembered_only_once_the_server_took_it() {
    let mut shared = Shared::new(false);
    let trust = format!("wiki-trust-{}", shared.me.0);
    let refused = r#"{"code":"PT402"}"#;
    shared.set("rpc/create_signed_wiki", refused.into());
    assert!(shared.session.create_remote_wiki(&shared.secrets).is_err());
    assert_eq!(shared.secrets.get(&trust).unwrap(), None);

    // This server takes the wiki and then shows no list for it.
    shared.set("rpc/create_signed_wiki", "null".into());
    let created = shared.session.create_remote_wiki(&shared.secrets);

    assert!(
        matches!(&created, Err(SyncError::Corrupt(m)) if m.contains("no longer shows")),
        "{created:?}"
    );
    assert!(shared.secrets.get(&trust).unwrap().is_some());
}

#[test]
fn a_remove_publishes_the_list_without_them_and_retries_once() {
    let mut shared = Shared::new(false);
    shared.set(LIST, shared.honest(1));
    let stale = r#"{"code":"40001"}"#;
    shared.set("rpc/remove_signed_wiki_member", stale.into());

    let (secrets, wiki, friend) = (&shared.secrets, shared.wiki, shared.friend.0);
    shared.session.remove_member(secrets, wiki, friend).unwrap();

    let written = shared.written.lock().unwrap();
    assert_eq!(written.len(), 2);
    let sent: serde_json::Value = serde_json::from_str(&written[1]).unwrap();
    let alone = [member(&shared.me, members::OWNER)];
    assert_eq!(sent["p_list_version"], 2);
    assert_eq!(sent["p_members"], bytea(&members::encode(&alone)));
    assert!(sent["p_key_signature"].is_string());
}

#[test]
fn a_departed_account_stays_listed_until_a_rotation_succeeds() {
    let mut shared = Shared::new(false);
    shared.set(LIST, shared.honest(1));
    shared.set(ROWS, rows(&[&shared.me]));
    let refused = r#"{"code":"PT402"}"#;
    shared.set("rpc/rotate_signed_wiki_key", refused.into());
    let (secrets, wiki) = (&shared.secrets, shared.wiki);

    shared.session.drop_departed(secrets, wiki);
    shared.session.drop_departed(secrets, wiki);

    let written = shared.written.lock().unwrap().clone();
    assert_eq!(written.len(), 2);
    assert!(written.iter().all(|body| body.contains("p_key_signature")));

    shared.set("rpc/rotate_signed_wiki_key", "null".into());
    shared.session.drop_departed(secrets, wiki);

    let written = shared.written.lock().unwrap();
    assert_eq!(written.len(), 4);
    let alone = [member(&shared.me, members::OWNER)];
    assert!(written[3].contains(&bytea(&members::encode(&alone))));
}

#[test]
fn the_owner_can_remove_or_add_an_account_the_list_lacks() {
    let mut shared = Shared::new(false);
    let alone = [member(&shared.me, members::OWNER)];
    shared.set(LIST, shared.honest(1));
    let (wiki, friend) = (shared.wiki, shared.friend.0);
    shared.set(ROWS, rows(&[&shared.friend]));
    shared.session.drop_departed(&shared.secrets, wiki);
    shared.refused("does not list you");
    shared.set(ROWS, rows(&[&shared.me, &shared.friend]));
    shared.set(LIST, shared.signed(1, &shared.me, &alone));

    shared
        .session
        .remove_member(&shared.secrets, wiki, friend)
        .unwrap();

    let sent = shared.written.lock().unwrap().remove(0);
    assert!(sent.contains("p_key_signature"));
    assert!(sent.contains(&bytea(&members::encode(&alone))));
    // With a second one, adding either still works.
    shared.set(LIST, shared.signed(2, &shared.me, &alone));
    shared.set(ROWS, rows(&[&shared.me, &shared.friend, &shared.ghost]));
    let invite = json!([{ "accepted_by": friend, "role": "editor", "id": wiki, "email": "" }]);
    shared.set("wiki_invites?", invite.to_string());
    let row = json!([{ "user_id": friend, "role": "editor", "display_name": "",
                       "email": "", "is_me": false }]);
    shared.set("rpc/wiki_member_directory", row.to_string());
    let number = shared
        .session
        .safety_number(&shared.secrets, friend)
        .unwrap();

    let added =
        shared
            .session
            .add_accepted_member(&shared.secrets, wiki, friend, "editor", &number);

    assert_eq!(added, Ok(None));
    let written = shared.written.lock().unwrap();
    assert!(written[0].contains("p_list_version"));
    // A hidden rotation left them without the key.
    assert!(written[1].contains(&shared.friend.1.device_id.to_string()));
}

#[test]
fn a_false_directory_cannot_break_the_first_list() {
    let mut shared = Shared::new(false);
    let [me, friend, ghost] = [&shared.me, &shared.friend, &shared.ghost].map(|a| a.0);
    let all = rows(&[&shared.me, &shared.friend, &shared.ghost]);
    let no_me = rows(&[&shared.friend, &shared.ghost]);
    let row = |(id, role)| json!({ "user_id": id, "role": role, "display_name": "", "email": "", "is_me": false });
    let lies = json!([(me, "editor"), (friend, "viewer"), (friend, "owner")].map(row)).to_string();
    for (accounts, directory) in [(&all, "[]"), (&no_me, lies.as_str())] {
        shared.set(ROWS, accounts.clone());
        shared.set("rpc/wiki_member_directory", directory.into());
        let removed = shared
            .session
            .remove_member(&shared.secrets, shared.wiki, ghost);
        assert!(matches!(removed, Err(SyncError::Corrupt(_))), "{removed:?}");
        assert_eq!(*shared.written.lock().unwrap(), Vec::<String>::new());
    }
    shared.set(ROWS, all);
    shared.set("rpc/wiki_member_directory", lies);
    shared
        .session
        .remove_member(&shared.secrets, shared.wiki, ghost)
        .unwrap();
    let mine = member(&shared.me, members::OWNER);
    let list = members::encode(&[mine, member(&shared.friend, members::VIEWER)]);
    assert!(shared.written.lock().unwrap()[0].contains(&bytea(&list)));
}
