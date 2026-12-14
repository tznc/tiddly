//! Sync against a real local Supabase stack (`npx supabase start` at the repo
//! root). Skipped unless TIDDLY_SUPABASE_URL is set, e.g.
//! `TIDDLY_SUPABASE_URL=http://127.0.0.1:54321 cargo test --test sync_supabase_test`.
//! Keys default to the Supabase CLI's well-known local demo keys.

use std::collections::BTreeMap;

use rusqlite::Connection;
use serde_json::{json, Value};
use tiddly_lib::sync::crypto::{wrap_wiki_key, UserKeypair, WikiKey};
use tiddly_lib::sync::engine::{sync_wiki, SyncError, WikiCrypto};
use tiddly_lib::sync::local::{self, Merge};
use tiddly_lib::sync::supabase::SupabaseRemote;
use tiddly_lib::TwFields;
use uuid::Uuid;

const LOCAL_ANON_KEY: &str = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const LOCAL_SERVICE_KEY: &str = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";
const ROOT: &str = "/wiki";

struct Stack {
    url: String,
    anon: String,
    service: String,
}

fn stack() -> Option<Stack> {
    let url = std::env::var("TIDDLY_SUPABASE_URL").ok()?;
    let env = |name: &str, default: &str| std::env::var(name).unwrap_or_else(|_| default.into());
    Some(Stack {
        url,
        anon: env("TIDDLY_SUPABASE_ANON_KEY", LOCAL_ANON_KEY),
        service: env("TIDDLY_SUPABASE_SERVICE_KEY", LOCAL_SERVICE_KEY),
    })
}

fn post(url: &str, key: &str, token: &str, body: Value) -> Value {
    let mut res = ureq::post(url)
        .header("apikey", key)
        .header("authorization", &format!("Bearer {token}"))
        .header("prefer", "return=representation")
        .send_json(body)
        .unwrap_or_else(|e| panic!("POST {url}: {e}"));
    res.body_mut().read_json().unwrap_or(Value::Null)
}

/// Signs up a user and returns (user id, access token).
fn sign_up(s: &Stack, paid: bool) -> (String, String) {
    let email = format!("sync-{}@test.local", Uuid::new_v4());
    let session = post(
        &format!("{}/auth/v1/signup", s.url),
        &s.anon,
        &s.anon,
        json!({ "email": email, "password": "password123" }),
    );
    let user_id = session["user"]["id"].as_str().unwrap().to_string();
    if paid {
        post(
            &format!("{}/rest/v1/entitlements", s.url),
            &s.service,
            &s.service,
            json!({ "user_id": user_id, "status": "active", "current_period_end": "2099-01-01T00:00:00Z" }),
        );
    }
    (
        user_id,
        session["access_token"].as_str().unwrap().to_string(),
    )
}

struct Device {
    conn: Connection,
    disk: BTreeMap<String, TwFields>,
    remote: SupabaseRemote,
}

impl Device {
    fn new(s: &Stack, token: &str, wiki_id: Uuid) -> Self {
        let conn = Connection::open_in_memory().unwrap();
        local::init_schema(&conn).unwrap();
        local::link_wiki(&conn, ROOT, wiki_id, &[], 1).unwrap();
        Self {
            conn,
            disk: BTreeMap::new(),
            remote: SupabaseRemote::new(&s.url, &s.anon, token),
        }
    }

    fn save(&mut self, title: &str, text: &str, wall_ms: u64) {
        let new: TwFields = [
            ("title".to_string(), title.to_string()),
            ("text".to_string(), text.to_string()),
        ]
        .into();
        local::record_save(&self.conn, ROOT, title, self.disk.get(title), &new, wall_ms).unwrap();
        self.disk.insert(title.into(), new);
    }

    fn sync(&mut self, crypto: &WikiCrypto) -> Result<(usize, usize), SyncError> {
        let Self { conn, disk, remote } = self;
        let report = sync_wiki(conn, ROOT, remote, crypto, 50, &mut |change| {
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
        })?;
        Ok((report.pushed, report.pulled))
    }
}

#[test]
fn two_members_sync_a_shared_wiki_through_supabase() {
    let Some(s) = stack() else {
        return eprintln!("TIDDLY_SUPABASE_URL not set; skipping");
    };
    let (_, owner_token) = sign_up(&s, true);
    let (member_id, member_token) = sign_up(&s, true);
    let member_keys = UserKeypair::generate();
    let owner_keys = UserKeypair::generate();

    let key = WikiKey::generate();
    let owner_api = SupabaseRemote::new(&s.url, &s.anon, &owner_token);
    let wiki_id = owner_api
        .create_wiki(&wrap_wiki_key(&owner_keys.public_key(), &key))
        .unwrap();
    owner_api
        .add_member(
            wiki_id,
            member_id.parse().unwrap(),
            "editor",
            &wrap_wiki_key(&member_keys.public_key(), &key),
        )
        .unwrap();

    let owner_crypto = WikiCrypto {
        wiki_id,
        key,
        key_version: 1,
    };
    let mut owner = Device::new(&s, &owner_token, wiki_id);
    owner.save("Shared Note", "from owner", 10);
    owner.save("Second", "x", 11);
    assert_eq!(owner.sync(&owner_crypto).unwrap(), (2, 2));

    // The member fetches the wiki key the owner wrapped for them.
    let (wrapped, _) = SupabaseRemote::new(&s.url, &s.anon, &member_token)
        .fetch_wrapped_key(wiki_id)
        .unwrap();
    let member_key = member_keys.unwrap_wiki_key(&wrapped).unwrap();
    let member_crypto = WikiCrypto {
        wiki_id,
        key: member_key,
        key_version: 1,
    };
    let mut member = Device::new(&s, &member_token, wiki_id);
    member.save("Shared Note", "member edit, later", 20);
    assert_eq!(member.sync(&member_crypto).unwrap(), (1, 3));
    owner.sync(&owner_crypto).unwrap();

    for device in [&owner, &member] {
        assert_eq!(device.disk["Shared Note"]["text"], "member edit, later");
        assert_eq!(device.disk["Second"]["text"], "x");
    }
}

#[test]
fn a_free_account_is_refused_with_payment_required() {
    let Some(s) = stack() else {
        return eprintln!("TIDDLY_SUPABASE_URL not set; skipping");
    };
    let (_, token) = sign_up(&s, false);
    let crypto = WikiCrypto {
        wiki_id: Uuid::new_v4(),
        key: WikiKey::generate(),
        key_version: 1,
    };
    let mut device = Device::new(&s, &token, crypto.wiki_id);
    device.save("Note", "hi", 10);
    assert_eq!(
        device.sync(&crypto).unwrap_err(),
        SyncError::PaymentRequired
    );
}

#[test]
fn keys_back_up_and_restore_on_a_new_device() {
    let Some(s) = stack() else {
        return eprintln!("TIDDLY_SUPABASE_URL not set; skipping");
    };
    let (user_id, token) = sign_up(&s, true);
    let api = SupabaseRemote::new(&s.url, &s.anon, &token);
    assert_eq!(api.user_id().unwrap().to_string(), user_id);
    assert!(api.fetch_key_backup().unwrap().is_none());

    let keys = UserKeypair::generate();
    let backup = keys
        .backup(
            "recovery words",
            tiddly_lib::sync::crypto::KdfParams::new_default(),
        )
        .unwrap();
    api.upload_keys(&keys.public_key(), &backup).unwrap();
    assert_eq!(
        api.fetch_public_key(api.user_id().unwrap()).unwrap(),
        Some(keys.public_key())
    );

    let fetched = api.fetch_key_backup().unwrap().expect("backup stored");
    let restored = UserKeypair::restore("recovery words", &fetched).unwrap();
    assert_eq!(restored.public_key(), keys.public_key());
}

#[test]
fn owner_creates_a_wiki_and_shares_its_key() {
    let Some(s) = stack() else {
        return eprintln!("TIDDLY_SUPABASE_URL not set; skipping");
    };
    let (_, owner_token) = sign_up(&s, true);
    let (member_id, member_token) = sign_up(&s, true);
    let owner = SupabaseRemote::new(&s.url, &s.anon, &owner_token);
    let member = SupabaseRemote::new(&s.url, &s.anon, &member_token);
    let (owner_keys, member_keys) = (UserKeypair::generate(), UserKeypair::generate());

    let key = WikiKey::generate();
    let wiki_id = owner
        .create_wiki(&wrap_wiki_key(&owner_keys.public_key(), &key))
        .unwrap();
    let member_uuid: Uuid = member_id.parse().unwrap();
    owner
        .add_member(
            wiki_id,
            member_uuid,
            "editor",
            &wrap_wiki_key(&member_keys.public_key(), &key),
        )
        .unwrap();

    let (wrapped, version) = member.fetch_wrapped_key(wiki_id).unwrap();
    assert_eq!(version, 1);
    let member_key = member_keys.unwrap_wiki_key(&wrapped).unwrap();
    assert_eq!(member_key.tiddler_key("t"), key.tiddler_key("t"));
    assert_eq!(
        member
            .add_member(wiki_id, member_uuid, "owner", &wrapped)
            .unwrap_err(),
        SyncError::Unauthorized
    );
}

#[test]
fn session_sets_up_keys_creates_a_wiki_and_a_second_device_restores_access() {
    use tiddly_lib::sync::session::{Auth, FileSecretStore, SyncSession};
    let Some(s) = stack() else {
        return eprintln!("TIDDLY_SUPABASE_URL not set; skipping");
    };
    let (_, token) = sign_up(&s, true);
    let laptop_dir = tempfile::tempdir().unwrap();
    let phone_dir = tempfile::tempdir().unwrap();
    let (laptop_secrets, phone_secrets) = (
        FileSecretStore::new(laptop_dir.path().into()),
        FileSecretStore::new(phone_dir.path().into()),
    );

    let mut laptop = SyncSession::default();
    laptop.set_auth(Some(Auth::new(&s.url, &s.anon, &token)));
    laptop
        .setup_keys(&laptop_secrets, "recovery words")
        .unwrap();
    let wiki_id = laptop.create_remote_wiki(&laptop_secrets).unwrap();
    let laptop_key = laptop.wiki_crypto(&laptop_secrets, wiki_id).unwrap();

    let mut phone = SyncSession::default();
    phone.set_auth(Some(Auth::new(&s.url, &s.anon, &token)));
    assert_eq!(
        phone.wiki_crypto(&phone_secrets, wiki_id).err(),
        Some(SyncError::KeysMissing)
    );
    assert!(phone.restore_keys(&phone_secrets, "wrong words").is_err());
    phone
        .restore_keys(&phone_secrets, "recovery words")
        .unwrap();
    let phone_key = phone.wiki_crypto(&phone_secrets, wiki_id).unwrap();
    assert_eq!(
        phone_key.key.tiddler_key("t"),
        laptop_key.key.tiddler_key("t")
    );
}
