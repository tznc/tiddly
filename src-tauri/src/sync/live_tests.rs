//! Two devices syncing through a real Supabase stack. Skipped unless
//! `TIDDLY_SUPABASE_URL`, `TIDDLY_SUPABASE_ANON_KEY` and
//! `TIDDLY_SUPABASE_SERVICE_KEY` are set; `scripts/sync-live-test.sh` runs
//! them against the local stack (`npx supabase start`).

use std::collections::BTreeMap;
use std::sync::Arc;

use rusqlite::Connection;
use serde_json::{json, Value};
use tempfile::TempDir;
use uuid::Uuid;

use super::change::Change;
use super::crypto::wrap_wiki_key_for;
use super::engine::{sync_wiki, SyncError, SyncReport, WikiCrypto};
use super::local::{self, Merge};
use super::session::{Auth, FileSecretStore, SyncSession};
use super::store;
use super::supabase::from_bytea;
use crate::TwFields;

const ROOT: &str = "/wiki";
const PASSPHRASE: &str = "correct horse battery staple";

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
            .header("prefer", "resolution=merge-duplicates,return=representation")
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
        let mut response = ureq::get(&format!("{}/storage/v1/object/authenticated/wiki-assets/{object}", self.url))
            .header("apikey", &self.service)
            .header("authorization", &format!("Bearer {}", self.service))
            .call()
            .unwrap();
        response.body_mut().with_config().limit(64 << 20).read_to_vec().unwrap()
    }
}

/// One app install: its own registry database, secret store and session.
struct Device {
    conn: Connection,
    _secrets_dir: TempDir,
    secrets: FileSecretStore,
    session: SyncSession,
    disk: BTreeMap<String, TwFields>,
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
        }
    }

    fn crypto(&mut self, wiki: Uuid) -> Result<Arc<WikiCrypto>, SyncError> {
        self.session.wiki_crypto(&self.secrets, wiki)
    }

    /// First device: keys, a remote wiki, and every local tiddler queued.
    fn enable(&mut self) -> Uuid {
        self.session.setup_keys(&self.secrets, PASSPHRASE).unwrap();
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
        local::record_save(&self.conn, ROOT, title, self.disk.get(title), &new, now_ms()).unwrap();
        self.disk.insert(title.into(), new);
    }

    fn delete(&mut self, title: &str) {
        local::record_delete(&self.conn, ROOT, title, now_ms()).unwrap();
        self.disk.remove(title);
    }

    fn sync(&mut self, wiki: Uuid) -> Result<SyncReport, SyncError> {
        let crypto = self.crypto(wiki)?;
        let remote = self.session.remote()?;
        let Self { conn, disk, .. } = self;
        sync_wiki(conn, ROOT, &remote, &crypto, 200, &mut |change: &Change| {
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
    laptop.save("Existing", &[("text", "written before sync"), ("tags", "secret-tag")]);
    let wiki = laptop.enable();
    laptop.sync(wiki).unwrap();
    let mut desktop = Device::new(stack, &user);
    desktop.session.restore_keys(&desktop.secrets, PASSPHRASE).unwrap();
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
fn concurrent_offline_edits_converge_and_keep_both() {
    let Some(stack) = stack() else { return };
    let (_user, mut laptop, mut desktop, wiki) = two_devices(&stack);
    laptop.save("Shared", &[("text", "line one\n")]);
    laptop.sync(wiki).unwrap();
    desktop.sync(wiki).unwrap();

    laptop.save("Shared", &[("text", "line one\nfrom laptop\n"), ("caption", "L")]);
    desktop.save("Shared", &[("text", "from desktop\nline one\n"), ("caption", "D")]);
    laptop.sync(wiki).unwrap();
    desktop.sync(wiki).unwrap();
    laptop.sync(wiki).unwrap();

    assert_eq!(laptop.disk["Shared"], desktop.disk["Shared"]);
    let text = laptop.text("Shared").unwrap();
    assert!(text.contains("from laptop") && text.contains("from desktop"), "{text:?}");
    assert_eq!(laptop.disk["Shared"]["caption"], "D", "later field edit wins");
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
    let (user, _laptop, _desktop, wiki) = two_devices(&stack);
    let changes = stack.rows("changes", &format!("wiki_id=eq.{wiki}"));
    assert!(!changes.is_empty());
    let backup = stack.rows("user_key_backups", &format!("user_id=eq.{}", user.id));
    let members = stack.rows("wiki_members", &format!("wiki_id=eq.{wiki}"));
    let stored = serde_json::to_string(&(&changes, &backup, &members)).unwrap();
    for plaintext in ["Existing", "written before sync", "secret-tag", PASSPHRASE] {
        assert!(!stored.contains(plaintext), "{plaintext:?} reached the server");
        let hex: String = plaintext.bytes().map(|b| format!("{b:02x}")).collect();
        assert!(!stored.contains(&hex), "{plaintext:?} reached the server as hex");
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
    intruder.session.setup_keys(&intruder.secrets, PASSPHRASE).unwrap();
    assert_eq!(intruder.crypto(wiki).err(), Some(SyncError::Unauthorized));
    let remote = intruder.session.remote().unwrap();
    assert!(super::engine::Remote::pull(&remote, wiki, 0, 10).unwrap().is_empty());

    // Even with the key (as a removed member would have), the server refuses writes.
    let crypto = laptop.crypto(wiki).unwrap();
    let row = (vec![0u8; 32], crypto.key.seal(wiki.as_bytes(), &[0u8; 32], b"x"));
    let pushed = super::engine::Remote::push(&remote, wiki, Uuid::new_v4(), 1, &[row]);
    assert_eq!(pushed.err(), Some(SyncError::Unauthorized));
}

#[test]
fn a_shared_member_syncs_with_the_owner() {
    let Some(stack) = stack() else { return };
    let (_user, mut laptop, _desktop, wiki) = two_devices(&stack);
    let friend = stack.free_user();
    let mut phone = Device::new(&stack, &friend);
    phone.session.setup_keys(&phone.secrets, PASSPHRASE).unwrap();

    let owner = laptop.session.remote().unwrap();
    let invite = owner.invite_member(wiki, &friend.email, "editor").unwrap();
    phone.session.remote().unwrap().accept_invite(invite).unwrap();
    let friend_key = owner.fetch_public_key(friend.id).unwrap().unwrap();
    let crypto = laptop.crypto(wiki).unwrap();
    owner
        .add_member(wiki, friend.id, "editor", &wrap_wiki_key_for(&friend_key, wiki.as_bytes(), crypto.key_version, &crypto.key), crypto.key_version)
        .unwrap();

    phone.join(wiki);
    phone.sync(wiki).unwrap();
    assert_eq!(phone.text("Existing"), Some("written before sync"));
    phone.save("From Friend", &[("text", "hi")]);
    phone.sync(wiki).unwrap();
    laptop.sync(wiki).unwrap();
    assert_eq!(laptop.text("From Friend"), Some("hi"));
}

#[test]
fn a_lapsed_subscription_stops_sync_and_keeps_the_outbox() {
    let Some(stack) = stack() else { return };
    let (user, mut laptop, _desktop, wiki) = two_devices(&stack);
    stack.set_entitlement(user.id, "2000-01-01T00:00:00Z");
    laptop.save("While Lapsed", &[("text", "kept")]);
    assert_eq!(laptop.sync(wiki).err(), Some(SyncError::PaymentRequired));
    assert_eq!(store::outbox_len(&laptop.conn, ROOT).unwrap(), 1);

    stack.set_entitlement(user.id, "2099-01-01T00:00:00Z");
    assert_eq!(laptop.sync(wiki).unwrap().pushed, 1);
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
    desktop.session.restore_keys(&desktop.secrets, PASSPHRASE).unwrap();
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
    let bytes: Vec<u8> = marker.iter().copied().chain((0..=255u8).cycle().take(200_000)).collect();
    let encoded = STANDARD.encode(&bytes);
    laptop.save("Photo.png", &[("type", "image/png"), ("text", &encoded)]);
    laptop.sync(wiki).unwrap();
    desktop.sync(wiki).unwrap();
    assert_eq!(desktop.text("Photo.png"), Some(encoded.as_str()));
    assert_eq!(desktop.disk["Photo.png"]["type"], "image/png");

    // Storage holds one object under the wiki, encrypted; the row stays small.
    let changes = stack.rows("changes", &format!("wiki_id=eq.{wiki}&order=sync_id.desc&limit=1"));
    let payload = from_bytea(changes[0]["payload"].as_str().unwrap()).unwrap();
    assert!(payload.len() < 2_000, "the change row only names the asset");
    let listed = stack.list_assets(wiki);
    assert_eq!(listed.len(), 1);
    let stored = stack.download_asset(&listed[0]);
    assert!(stored.len() >= bytes.len());
    assert!(!stored.windows(marker.len()).any(|w| w == marker), "the stored asset is encrypted");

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
    laptop.session.setup_keys(&laptop.secrets, PASSPHRASE).unwrap();
    let published = laptop.session.remote().unwrap().fetch_public_key(user.id).unwrap();
    // The response was lost, so the app asks again.
    laptop.session.setup_keys(&laptop.secrets, PASSPHRASE).unwrap();
    let after_retry = laptop.session.remote().unwrap().fetch_public_key(user.id).unwrap();
    assert_eq!(published, after_retry);

    let mut desktop = Device::new(&stack, &user);
    desktop.session.restore_keys(&desktop.secrets, PASSPHRASE).unwrap();
    let laptop_key = laptop.session.user_keys(&laptop.secrets).unwrap().public_key();
    let desktop_key = desktop.session.user_keys(&desktop.secrets).unwrap().public_key();
    assert_eq!(laptop_key, desktop_key);
    assert_eq!(Some(laptop_key), published);
}

#[test]
fn syncing_needs_a_signed_in_account() {
    let Some(stack) = stack() else { return };
    let (_user, _laptop, _desktop, wiki) = two_devices(&stack);
    let mut signed_out = SyncSession::default();
    assert_eq!(signed_out.remote().err(), Some(SyncError::Unauthorized));
    let dir = tempfile::tempdir().unwrap();
    let secrets = FileSecretStore::new(dir.path().to_path_buf());
    assert_eq!(signed_out.wiki_crypto(&secrets, wiki).err(), Some(SyncError::Unauthorized));

    // The anon key alone (no user session) reads nothing and cannot push.
    let anon = super::supabase::SupabaseRemote::new(&stack.url, &stack.anon, &stack.anon);
    let pulled = super::engine::Remote::pull(&anon, wiki, 0, 10);
    if let Ok(rows) = pulled {
        assert!(rows.is_empty());
    }
    let pushed = super::engine::Remote::push(&anon, wiki, Uuid::new_v4(), 1, &[(vec![0; 32], vec![0; 40])]);
    assert!(pushed.is_err());
}

#[test]
fn setting_up_keys_again_on_another_device_asks_for_restore() {
    let Some(stack) = stack() else { return };
    let user = stack.paid_user();
    let mut laptop = Device::new(&stack, &user);
    laptop.session.setup_keys(&laptop.secrets, PASSPHRASE).unwrap();

    let mut desktop = Device::new(&stack, &user);
    assert_eq!(
        desktop.session.setup_keys(&desktop.secrets, "another passphrase").err(),
        Some(SyncError::KeysExist)
    );
    assert_eq!(
        desktop.session.user_keys(&desktop.secrets).err(),
        Some(SyncError::KeysMissing),
        "no unpublished key is left behind, so the app still offers restore"
    );

    desktop.session.restore_keys(&desktop.secrets, PASSPHRASE).unwrap();
}

/// Invite, accept, wrap the key, join.
fn share(owner: &mut Device, wiki: Uuid, user: &User, device: &mut Device, role: &str) {
    let remote = owner.session.remote().unwrap();
    let invite = remote.invite_member(wiki, &user.email, role).unwrap();
    device.session.remote().unwrap().accept_invite(invite).unwrap();
    let public_key = remote.fetch_public_key(user.id).unwrap().unwrap();
    let crypto = owner.crypto(wiki).unwrap();
    remote
        .add_member(wiki, user.id, role, &wrap_wiki_key_for(&public_key, wiki.as_bytes(), crypto.key_version, &crypto.key), crypto.key_version)
        .unwrap();
    device.join(wiki);
}

#[test]
fn removing_a_member_rotates_the_key_for_everyone_else() {
    let Some(stack) = stack() else { return };
    let (_owner, mut laptop, _desktop, wiki) = two_devices(&stack);
    let (friend, former) = (stack.free_user(), stack.free_user());
    let mut phone = Device::new(&stack, &friend);
    phone.session.setup_keys(&phone.secrets, PASSPHRASE).unwrap();
    let mut tablet = Device::new(&stack, &former);
    tablet.session.setup_keys(&tablet.secrets, PASSPHRASE).unwrap();
    share(&mut laptop, wiki, &friend, &mut phone, "editor");
    share(&mut laptop, wiki, &former, &mut tablet, "viewer");
    phone.save("Before", &[("text", "shared")]);
    phone.sync(wiki).unwrap();
    tablet.sync(wiki).unwrap();
    assert_eq!(tablet.text("Before"), Some("shared"));

    laptop.session.revoke_member(&laptop.secrets, wiki, former.id).unwrap();
    assert_eq!(laptop.crypto(wiki).unwrap().key_version, 2);
    laptop.save("After", &[("text", "not for the former member")]);
    laptop.sync(wiki).unwrap();
    assert!(stack.rows("wiki_members", &format!("user_id=eq.{}", former.id)).is_empty());

    phone.save("Queued", &[("text", "written under the old key")]);
    assert_eq!(phone.sync(wiki).err(), Some(SyncError::StaleKey));
    phone.session.forget_wiki_key(wiki);
    phone.sync(wiki).unwrap();
    assert_eq!(phone.text("After"), Some("not for the former member"));
    laptop.sync(wiki).unwrap();
    assert_eq!(laptop.text("Queued"), Some("written under the old key"));

    tablet.session.forget_wiki_key(wiki);
    assert_eq!(tablet.crypto(wiki).err(), Some(SyncError::Unauthorized));
    let remote = tablet.session.remote().unwrap();
    assert!(super::engine::Remote::pull(&remote, wiki, 0, 10).unwrap().is_empty());

    let mut desk = Device::new(&stack, &friend);
    desk.session.restore_keys(&desk.secrets, PASSPHRASE).unwrap();
    desk.join(wiki);
    desk.sync(wiki).unwrap();
    assert_eq!(desk.text("Existing"), Some("written before sync"));
    assert_eq!(desk.text("Before"), Some("shared"));
    assert_eq!(desk.text("After"), Some("not for the former member"));
}

#[test]
fn a_device_refuses_a_key_older_than_one_it_has_seen() {
    let Some(stack) = stack() else { return };
    let (_owner, mut laptop, _desktop, wiki) = two_devices(&stack);
    let (friend, former) = (stack.free_user(), stack.free_user());
    let mut phone = Device::new(&stack, &friend);
    phone.session.setup_keys(&phone.secrets, PASSPHRASE).unwrap();
    let mut tablet = Device::new(&stack, &former);
    tablet.session.setup_keys(&tablet.secrets, PASSPHRASE).unwrap();
    share(&mut laptop, wiki, &friend, &mut phone, "editor");
    share(&mut laptop, wiki, &former, &mut tablet, "viewer");
    let filter = format!("wiki_id=eq.{wiki}&user_id=eq.{}", friend.id);
    let old_row = stack.rows("wiki_members", &filter).remove(0);

    laptop.session.revoke_member(&laptop.secrets, wiki, former.id).unwrap();
    phone.session.forget_wiki_key(wiki);
    assert_eq!(phone.crypto(wiki).unwrap().key_version, 2);

    // The server serves the friend's pre-rotation key again, under either label.
    for version in [1, 2] {
        stack.patch(
            "wiki_members",
            &filter,
            json!({ "wrapped_key": old_row["wrapped_key"], "key_version": version }),
        );
        phone.session.forget_wiki_key(wiki);
        assert!(matches!(phone.crypto(wiki).err(), Some(SyncError::Corrupt(_))), "label {version}");
    }
}
