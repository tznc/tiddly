//! Two devices syncing through a real Supabase stack. Skipped unless
//! `TIDDLY_SUPABASE_URL`, `TIDDLY_SUPABASE_ANON_KEY` and
//! `TIDDLY_SUPABASE_SERVICE_KEY` are set; `scripts/sync-live-test.sh` runs
//! them against the local stack (`npx supabase start`).

use std::collections::{BTreeMap, BTreeSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::Arc;

use rusqlite::Connection;
use serde_json::{json, Value};
use tempfile::TempDir;
use uuid::Uuid;

use super::change::Change;
use super::engine::{sync_wiki, SyncError, SyncReport, WikiCrypto};
use super::identity::wrap_for_device;
use super::local::{self, Merge};
use super::members::{self, Member, WikiTrust};
use super::session::{Auth, FileSecretStore, SecretStore, SyncSession};
use super::store;
use super::supabase::{from_bytea, SupabaseRemote};
use crate::TwFields;

const ROOT: &str = "/wiki";

struct Stack {
    url: String,
    anon: String,
    service: String,
}

fn stack() -> Option<Stack> {
    let var = |name| std::env::var(name).ok().filter(|v: &String| !v.is_empty());
    match (
        var("TIDDLY_SUPABASE_URL"),
        var("TIDDLY_SUPABASE_ANON_KEY"),
        var("TIDDLY_SUPABASE_SERVICE_KEY"),
    ) {
        (Some(url), Some(anon), Some(service)) => Some(Stack { url, anon, service }),
        _ => {
            eprintln!("skipped: set TIDDLY_SUPABASE_URL, _ANON_KEY and _SERVICE_KEY");
            None
        }
    }
}

struct User {
    id: Uuid,
    email: String,
    token: String,
}

impl Stack {
    fn post(&self, path: &str, key: &str, token: &str, body: Value) -> Value {
        let mut response = ureq::post(&format!("{}{path}", self.url))
            .header("apikey", key)
            .header("authorization", &format!("Bearer {token}"))
            .header(
                "prefer",
                "resolution=merge-duplicates,return=representation",
            )
            .send_json(body)
            .unwrap_or_else(|e| panic!("POST {path}: {e}"));
        response.body_mut().read_json().unwrap_or(Value::Null)
    }

    /// A new account with an active subscription, as the Stripe webhook leaves it.
    fn paid_user(&self) -> User {
        let user = self.free_user();
        self.set_entitlement(user.id, "2099-01-01T00:00:00Z");
        user
    }

    /// A new account with no subscription.
    fn free_user(&self) -> User {
        let email = format!("live-{}@test.local", Uuid::new_v4());
        let session = self.post(
            "/auth/v1/signup",
            &self.anon,
            &self.anon,
            json!({ "email": email, "password": "password123" }),
        );
        let id: Uuid = session["user"]["id"].as_str().unwrap().parse().unwrap();
        User {
            id,
            email,
            token: session["access_token"].as_str().unwrap().into(),
        }
    }

    fn set_entitlement(&self, user: Uuid, period_end: &str) {
        self.post(
            "/rest/v1/entitlements",
            &self.service,
            &self.service,
            json!({ "user_id": user, "status": "active", "current_period_end": period_end }),
        );
    }

    /// Updates rows past RLS, as a malicious server could.
    fn patch(&self, table: &str, filter: &str, body: Value) {
        ureq::patch(&format!("{}/rest/v1/{table}?{filter}", self.url))
            .header("apikey", &self.service)
            .header("authorization", &format!("Bearer {}", self.service))
            .send_json(body)
            .unwrap();
    }

    /// Deletes rows past RLS.
    fn erase(&self, table: &str, filter: &str) {
        ureq::delete(&format!("{}/rest/v1/{table}?{filter}", self.url))
            .header("apikey", &self.service)
            .header("authorization", &format!("Bearer {}", self.service))
            .call()
            .unwrap();
    }

    /// Every stored row of a table for one column filter, read past RLS.
    fn rows(&self, table: &str, filter: &str) -> Vec<Value> {
        let mut response = ureq::get(&format!("{}/rest/v1/{table}?{filter}", self.url))
            .header("apikey", &self.service)
            .header("authorization", &format!("Bearer {}", self.service))
            .call()
            .unwrap();
        response.body_mut().read_json().unwrap()
    }
}

impl Stack {
    /// Asset objects stored for a wiki, read with the service key.
    fn list_assets(&self, wiki: Uuid) -> Vec<String> {
        let listed = self.post(
            "/storage/v1/object/list/wiki-assets",
            &self.service,
            &self.service,
            json!({ "prefix": wiki.to_string(), "limit": 100 }),
        );
        listed
            .as_array()
            .unwrap()
            .iter()
            .map(|o| format!("{wiki}/{}", o["name"].as_str().unwrap()))
            .collect()
    }

    fn download_asset(&self, object: &str) -> Vec<u8> {
        let mut response = ureq::get(&format!(
            "{}/storage/v1/object/authenticated/wiki-assets/{object}",
            self.url
        ))
        .header("apikey", &self.service)
        .header("authorization", &format!("Bearer {}", self.service))
        .call()
        .unwrap();
        response
            .body_mut()
            .with_config()
            .limit(64 << 20)
            .read_to_vec()
            .unwrap()
    }
}

/// One app install: its own registry database, secret store and session.
struct Device {
    conn: Connection,
    _secrets_dir: TempDir,
    secrets: FileSecretStore,
    session: SyncSession,
    disk: BTreeMap<String, TwFields>,
    /// The recovery key shown when this device set up keys.
    recovery: Option<String>,
}

impl Device {
    fn new(stack: &Stack, user: &User) -> Self {
        let conn = Connection::open_in_memory().unwrap();
        local::init_schema(&conn).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let secrets = FileSecretStore::new(dir.path().to_path_buf());
        let mut session = SyncSession::default();
        session.set_auth(Some(Auth::new(&stack.url, &stack.anon, &user.token)));
        Self {
            conn,
            _secrets_dir: dir,
            secrets,
            session,
            disk: BTreeMap::new(),
            recovery: None,
        }
    }

    fn session_device_id(&mut self) -> Uuid {
        self.session.local_keys(&self.secrets).unwrap().device_id
    }

    fn crypto(&mut self, wiki: Uuid) -> Result<Arc<WikiCrypto>, SyncError> {
        self.session.wiki_crypto(&self.secrets, wiki)
    }

    /// First device: keys, a remote wiki, and every local tiddler queued.
    fn enable(&mut self) -> Uuid {
        self.recovery = Some(self.session.setup_keys(&self.secrets).unwrap());
        let wiki = self.session.create_remote_wiki(&self.secrets).unwrap();
        let tiddlers: Vec<_> = self.disk.clone().into_iter().collect();
        local::link_wiki(&self.conn, ROOT, wiki, &tiddlers, now_ms()).unwrap();
        wiki
    }

    fn join(&mut self, wiki: Uuid) {
        self.crypto(wiki).unwrap();
        local::link_wiki(&self.conn, ROOT, wiki, &[], 0).unwrap();
    }

    fn save(&mut self, title: &str, pairs: &[(&str, &str)]) {
        let mut new: TwFields = pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        new.insert("title".into(), title.into());
        local::record_save(
            &self.conn,
            ROOT,
            title,
            self.disk.get(title),
            &new,
            now_ms(),
        )
        .unwrap();
        self.disk.insert(title.into(), new);
    }

    fn delete(&mut self, title: &str) {
        local::record_delete(&self.conn, ROOT, title, &self.disk[title], now_ms()).unwrap();
        self.disk.remove(title);
    }

    /// One round, refetching the wiki key once after a rotation or a newly
    /// linked device, as `sync_now` does.
    fn sync(&mut self, wiki: Uuid) -> Result<SyncReport, SyncError> {
        self.session.begin_round(wiki)?;
        self.session.drop_departed(&self.secrets, wiki);
        match self.sync_once(wiki) {
            Err(SyncError::StaleKey) => {
                self.session.forget_wiki_key(wiki);
                self.sync_once(wiki)
            }
            result => result,
        }
    }

    fn sync_once(&mut self, wiki: Uuid) -> Result<SyncReport, SyncError> {
        let crypto = self.crypto(wiki)?;
        let report = self.sync_with(wiki, &crypto)?;
        self.session.check_peer_heads(&report.peer_heads)?;
        Ok(report)
    }

    fn sync_with(&mut self, _wiki: Uuid, crypto: &WikiCrypto) -> Result<SyncReport, SyncError> {
        let remote = self.session.remote()?;
        let Self { conn, disk, .. } = self;
        sync_wiki(conn, ROOT, &remote, crypto, 200, &mut |change: &Change| {
            match local::merge_remote(conn, ROOT, change, disk.get(&change.title))? {
                Merge::Unchanged => {}
                Merge::Write(fields) => {
                    disk.insert(change.title.clone(), fields);
                }
                Merge::Delete => {
                    disk.remove(&change.title);
                }
            }
            Ok(())
        })
    }

    fn text(&self, title: &str) -> Option<&str> {
        self.disk.get(title).map(|f| f["text"].as_str())
    }
}

fn now_ms() -> u64 {
    chrono::Utc::now().timestamp_millis() as u64
}

/// A laptop with a wiki enables sync; a desktop restores keys and joins.
fn two_devices(stack: &Stack) -> (User, Device, Device, Uuid) {
    let user = stack.paid_user();
    let mut laptop = Device::new(stack, &user);
    laptop.save(
        "Existing",
        &[("text", "written before sync"), ("tags", "secret-tag")],
    );
    let wiki = laptop.enable();
    laptop.sync(wiki).unwrap();
    let mut desktop = Device::new(stack, &user);
    let recovery = laptop.recovery.clone().unwrap();
    desktop
        .session
        .restore_keys(&desktop.secrets, &recovery)
        .unwrap();
    desktop.join(wiki);
    desktop.sync(wiki).unwrap();
    (user, laptop, desktop, wiki)
}

#[test]
fn first_sync_reaches_a_second_device() {
    let Some(stack) = stack() else { return };
    let (_user, _laptop, desktop, _wiki) = two_devices(&stack);
    assert_eq!(desktop.text("Existing"), Some("written before sync"));
    assert_eq!(desktop.disk["Existing"]["tags"], "secret-tag");
}

#[test]
fn a_published_member_list_is_read_back() {
    let Some(stack) = stack() else { return };
    let user = stack.paid_user();
    let mut laptop = Device::new(&stack, &user);
    let wiki = laptop.enable();
    let identity = &laptop.session.local_keys(&laptop.secrets).unwrap().identity;
    let owner = [Member {
        user_id: user.id,
        role: members::OWNER,
        identity: identity.public(),
    }];
    let list = members::sign_list(identity, wiki, 2, user.id, &owner);

    let remote = laptop.session.remote().unwrap();
    remote.sign_wiki_members(wiki, &list).unwrap();
    let stored = remote.fetch_member_list(wiki).unwrap();
    let opened = members::open_list(wiki, stored.as_ref(), WikiTrust::default());
    assert_eq!(opened, Ok(Some(owner.to_vec())));
    laptop.session.forget_wiki_key(wiki);
    laptop.session.wiki_crypto(&laptop.secrets, wiki).unwrap();
    let again = remote.sign_wiki_members(wiki, &list);
    assert!(matches!(again, Err(SyncError::StaleKey)), "{again:?}");
}

/// Checks the stored member list and the signature `signer` put on the
/// current key. Returns the list's version and accounts.
fn signed(stack: &Stack, signer: &mut Device, wiki: Uuid) -> (u32, BTreeSet<Uuid>) {
    let remote = signer.session.remote().unwrap();
    let list = remote.fetch_member_list(wiki).unwrap().expect("a list");
    let listed = members::open_list(wiki, Some(&list), WikiTrust::default());
    signer.session.forget_wiki_key(wiki);
    let crypto = signer.crypto(wiki).unwrap();
    let (me, version) = (remote.user_id().unwrap(), crypto.key_version);
    let identity = &signer.session.local_keys(&signer.secrets).unwrap().identity;
    let filter = format!("wiki_id=eq.{wiki}&key_version=eq.{version}");
    let row = &stack.rows("wiki_key_signatures", &filter)[0];
    assert_eq!(row["signed_by"], json!(me));
    assert_eq!(
        from_bytea(row["signature"].as_str().unwrap()).unwrap(),
        members::sign_key(identity, wiki, version, me, &crypto.key)
    );
    let ids = listed.unwrap().unwrap().iter().map(|m| m.user_id).collect();
    (list.version, ids)
}

/// An account with keys that the owner has added to the wiki as an editor.
fn editor(stack: &Stack, owner: &mut Device, wiki: Uuid) -> (User, Device) {
    let user = stack.free_user();
    let mut device = Device::new(stack, &user);
    device.session.setup_keys(&device.secrets).unwrap();
    invite(owner, wiki, &user, &mut device, "editor");
    (user, device)
}

#[test]
fn every_change_to_members_and_keys_is_signed() {
    let Some(stack) = stack() else { return };
    let (owner, mut laptop, mut desktop, wiki) = two_devices(&stack);
    assert_eq!(
        signed(&stack, &mut laptop, wiki),
        (1, BTreeSet::from([owner.id]))
    );
    // This account leaves and stays on the list through every later change.
    let (gone, _tablet) = editor(&stack, &mut laptop, wiki);
    let leave = "/rest/v1/rpc/leave_wiki";
    stack.post(
        leave,
        &stack.anon,
        &gone.token,
        json!({ "p_wiki_id": wiki }),
    );

    let (friend, mut phone) = editor(&stack, &mut laptop, wiki);
    let all = BTreeSet::from([owner.id, gone.id, friend.id]);
    assert_eq!(signed(&stack, &mut laptop, wiki), (3, all.clone()));
    phone.join(wiki);
    phone.sync(wiki).unwrap();
    assert_eq!(phone.text("Existing"), Some("written before sync"));
    phone.save("Reply", &[("text", "from the friend")]);
    phone.sync(wiki).unwrap();
    // Not a round, which would take the departed account off the list.
    laptop.sync_once(wiki).unwrap();
    assert_eq!(laptop.text("Reply"), Some("from the friend"));

    laptop
        .session
        .rotate_wiki_key(&laptop.secrets, wiki)
        .unwrap();
    assert_eq!(signed(&stack, &mut laptop, wiki), (3, all.clone()));
    phone.session.rotate_wiki_key(&phone.secrets, wiki).unwrap();
    assert_eq!(signed(&stack, &mut phone, wiki), (3, all.clone()));

    let old = desktop.session_device_id();
    laptop.session.unlink_device(&laptop.secrets, old).unwrap();
    assert_eq!(signed(&stack, &mut laptop, wiki), (3, all));

    laptop
        .session
        .remove_member(&laptop.secrets, wiki, friend.id)
        .unwrap();
    let left = BTreeSet::from([owner.id, gone.id]);
    assert_eq!(signed(&stack, &mut laptop, wiki), (4, left));
}

#[test]
fn a_solo_wiki_from_an_older_app_gets_its_list() {
    let Some(stack) = stack() else { return };
    let user = stack.paid_user();
    let mut laptop = Device::new(&stack, &user);
    laptop.session.setup_keys(&laptop.secrets).unwrap();
    let remote = laptop.session.remote().unwrap();
    let (wiki, key) = (Uuid::new_v4(), super::crypto::WikiKey::generate());
    let (ids, wraps): (Vec<_>, Vec<_>) = remote
        .fetch_devices(user.id)
        .unwrap()
        .iter()
        .map(|c| {
            let wrap = wrap_for_device(&c.public, wiki.as_bytes(), 1, &key).unwrap();
            (c.device_id, wrap)
        })
        .unzip();
    remote.create_device_wiki(wiki, &ids, &wraps).unwrap();

    laptop.crypto(wiki).unwrap();

    let list = remote.fetch_member_list(wiki).unwrap().expect("a list");
    assert_eq!((list.version, list.signed_by), (1, user.id));
}

fn key_version(device: &mut Device, wiki: Uuid) -> i32 {
    device.session.forget_wiki_key(wiki);
    device.crypto(wiki).unwrap().key_version
}

#[test]
fn an_editor_who_rotated_and_left_is_unlisted_and_all_keep_syncing() {
    let Some(stack) = stack() else { return };
    let (owner, mut laptop, mut desktop, wiki) = two_devices(&stack);
    let (gone, mut phone) = editor(&stack, &mut laptop, wiki);
    let (friend, mut tablet) = editor(&stack, &mut laptop, wiki);
    tablet.join(wiki);
    tablet.sync(wiki).unwrap();
    phone.session.rotate_wiki_key(&phone.secrets, wiki).unwrap();
    let leave = "/rest/v1/rpc/leave_wiki";
    let body = json!({ "p_wiki_id": wiki });
    stack.post(leave, &stack.anon, &gone.token, body);

    tablet.sync(wiki).unwrap();
    laptop.sync(wiki).unwrap();
    laptop.save("After", &[("text", "without them")]);
    laptop.sync(wiki).unwrap();
    for device in [&mut tablet, &mut desktop] {
        device.sync(wiki).unwrap();
        assert_eq!(device.text("After"), Some("without them"));
    }
    let left = BTreeSet::from([owner.id, friend.id]);
    assert_eq!(signed(&stack, &mut laptop, wiki), (4, left));
    assert_eq!(key_version(&mut laptop, wiki), 3);
}

#[test]
fn a_new_identity_is_signed_into_every_owned_wiki() {
    let Some(stack) = stack() else { return };
    let (owner, mut laptop, _desktop, wiki) = two_devices(&stack);
    let second = laptop.session.create_remote_wiki(&laptop.secrets).unwrap();
    let (friend, mut phone) = editor(&stack, &mut laptop, wiki);
    invite(&mut laptop, second, &friend, &mut phone, "viewer");
    // The friend starts over with a new identity.
    for table in ["devices", "user_key_backups", "account_identities"] {
        stack.erase(table, &format!("user_id=eq.{}", friend.id));
    }
    let mut fresh = Device::new(&stack, &friend);
    let _ = fresh.session.setup_keys(&fresh.secrets);
    let shown = laptop
        .session
        .safety_number(&laptop.secrets, friend.id)
        .unwrap();

    assert_eq!(
        laptop
            .session
            .confirm_identity(&laptop.secrets, friend.id, &shown),
        Ok(None)
    );

    for wiki in [wiki, second] {
        let both = BTreeSet::from([owner.id, friend.id]);
        assert_eq!(signed(&stack, &mut laptop, wiki), (3, both));
        assert_eq!(key_version(&mut fresh, wiki), 2);
    }
}

#[test]
fn the_owner_can_remove_or_add_an_account_the_list_lacks() {
    let Some(stack) = stack() else { return };
    let (owner, mut laptop, _desktop, wiki) = two_devices(&stack);
    let (friend, mut phone) = editor(&stack, &mut laptop, wiki);
    // As after an add by an older app just before the first list.
    let drop_from_list = |laptop: &mut Device, version| {
        let identity = &laptop.session.local_keys(&laptop.secrets).unwrap().identity;
        let alone = [Member {
            user_id: owner.id,
            role: members::OWNER,
            identity: identity.public(),
        }];
        let list = members::sign_list(identity, wiki, version, owner.id, &alone);
        let remote = laptop.session.remote().unwrap();
        remote.sign_wiki_members(wiki, &list).unwrap();
        laptop.session.forget_wiki_key(wiki);
        assert!(matches!(laptop.crypto(wiki), Err(SyncError::Corrupt(_))));
    };

    drop_from_list(&mut laptop, 3);
    let remote = laptop.session.remote().unwrap();
    let id = remote.invite_member(wiki, &friend.email, "editor").unwrap();
    phone.session.remote().unwrap().accept_invite(id).unwrap();
    confirm(&mut laptop, wiki, friend.id, "editor");

    let both = BTreeSet::from([owner.id, friend.id]);
    assert_eq!(signed(&stack, &mut laptop, wiki), (4, both));
    assert!(remote.fetch_accepted_invites(wiki).unwrap().is_empty());
    phone.join(wiki);

    drop_from_list(&mut laptop, 5);
    laptop
        .session
        .remove_member(&laptop.secrets, wiki, friend.id)
        .unwrap();

    let alone = BTreeSet::from([owner.id]);
    assert_eq!(signed(&stack, &mut laptop, wiki), (6, alone));
    assert_eq!(remote.fetch_member_ids(wiki).unwrap(), [owner.id]);
}

#[test]
fn a_shared_wiki_gets_its_first_list_with_an_add_or_a_remove() {
    let Some(stack) = stack() else { return };
    for adds in [true, false] {
        let owner = stack.paid_user();
        let mut laptop = Device::new(&stack, &owner);
        laptop.session.setup_keys(&laptop.secrets).unwrap();
        let friend = stack.free_user();
        let mut phone = Device::new(&stack, &friend);
        phone.session.setup_keys(&phone.secrets).unwrap();
        // An older app creates and shares the wiki, without signatures.
        let remote = laptop.session.remote().unwrap();
        let (wiki, key) = (Uuid::new_v4(), super::crypto::WikiKey::generate());
        let devices = remote.fetch_devices(owner.id).unwrap();
        let (ids, wraps): (Vec<_>, Vec<_>) = devices
            .iter()
            .map(|c| {
                let wrap = wrap_for_device(&c.public, wiki.as_bytes(), 1, &key).unwrap();
                (c.device_id, wrap)
            })
            .unzip();
        remote.create_device_wiki(wiki, &ids, &wraps).unwrap();
        let row = json!({ "wiki_id": wiki, "user_id": friend.id, "role": "editor" });
        stack.post("/rest/v1/wiki_members", &stack.service, &stack.service, row);

        let mut all = BTreeSet::from([owner.id, friend.id]);
        if adds {
            let (third, _tablet) = editor(&stack, &mut laptop, wiki);
            all.insert(third.id);
        } else {
            laptop
                .session
                .remove_member(&laptop.secrets, wiki, friend.id)
                .unwrap();
            all.remove(&friend.id);
        }

        assert_eq!(signed(&stack, &mut laptop, wiki), (1, all));
        assert_eq!(key_version(&mut laptop, wiki), 2);
    }
}

/// Forwards requests to `url`. `deliver` sees each request line before it is
/// sent; when it says no, the server's answer is lost.
fn proxy(url: &str, mut deliver: impl FnMut(&str) -> bool + Send + 'static) -> String {
    let upstream = url
        .trim_start_matches("http://")
        .trim_end_matches('/')
        .to_string();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        for client in listener.incoming() {
            let mut client = client.unwrap();
            let mut reader = BufReader::new(client.try_clone().unwrap());
            let (mut head, mut length) = (String::new(), 0);
            let mut line = String::new();
            while reader.read_line(&mut line).unwrap() > 2 {
                let lower = line.to_ascii_lowercase();
                if let Some(value) = lower.strip_prefix("content-length:") {
                    length = value.trim().parse().unwrap();
                }
                head += &line;
                line.clear();
            }
            let mut body = vec![0; length];
            reader.read_exact(&mut body).unwrap();
            let delivered = deliver(&head);
            let mut server = TcpStream::connect(&upstream).unwrap();
            write!(server, "{head}connection: close\r\n\r\n").unwrap();
            server.write_all(&body).unwrap();
            let mut answer = Vec::new();
            server.read_to_end(&mut answer).unwrap();
            if delivered {
                client.write_all(&answer).unwrap();
            }
        }
    });
    address
}

#[test]
fn a_stale_list_is_retried_and_a_lost_answer_locks_nobody_out() {
    let Some(stack) = stack() else { return };
    let (owner, mut laptop, _desktop, wiki) = two_devices(&stack);
    // Another device of the owner publishes while the add is on its way.
    let identity = &laptop.session.local_keys(&laptop.secrets).unwrap().identity;
    let alone = [Member {
        user_id: owner.id,
        role: members::OWNER,
        identity: identity.public(),
    }];
    let other = members::sign_list(identity, wiki, 2, owner.id, &alone);
    let direct = SupabaseRemote::new(&stack.url, &stack.anon, &owner.token);
    let (mut other, mut lose) = (Some(other), true);
    let url = proxy(&stack.url, move |request| {
        if request.contains("rpc/add_signed_wiki_member") {
            if let Some(list) = other.take() {
                direct.sign_wiki_members(wiki, &list).unwrap();
            }
        }
        !(request.contains("rpc/remove_signed_wiki_member") && std::mem::take(&mut lose))
    });
    let auth = Auth::new(&url, &stack.anon, &owner.token);
    laptop.session.set_auth(Some(auth));

    let (friend, _phone) = editor(&stack, &mut laptop, wiki);
    assert_eq!(signed(&stack, &mut laptop, wiki).0, 3);

    let lost = laptop
        .session
        .remove_member(&laptop.secrets, wiki, friend.id);
    assert!(matches!(lost, Err(SyncError::Network(_))), "{lost:?}");
    assert_eq!(
        signed(&stack, &mut laptop, wiki),
        (4, BTreeSet::from([owner.id]))
    );
    laptop.sync(wiki).unwrap();
}

#[test]
fn concurrent_offline_edits_converge_and_keep_both() {
    let Some(stack) = stack() else { return };
    let (_user, mut laptop, mut desktop, wiki) = two_devices(&stack);
    laptop.save("Shared", &[("text", "line one\n")]);
    laptop.sync(wiki).unwrap();
    desktop.sync(wiki).unwrap();

    laptop.save(
        "Shared",
        &[("text", "line one\nfrom laptop\n"), ("caption", "L")],
    );
    desktop.save(
        "Shared",
        &[("text", "from desktop\nline one\n"), ("caption", "D")],
    );
    laptop.sync(wiki).unwrap();
    desktop.sync(wiki).unwrap();
    laptop.sync(wiki).unwrap();

    assert_eq!(laptop.disk["Shared"], desktop.disk["Shared"]);
    let text = laptop.text("Shared").unwrap();
    assert!(
        text.contains("from laptop") && text.contains("from desktop"),
        "{text:?}"
    );
    assert_eq!(
        laptop.disk["Shared"]["caption"], "D",
        "later field edit wins"
    );
}

#[test]
fn deletes_and_renames_propagate_and_old_edits_do_not_revive() {
    let Some(stack) = stack() else { return };
    let (_user, mut laptop, mut desktop, wiki) = two_devices(&stack);
    laptop.save("Old Name", &[("text", "body")]);
    laptop.sync(wiki).unwrap();
    desktop.sync(wiki).unwrap();

    // TiddlyWiki renames by saving the new title and deleting the old one.
    laptop.save("New Name", &[("text", "body")]);
    laptop.delete("Old Name");
    laptop.sync(wiki).unwrap();
    desktop.sync(wiki).unwrap();
    assert_eq!(desktop.text("Old Name"), None);
    assert_eq!(desktop.text("New Name"), Some("body"));

    // The laptop deletes; the desktop then syncs an edit made before it saw the delete.
    desktop.save("Existing", &[("text", "edited offline")]);
    laptop.delete("Existing");
    laptop.sync(wiki).unwrap();
    desktop.sync(wiki).unwrap();
    laptop.sync(wiki).unwrap();
    assert_eq!(laptop.disk.get("Existing"), desktop.disk.get("Existing"));
}

#[test]
fn a_push_delivered_twice_applies_once() {
    let Some(stack) = stack() else { return };
    let (_user, mut laptop, mut desktop, wiki) = two_devices(&stack);
    laptop.save("Once", &[("text", "a\n")]);
    // The push reaches the server but the ack is lost: the next round re-sends it.
    let crypto = laptop.crypto(wiki).unwrap();
    let batch = super::engine::encrypt_outbox(&laptop.conn, ROOT, &crypto, 200)
        .unwrap()
        .unwrap();
    let remote = laptop.session.remote().unwrap();
    let device = local::device_id(&laptop.conn).unwrap();
    super::engine::Remote::push(&remote, wiki, device, 1, &batch.rows).unwrap();
    assert_eq!(laptop.sync(wiki).unwrap().pushed, 1);

    desktop.sync(wiki).unwrap();
    assert_eq!(desktop.text("Once"), Some("a\n"));
    laptop.sync(wiki).unwrap();
    assert_eq!(laptop.text("Once"), Some("a\n"));
}

#[test]
fn the_server_holds_no_plaintext() {
    let Some(stack) = stack() else { return };
    let (user, laptop, _desktop, wiki) = two_devices(&stack);
    let recovery = laptop.recovery.unwrap();
    let changes = stack.rows("changes", &format!("wiki_id=eq.{wiki}"));
    assert!(!changes.is_empty());
    let backup = stack.rows("user_key_backups", &format!("user_id=eq.{}", user.id));
    let members = stack.rows("wiki_members", &format!("wiki_id=eq.{wiki}"));
    let stored = serde_json::to_string(&(&changes, &backup, &members)).unwrap();
    for plaintext in [
        "Existing",
        "written before sync",
        "secret-tag",
        recovery.as_str(),
    ] {
        assert!(
            !stored.contains(plaintext),
            "{plaintext:?} reached the server"
        );
        let hex: String = plaintext.bytes().map(|b| format!("{b:02x}")).collect();
        assert!(
            !stored.contains(&hex),
            "{plaintext:?} reached the server as hex"
        );
    }
    for row in &changes {
        let payload = from_bytea(row["payload"].as_str().unwrap()).unwrap();
        assert!(!payload.windows(8).any(|w| w == b"Existing"));
    }
}

#[test]
fn other_accounts_cannot_read_or_write_the_wiki() {
    let Some(stack) = stack() else { return };
    let (_user, mut laptop, _desktop, wiki) = two_devices(&stack);
    let stranger = stack.paid_user();
    let mut intruder = Device::new(&stack, &stranger);
    intruder.session.setup_keys(&intruder.secrets).unwrap();
    assert_eq!(intruder.crypto(wiki).err(), Some(SyncError::Unauthorized));
    let remote = intruder.session.remote().unwrap();
    assert!(super::engine::Remote::pull(&remote, wiki, 0, 10)
        .unwrap()
        .is_empty());

    // Even with the key (as a removed member would have), the server refuses writes.
    let crypto = laptop.crypto(wiki).unwrap();
    let row = (
        vec![0u8; 32],
        crypto.key.seal(wiki.as_bytes(), &[0u8; 32], b"x"),
    );
    let pushed = super::engine::Remote::push(&remote, wiki, Uuid::new_v4(), 1, &[row]);
    assert_eq!(pushed.err(), Some(SyncError::Unauthorized));
}

#[test]
fn a_shared_member_syncs_with_the_owner() {
    let Some(stack) = stack() else { return };
    let (_user, mut laptop, _desktop, wiki) = two_devices(&stack);
    // The friend has no subscription: the owner's covers the shared wiki.
    let friend = stack.free_user();
    let mut phone = Device::new(&stack, &friend);
    phone.session.setup_keys(&phone.secrets).unwrap();
    invite(&mut laptop, wiki, &friend, &mut phone, "editor");

    phone.join(wiki);
    phone.sync(wiki).unwrap();
    assert_eq!(phone.text("Existing"), Some("written before sync"));
    phone.save("From Friend", &[("text", "hi")]);
    phone.sync(wiki).unwrap();
    laptop.sync(wiki).unwrap();
    assert_eq!(laptop.text("From Friend"), Some("hi"));
}

#[test]
fn a_lapsed_owner_falls_back_to_hourly_free_sync() {
    let Some(stack) = stack() else { return };
    let (user, mut laptop, _desktop, wiki) = two_devices(&stack);
    stack.set_entitlement(user.id, "2000-01-01T00:00:00Z");
    laptop.save("While Lapsed", &[("text", "kept")]);
    assert_eq!(laptop.sync(wiki).unwrap().pushed, 1, "the hour's round");

    // Half an hour later: the round's window closed, the next hour has not begun.
    let half_hour_ago = (chrono::Utc::now() - chrono::Duration::minutes(30)).to_rfc3339();
    stack.patch(
        "sync_rounds",
        &format!("user_id=eq.{}", user.id),
        json!({ "started_at": half_hour_ago }),
    );
    laptop.save("Next Hour", &[("text", "waits")]);
    assert!(matches!(
        laptop.sync(wiki),
        Err(SyncError::RateLimited(Some(_)))
    ));
    assert_eq!(store::outbox_len(&laptop.conn, ROOT).unwrap(), 1);

    stack.set_entitlement(user.id, "2099-01-01T00:00:00Z");
    laptop.session.forget_round_limit();
    assert_eq!(laptop.sync(wiki).unwrap().pushed, 1);
}

#[test]
fn free_users_sync_two_wikis_one_round_per_hour() {
    let Some(stack) = stack() else { return };
    let user = stack.free_user();
    let mut laptop = Device::new(&stack, &user);
    laptop.save("First", &[("text", "one")]);
    let first = laptop.enable();
    assert_eq!(laptop.sync(first).unwrap().pushed, 1);
    let second = laptop.session.create_remote_wiki(&laptop.secrets).unwrap();
    assert_eq!(
        laptop.session.create_remote_wiki(&laptop.secrets).err(),
        Some(SyncError::WikiLimit)
    );

    let Err(SyncError::RateLimited(Some(next_at))) = laptop.sync(second) else {
        panic!("the second wiki waits for the next hour")
    };
    let wait = next_at - chrono::Utc::now();
    assert!(wait > chrono::Duration::minutes(59) && wait <= chrono::Duration::minutes(61));
    assert_eq!(
        laptop.session.round_status(second),
        (Some(next_at), Some(1))
    );
    assert!(
        matches!(laptop.sync(first), Err(SyncError::RateLimited(Some(_)))),
        "the wiki that synced waits too"
    );
}

#[test]
fn a_large_wiki_makes_its_first_sync() {
    let Some(stack) = stack() else { return };
    let count: usize = std::env::var("TIDDLY_SYNC_LARGE_COUNT")
        .ok()
        .and_then(|n| n.parse().ok())
        .unwrap_or(10_000);
    let user = stack.paid_user();
    let mut laptop = Device::new(&stack, &user);
    for i in 0..count {
        let title = format!("Note {i}");
        laptop.disk.insert(
            title.clone(),
            [
                ("title".to_string(), title),
                ("text".to_string(), format!("body of note {i}\n")),
            ]
            .into(),
        );
    }
    let started = std::time::Instant::now();
    let wiki = laptop.enable();
    assert_eq!(laptop.sync(wiki).unwrap().pushed, count);
    let pushed_in = started.elapsed();

    let mut desktop = Device::new(&stack, &user);
    desktop
        .session
        .restore_keys(&desktop.secrets, laptop.recovery.as_deref().unwrap())
        .unwrap();
    desktop.join(wiki);
    let started = std::time::Instant::now();
    assert_eq!(desktop.sync(wiki).unwrap().pulled, count);
    eprintln!(
        "{count} tiddlers: link + push {pushed_in:?}, pull {:?}",
        started.elapsed()
    );
    assert_eq!(desktop.disk.len(), count);
}

#[test]
fn images_sync_as_encrypted_storage_assets() {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let Some(stack) = stack() else { return };
    let (_user, mut laptop, mut desktop, wiki) = two_devices(&stack);
    let marker = b"PLAINTEXT-IMAGE-MARKER";
    let bytes: Vec<u8> = marker
        .iter()
        .copied()
        .chain((0..=255u8).cycle().take(200_000))
        .collect();
    let encoded = STANDARD.encode(&bytes);
    laptop.save("Photo.png", &[("type", "image/png"), ("text", &encoded)]);
    laptop.sync(wiki).unwrap();
    desktop.sync(wiki).unwrap();
    assert_eq!(desktop.text("Photo.png"), Some(encoded.as_str()));
    assert_eq!(desktop.disk["Photo.png"]["type"], "image/png");

    // Storage holds one object under the wiki, encrypted; the row stays small.
    let changes = stack.rows(
        "changes",
        &format!("wiki_id=eq.{wiki}&order=sync_id.desc&limit=1"),
    );
    let payload = from_bytea(changes[0]["payload"].as_str().unwrap()).unwrap();
    assert!(payload.len() < 2_000, "the change row only names the asset");
    let listed = stack.list_assets(wiki);
    assert_eq!(listed.len(), 1);
    let stored = stack.download_asset(&listed[0]);
    assert!(stored.len() >= bytes.len());
    assert!(
        !stored.windows(marker.len()).any(|w| w == marker),
        "the stored asset is encrypted"
    );

    // The desktop replaces the image; the laptop gets the new one.
    let replaced = STANDARD.encode(b"second version");
    desktop.save("Photo.png", &[("type", "image/png"), ("text", &replaced)]);
    desktop.sync(wiki).unwrap();
    laptop.sync(wiki).unwrap();
    assert_eq!(laptop.text("Photo.png"), Some(replaced.as_str()));
}

#[test]
fn key_setup_can_be_retried_after_a_lost_response() {
    let Some(stack) = stack() else { return };
    let user = stack.paid_user();
    let mut laptop = Device::new(&stack, &user);
    let lost = laptop.session.setup_keys(&laptop.secrets).unwrap();
    let published = laptop
        .session
        .remote()
        .unwrap()
        .fetch_identity(user.id)
        .unwrap();
    // The response was lost, so the app asks again and shows a new recovery key.
    let shown = laptop.session.setup_keys(&laptop.secrets).unwrap();
    let after_retry = laptop
        .session
        .remote()
        .unwrap()
        .fetch_identity(user.id)
        .unwrap();
    assert_eq!(published, after_retry);
    let devices = laptop
        .session
        .remote()
        .unwrap()
        .fetch_devices(user.id)
        .unwrap();
    assert_eq!(devices.len(), 2, "this device and one recovery device");

    let mut desktop = Device::new(&stack, &user);
    assert!(
        desktop
            .session
            .restore_keys(&desktop.secrets, &lost)
            .is_err(),
        "the unseen key is replaced"
    );
    desktop
        .session
        .restore_keys(&desktop.secrets, &shown)
        .unwrap();
    let laptop_keys = laptop.session.local_keys(&laptop.secrets).unwrap();
    let desktop_keys = desktop.session.local_keys(&desktop.secrets).unwrap();
    assert_eq!(
        laptop_keys.identity.public(),
        desktop_keys.identity.public()
    );
    assert_eq!(Some(laptop_keys.identity.public()), published);
    assert_ne!(
        laptop_keys.device_id, desktop_keys.device_id,
        "each device has its own keys"
    );
}

#[test]
fn syncing_needs_a_signed_in_account() {
    let Some(stack) = stack() else { return };
    let (_user, _laptop, _desktop, wiki) = two_devices(&stack);
    let mut signed_out = SyncSession::default();
    assert_eq!(signed_out.remote().err(), Some(SyncError::Unauthorized));
    let dir = tempfile::tempdir().unwrap();
    let secrets = FileSecretStore::new(dir.path().to_path_buf());
    assert_eq!(
        signed_out.wiki_crypto(&secrets, wiki).err(),
        Some(SyncError::Unauthorized)
    );

    // The anon key alone (no user session) reads nothing and cannot push.
    let anon = super::supabase::SupabaseRemote::new(&stack.url, &stack.anon, &stack.anon);
    let pulled = super::engine::Remote::pull(&anon, wiki, 0, 10);
    if let Ok(rows) = pulled {
        assert!(rows.is_empty());
    }
    let pushed = super::engine::Remote::push(
        &anon,
        wiki,
        Uuid::new_v4(),
        1,
        &[(vec![0; 32], vec![0; 40])],
    );
    assert!(pushed.is_err());
}

#[test]
fn setting_up_keys_again_on_another_device_asks_for_restore() {
    let Some(stack) = stack() else { return };
    let user = stack.paid_user();
    let mut laptop = Device::new(&stack, &user);
    let recovery = laptop.session.setup_keys(&laptop.secrets).unwrap();

    let mut desktop = Device::new(&stack, &user);
    assert_eq!(
        desktop.session.setup_keys(&desktop.secrets).err(),
        Some(SyncError::KeysExist)
    );
    assert_eq!(
        desktop.session.local_keys(&desktop.secrets).err(),
        Some(SyncError::KeysMissing),
        "no unpublished key is left behind, so the app still offers restore"
    );

    desktop
        .session
        .restore_keys(&desktop.secrets, &recovery)
        .unwrap();
}

#[test]
fn devices_publish_and_receive_wiki_keys_through_the_server() {
    use super::crypto::{seal_backup, RecoveryKey, WikiKey};
    use super::identity::{wrap_for_device, DeviceKeys, IdentityKey};
    let Some(stack) = stack() else { return };
    let user = stack.paid_user();
    let remote = super::supabase::SupabaseRemote::new(&stack.url, &stack.anon, &user.token);
    let identity = IdentityKey::generate();
    let (recovery, laptop, phone) = (
        DeviceKeys::generate(),
        DeviceKeys::generate(),
        DeviceKeys::generate(),
    );
    let (recovery_id, laptop_id, phone_id) = (Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4());
    let recovery_cert = identity.certify(user.id, recovery_id, &recovery.public());
    let backup = seal_backup(&RecoveryKey::generate(), b"secrets");
    remote
        .publish_identity(&identity.public(), &recovery_cert, &backup)
        .unwrap();
    remote
        .register_device(&identity.certify(user.id, laptop_id, &laptop.public()))
        .unwrap();
    assert_eq!(
        remote.fetch_identity(user.id).unwrap(),
        Some(identity.public())
    );

    let devices = remote.fetch_devices(user.id).unwrap();
    assert_eq!(devices.len(), 2);
    for cert in &devices {
        cert.verify(&identity.public()).unwrap();
    }

    let key = WikiKey::generate();
    let wrap = |device: &DeviceKeys, wiki: &Uuid| {
        wrap_for_device(&device.public(), wiki.as_bytes(), 1, &key).unwrap()
    };
    let ids: Vec<Uuid> = devices.iter().map(|c| c.device_id).collect();
    // The client picks the wiki id, so even the first wraps bind to it.
    let wiki = Uuid::new_v4();
    let first: Vec<Vec<u8>> = devices
        .iter()
        .map(|c| {
            if c.device_id == recovery_id {
                wrap(&recovery, &wiki)
            } else {
                wrap(&laptop, &wiki)
            }
        })
        .collect();
    assert_eq!(remote.create_device_wiki(wiki, &ids, &first).unwrap(), wiki);
    let (wrapped, version) = remote.fetch_device_wrap(wiki, laptop_id).unwrap().unwrap();
    assert_eq!(version, 1);
    let opened = laptop.unwrap(&wrapped, wiki.as_bytes(), version).unwrap();
    assert_eq!(opened.tiddler_key("t"), key.tiddler_key("t"));

    remote
        .register_device(&identity.certify(user.id, phone_id, &phone.public()))
        .unwrap();
    assert_eq!(remote.fetch_device_wrap(wiki, phone_id).unwrap(), None);
    remote
        .add_device_wraps(wiki, 1, &[phone_id], &[wrap(&phone, &wiki)])
        .unwrap();
    let (wrapped, _) = remote.fetch_device_wrap(wiki, phone_id).unwrap().unwrap();
    assert!(phone.unwrap(&wrapped, wiki.as_bytes(), 1).is_ok());
    assert_eq!(remote.fetch_my_wiki_ids().unwrap(), vec![wiki]);
}

#[test]
fn a_restored_device_gets_its_own_wraps_and_keeps_no_recovery_keys() {
    let Some(stack) = stack() else { return };
    let (user, _laptop, mut desktop, wiki) = two_devices(&stack);
    let desktop_id = desktop.session_device_id();
    let remote = desktop.session.remote().unwrap();
    assert!(
        remote
            .fetch_device_wrap(wiki, desktop_id)
            .unwrap()
            .is_some(),
        "restore wrapped the key for this device"
    );
    // Only this device's own keys stay on it; the recovery keys are gone.
    let stored: Vec<String> = desktop
        .secrets
        .names()
        .unwrap()
        .into_iter()
        .filter(|n| n.starts_with("sync-user-"))
        .collect();
    assert_eq!(stored.len(), 1, "{stored:?}");
    let devices = remote.fetch_devices(user.id).unwrap();
    assert_eq!(devices.len(), 3, "recovery, laptop and desktop");
}

#[test]
fn a_new_device_links_by_approval_from_a_linked_one() {
    let Some(stack) = stack() else { return };
    let user = stack.paid_user();
    let mut laptop = Device::new(&stack, &user);
    laptop.save("Existing", &[("text", "before linking")]);
    let wiki = laptop.enable();
    laptop.sync(wiki).unwrap();

    let mut desktop = Device::new(&stack, &user);
    let code = desktop.session.request_link().unwrap();
    assert!(
        !desktop.session.finish_link(&desktop.secrets).unwrap(),
        "not approved yet"
    );
    assert!(
        laptop
            .session
            .approve_link(&laptop.secrets, "AAAA-AAAA-AAAA")
            .is_err(),
        "a wrong code"
    );
    laptop.session.approve_link(&laptop.secrets, &code).unwrap();
    assert!(desktop.session.finish_link(&desktop.secrets).unwrap());

    desktop.join(wiki);
    desktop.sync(wiki).unwrap();
    assert_eq!(desktop.text("Existing"), Some("before linking"));
    let identity = laptop
        .session
        .local_keys(&laptop.secrets)
        .unwrap()
        .identity
        .public();
    assert_eq!(
        desktop
            .session
            .local_keys(&desktop.secrets)
            .unwrap()
            .identity
            .public(),
        identity
    );
    assert!(
        stack
            .rows("device_link_requests", &format!("user_id=eq.{}", user.id))
            .is_empty(),
        "the request is removed"
    );
}

#[test]
fn approval_refuses_keys_the_server_swapped() {
    let Some(stack) = stack() else { return };
    let user = stack.paid_user();
    let mut laptop = Device::new(&stack, &user);
    laptop.enable();
    let mut desktop = Device::new(&stack, &user);
    let code = desktop.session.request_link().unwrap();
    let swapped = super::identity::DeviceKeys::generate().public();
    stack.patch(
        "device_link_requests",
        &format!("user_id=eq.{}", user.id),
        json!({ "x25519": super::supabase::bytea(&swapped.x25519) }),
    );
    assert!(laptop.session.approve_link(&laptop.secrets, &code).is_err());
    assert_eq!(
        stack
            .rows("devices", &format!("user_id=eq.{}", user.id))
            .len(),
        2,
        "no device was added"
    );
}

#[test]
fn unlinking_a_device_rotates_the_keys_it_could_read() {
    let Some(stack) = stack() else { return };
    let (user, mut laptop, mut desktop, wiki) = two_devices(&stack);
    laptop.save("Before", &[("text", "both devices read this")]);
    laptop.sync(wiki).unwrap();
    let desktop_id = desktop.session_device_id();
    let listed = laptop.session.list_devices(&laptop.secrets).unwrap();
    assert_eq!(listed.len(), 3);
    assert_eq!(listed.iter().filter(|d| d.this_device).count(), 1);
    assert_eq!(listed.iter().filter(|d| d.kind == "recovery").count(), 1);

    laptop
        .session
        .unlink_device(&laptop.secrets, desktop_id)
        .unwrap();
    assert!(laptop
        .session
        .list_devices(&laptop.secrets)
        .unwrap()
        .iter()
        .all(|d| d.id != desktop_id));
    assert_eq!(laptop.crypto(wiki).unwrap().key_version, 2);
    laptop.save("After", &[("text", "not for the unlinked desktop")]);
    laptop.sync(wiki).unwrap();

    desktop.session.forget_wiki_key(wiki);
    assert_eq!(
        desktop.crypto(wiki).err(),
        Some(SyncError::Unauthorized),
        "no key for the unlinked device"
    );
    assert!(stack
        .rows("wiki_device_keys", &format!("device_id=eq.{desktop_id}"))
        .is_empty());

    let mut phone = Device::new(&stack, &user);
    phone
        .session
        .restore_keys(&phone.secrets, laptop.recovery.as_deref().unwrap())
        .unwrap();
    phone.join(wiki);
    phone.sync(wiki).unwrap();
    assert_eq!(phone.text("Existing"), Some("written before sync"));
    assert_eq!(phone.text("Before"), Some("both devices read this"));
    assert_eq!(phone.text("After"), Some("not for the unlinked desktop"));
}

#[test]
fn a_device_holding_an_old_key_is_told_to_fetch_it_again() {
    let Some(stack) = stack() else { return };
    let (_user, mut laptop, mut desktop, wiki) = two_devices(&stack);
    laptop
        .session
        .rotate_wiki_key(&laptop.secrets, wiki)
        .unwrap();
    laptop.save("Rotated", &[("text", "under key 2")]);
    laptop.sync(wiki).unwrap();

    desktop.save("Queued", &[("text", "written under key 1")]);
    assert_eq!(desktop.sync_once(wiki).err(), Some(SyncError::StaleKey));
    desktop.session.forget_wiki_key(wiki);
    desktop.sync_once(wiki).unwrap();
    assert_eq!(desktop.text("Rotated"), Some("under key 2"));
    laptop.sync(wiki).unwrap();
    assert_eq!(laptop.text("Queued"), Some("written under key 1"));
}

#[test]
fn a_changed_member_identity_blocks_key_changes_until_confirmed() {
    let Some(stack) = stack() else { return };
    let (_owner, mut laptop, _desktop, wiki) = two_devices(&stack);
    let friend = stack.free_user();
    let mut phone = Device::new(&stack, &friend);
    phone.session.setup_keys(&phone.secrets).unwrap();
    // First use: adding the friend remembers their identity.
    invite(&mut laptop, wiki, &friend, &mut phone, "editor");
    laptop
        .session
        .rotate_wiki_key(&laptop.secrets, wiki)
        .unwrap();
    let before = laptop
        .session
        .safety_number(&laptop.secrets, friend.id)
        .unwrap();
    assert_eq!(
        before,
        phone
            .session
            .safety_number(&phone.secrets, laptop_user(&mut laptop))
            .unwrap()
    );

    // The server presents another identity for the friend.
    let forged = super::identity::IdentityKey::generate().public();
    stack.patch(
        "account_identities",
        &format!("user_id=eq.{}", friend.id),
        json!({ "identity_key": super::supabase::bytea(&forged) }),
    );
    // The signed list keeps the old identity, which the key log no longer shows.
    assert!(matches!(
        laptop.session.rotate_wiki_key(&laptop.secrets, wiki),
        Err(SyncError::KeyLogMismatch(_))
    ));
    assert_ne!(
        laptop
            .session
            .safety_number(&laptop.secrets, friend.id)
            .unwrap(),
        before
    );

    // Confirming trusts the number, but no device is certified by it to sign in.
    // The number that was on the screen before the swap verifies nothing.
    let (shown, _) = laptop
        .session
        .confirm_identity(&laptop.secrets, friend.id, &before)
        .unwrap()
        .unwrap();
    let confirmed = laptop
        .session
        .confirm_identity(&laptop.secrets, friend.id, &shown);
    assert!(matches!(confirmed, Err(SyncError::Corrupt(_))));
    assert_eq!(
        laptop.session.rotate_wiki_key(&laptop.secrets, wiki).err(),
        Some(SyncError::IdentityChanged(friend.id))
    );
}

fn laptop_user(device: &mut Device) -> Uuid {
    device.session.remote().unwrap().user_id().unwrap()
}

#[test]
fn the_key_log_matches_what_each_account_sees() {
    let Some(stack) = stack() else { return };
    let (_user, mut laptop, mut desktop, _wiki) = two_devices(&stack);
    laptop.session.verify_key_log(&laptop.secrets).unwrap();
    desktop.session.verify_key_log(&desktop.secrets).unwrap();
}

#[test]
fn a_rewritten_key_log_is_noticed() {
    let Some(stack) = stack() else { return };
    let (user, mut laptop, _desktop, _wiki) = two_devices(&stack);
    laptop.session.verify_key_log(&laptop.secrets).unwrap();
    // The log is shared by every test, so instead of rewriting it, give this
    // device a remembered head that the server's history cannot match.
    let name = format!("key-log-head-{}", user.id);
    let mut head =
        super::keylog::Head::from_bytes(&laptop.secrets.get(&name).unwrap().unwrap()).unwrap();
    head.root[0] ^= 1;
    laptop.secrets.set(&name, &head.to_bytes()).unwrap();
    assert!(matches!(
        laptop.session.verify_key_log(&laptop.secrets),
        Err(SyncError::KeyLogMismatch(_))
    ));
}

#[test]
fn an_identity_the_server_swapped_is_noticed_by_its_owner() {
    let Some(stack) = stack() else { return };
    let (user, mut laptop, _desktop, _wiki) = two_devices(&stack);
    let forged = super::identity::IdentityKey::generate().public();
    stack.patch(
        "account_identities",
        &format!("user_id=eq.{}", user.id),
        json!({ "identity_key": super::supabase::bytea(&forged) }),
    );
    assert!(matches!(
        laptop.session.verify_key_log(&laptop.secrets),
        Err(SyncError::KeyLogMismatch(_))
    ));
}

#[test]
fn a_member_who_saw_another_key_log_is_noticed() {
    let Some(stack) = stack() else { return };
    let (_user, mut laptop, mut desktop, wiki) = two_devices(&stack);
    laptop.save("Honest", &[("text", "a")]);
    laptop.sync(wiki).unwrap();
    desktop.sync(wiki).unwrap();

    // The laptop was shown a different log than the desktop sees.
    let mut forked = (*laptop.crypto(wiki).unwrap()).clone();
    forked.key_log_head.root[0] ^= 1;
    laptop.save("After the fork", &[("text", "b")]);
    laptop.sync_with(wiki, &forked).unwrap();
    assert!(matches!(
        desktop.sync(wiki),
        Err(SyncError::KeyLogMismatch(_))
    ));
}

/// The owner invites `user`, who accepts on `device`; the owner then adds
/// them with the wiki key wrapped to their devices.
fn invite(owner: &mut Device, wiki: Uuid, user: &User, device: &mut Device, role: &str) {
    let id = owner
        .session
        .remote()
        .unwrap()
        .invite_member(wiki, &user.email, role)
        .unwrap();
    device.session.remote().unwrap().accept_invite(id).unwrap();
    assert_eq!(device.crypto(wiki).err(), Some(SyncError::Unauthorized));
    confirm(owner, wiki, user.id, role);
}

/// The owner compares the safety number and adds that one account.
fn confirm(owner: &mut Device, wiki: Uuid, user: Uuid, role: &str) {
    let shown = owner.session.safety_number(&owner.secrets, user).unwrap();
    assert_eq!(
        owner
            .session
            .add_accepted_member(&owner.secrets, wiki, user, role, &shown),
        Ok(None)
    );
}

#[test]
fn an_invite_needs_acceptance_and_counts_toward_the_limit() {
    let Some(stack) = stack() else { return };
    let (_user, laptop, _desktop, wiki) = two_devices(&stack);
    let owner = laptop.session.remote().unwrap();
    let friend = stack.free_user();
    owner.invite_member(wiki, &friend.email, "viewer").unwrap();
    for i in 0..9 {
        owner
            .invite_member(
                wiki,
                &format!("seat-{i}-{}@test.local", Uuid::new_v4()),
                "viewer",
            )
            .unwrap();
    }
    let refused = owner.invite_member(
        wiki,
        &format!("eleventh-{}@test.local", Uuid::new_v4()),
        "viewer",
    );
    assert!(refused.is_err(), "the eleventh invite is refused");
    let mut laptop = laptop;
    assert!(
        laptop
            .session
            .add_accepted_member(&laptop.secrets, wiki, friend.id, "editor", "")
            .is_err(),
        "nobody accepted yet"
    );
}

#[test]
fn removing_a_member_rotates_the_key_for_everyone_else() {
    let Some(stack) = stack() else { return };
    let (_owner, mut laptop, _desktop, wiki) = two_devices(&stack);
    let (friend, former) = (stack.free_user(), stack.free_user());
    let mut phone = Device::new(&stack, &friend);
    let friend_recovery = phone.session.setup_keys(&phone.secrets).unwrap();
    let mut tablet = Device::new(&stack, &former);
    tablet.session.setup_keys(&tablet.secrets).unwrap();
    invite(&mut laptop, wiki, &friend, &mut phone, "editor");
    invite(&mut laptop, wiki, &former, &mut tablet, "viewer");
    phone.join(wiki);
    tablet.join(wiki);
    phone.save("Before", &[("text", "shared")]);
    phone.sync(wiki).unwrap();
    tablet.sync(wiki).unwrap();
    assert_eq!(tablet.text("Before"), Some("shared"));

    laptop
        .session
        .remove_member(&laptop.secrets, wiki, former.id)
        .unwrap();
    assert_eq!(laptop.crypto(wiki).unwrap().key_version, 2);
    laptop.save("After", &[("text", "not for the former member")]);
    laptop.sync(wiki).unwrap();

    phone.sync(wiki).unwrap();
    assert_eq!(phone.text("After"), Some("not for the former member"));
    tablet.session.forget_wiki_key(wiki);
    assert_eq!(tablet.crypto(wiki).err(), Some(SyncError::Unauthorized));

    // A new device of the remaining member reads across the rotation.
    let mut desk = Device::new(&stack, &friend);
    desk.session
        .restore_keys(&desk.secrets, &friend_recovery)
        .unwrap();
    desk.join(wiki);
    desk.sync(wiki).unwrap();
    assert_eq!(desk.text("Existing"), Some("written before sync"));
    assert_eq!(desk.text("After"), Some("not for the former member"));
}

#[test]
fn members_see_each_other_and_invitees_see_their_invites() {
    let Some(stack) = stack() else { return };
    let (owner, mut laptop, _desktop, wiki) = two_devices(&stack);
    let friend = stack.free_user();
    let mut phone = Device::new(&stack, &friend);
    phone.session.setup_keys(&phone.secrets).unwrap();
    let remote = laptop.session.remote().unwrap();
    let invite_id = remote.invite_member(wiki, &friend.email, "viewer").unwrap();

    let open = remote.fetch_wiki_invites(wiki).unwrap();
    assert_eq!(open.len(), 1);
    assert_eq!(
        (
            open[0].email.as_str(),
            open[0].role.as_str(),
            open[0].accepted
        ),
        (friend.email.as_str(), "viewer", false)
    );
    let mine = phone.session.remote().unwrap().fetch_my_invites().unwrap();
    assert_eq!(mine.len(), 1);
    assert_eq!(
        (mine[0].id, mine[0].wiki_id, mine[0].role.as_str()),
        (invite_id, wiki, "viewer")
    );

    phone
        .session
        .remote()
        .unwrap()
        .accept_invite(invite_id)
        .unwrap();
    // The invited person sees the number the owner sees, before being added.
    let mine = phone.session.remote().unwrap().fetch_my_invites().unwrap();
    assert_eq!(mine[0].invited_by, Some(owner.id));
    assert_eq!(
        phone.session.safety_number(&phone.secrets, owner.id),
        laptop.session.safety_number(&laptop.secrets, friend.id)
    );
    let remote = laptop.session.remote().unwrap();
    confirm(&mut laptop, wiki, friend.id, "viewer");
    let members = phone
        .session
        .remote()
        .unwrap()
        .fetch_member_directory(wiki)
        .unwrap();
    assert_eq!(members.len(), 2);
    let me = members.iter().find(|m| m.is_me).unwrap();
    assert_eq!(
        (me.user_id, me.role.as_str(), me.display_name.as_str()),
        (friend.id, "viewer", friend.email.as_str())
    );
    assert!(members
        .iter()
        .any(|m| m.user_id == owner.id && m.role == "owner"));

    let cancelled = remote
        .invite_member(wiki, "nobody@test.local", "editor")
        .unwrap();
    remote.cancel_invite(cancelled).unwrap();
    assert!(remote.fetch_wiki_invites(wiki).unwrap().is_empty());
}

#[test]
fn members_open_each_others_presence_and_a_removed_member_cannot_post() {
    let Some(stack) = stack() else { return };
    let (owner, mut laptop, _desktop, wiki) = two_devices(&stack);
    let friend = stack.free_user();
    let mut phone = Device::new(&stack, &friend);
    phone.session.setup_keys(&phone.secrets).unwrap();
    let invite = laptop
        .session
        .remote()
        .unwrap()
        .invite_member(wiki, &friend.email, "editor")
        .unwrap();
    phone
        .session
        .remote()
        .unwrap()
        .accept_invite(invite)
        .unwrap();
    confirm(&mut laptop, wiki, friend.id, "editor");
    let now = 1_800_000_000_000;

    let from_owner = {
        let crypto = laptop.session.wiki_crypto(&laptop.secrets, wiki).unwrap();
        super::presence::seal(&crypto, br#"{"editing":"Plan"}"#, now).unwrap()
    };
    let seen = {
        let crypto = phone.session.wiki_crypto(&phone.secrets, wiki).unwrap();
        super::presence::open(&crypto, &from_owner, now).unwrap()
    };
    assert_eq!(
        (seen.user_id, seen.state.as_slice()),
        (owner.id, br#"{"editing":"Plan"}"#.as_slice())
    );

    let from_friend = {
        let crypto = phone.session.wiki_crypto(&phone.secrets, wiki).unwrap();
        super::presence::seal(&crypto, b"{}", now).unwrap()
    };
    laptop
        .session
        .remove_member(&laptop.secrets, wiki, friend.id)
        .unwrap();
    laptop.session.forget_wiki_key(wiki);
    let crypto = laptop.session.wiki_crypto(&laptop.secrets, wiki).unwrap();
    assert!(matches!(
        super::presence::open(&crypto, &from_friend, now),
        Err(SyncError::Corrupt(_))
    ));
}

#[test]
fn a_new_synced_wiki_gets_its_slug_and_name() {
    let Some(stack) = stack() else { return };
    let user = stack.paid_user();
    let mut laptop = Device::new(&stack, &user);
    let first = laptop.enable();
    assert_eq!(
        laptop
            .session
            .set_wiki_name(&laptop.secrets, first, "My Thesis")
            .unwrap(),
        "my-thesis"
    );
    let second = laptop.session.create_remote_wiki(&laptop.secrets).unwrap();
    assert_eq!(
        laptop
            .session
            .set_wiki_name(&laptop.secrets, second, "My thesis")
            .unwrap(),
        "my-thesis-2",
        "a taken slug moves on to the next candidate"
    );

    let row = &stack.rows("wiki_metadata", &format!("wiki_id=eq.{first}"))[0];
    let sealed = super::supabase::from_bytea(row["ciphertext"].as_str().unwrap()).unwrap();
    let crypto = laptop.crypto(first).unwrap();
    assert_eq!(
        crypto.key.open_metadata(first.as_bytes(), &sealed).unwrap(),
        br#"{"name":"My Thesis"}"#
    );
    assert!(
        !String::from_utf8_lossy(&sealed).contains("Thesis"),
        "the sealed copy holds no plaintext"
    );
    let wiki = &stack.rows("wikis", &format!("id=eq.{first}"))[0];
    assert_eq!(
        wiki["name"], "My Thesis",
        "the dashboard reads the plaintext name"
    );
}

#[test]
fn notes_over_the_response_limit_reach_a_second_device() {
    let Some(stack) = stack() else { return };
    let user = stack.paid_user();
    let mut laptop = Device::new(&stack, &user);
    let medium = "a medium note ".repeat(4_000);
    for i in 0..200 {
        laptop.save(&format!("Note {i}"), &[("text", &medium)]);
    }
    laptop.save("Big", &[("text", &"a big note".repeat(500_000))]);
    let wiki = laptop.enable();
    assert_eq!(laptop.sync(wiki).unwrap().pushed, 201);

    let mut desktop = Device::new(&stack, &user);
    let recovery = laptop.recovery.as_deref().unwrap();
    desktop
        .session
        .restore_keys(&desktop.secrets, recovery)
        .unwrap();
    desktop.join(wiki);
    assert_eq!(desktop.sync(wiki).unwrap().pulled, 201);
    assert_eq!(desktop.disk, laptop.disk);
}
