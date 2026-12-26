#![cfg(not(target_arch = "wasm32"))]

use std::io::{BufRead, BufReader, Read, Write};

use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use base64::Engine;
use serde_json::{json, Value};
use tiddly_web_core::sync::crypto::WikiKey;
use tiddly_web_core::sync::identity::{wrap_for_device, DeviceKeys, IdentityKey};
use tiddly_web_core::sync::supabase::bytea;
use tiddly_web_core::sync::{keylog, local};
use tiddly_web_core::WebCore;
use uuid::Uuid;

const USER: Uuid = Uuid::from_u128(1);
const WIKI: Uuid = Uuid::from_u128(5);

fn stub_server() -> String {
    let identity = IdentityKey::from_secret([7; 32]);
    let device = DeviceKeys::from_secret(&[7; 128]).unwrap();
    let device_id = Uuid::from_bytes([7; 16]);
    let cert = identity.certify(USER, device_id, &device.public());
    let wrap = wrap_for_device(&device.public(), WIKI.as_bytes(), 1, &WikiKey::generate()).unwrap();
    let leaf = keylog::leaf(USER, &identity.public(), &[(cert.clone(), false)]);

    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let mut reader = BufReader::new(&stream);
            let (mut first, mut length) = (String::new(), 0);
            reader.read_line(&mut first).unwrap();
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                if line.trim().is_empty() {
                    break;
                }
                if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                    length = value.trim().parse().unwrap();
                }
            }
            reader.read_exact(&mut vec![0; length]).unwrap();
            let body = if first.contains("/wiki_device_keys?") {
                json!([{ "wrapped_key": bytea(&wrap), "key_version": 1 }])
            } else if first.contains("/wiki_members?") {
                json!([{ "user_id": USER }])
            } else if first.contains("/devices?select=id,kind") {
                json!([{ "id": device_id, "kind": "device" }])
            } else if first.contains("/devices?") {
                json!([{ "id": device_id, "x25519": bytea(&cert.public.x25519),
                    "kem": bytea(&cert.public.kem), "signing": bytea(&cert.public.signing),
                    "cert_sig": bytea(&cert.signature) }])
            } else if first.contains("/key_log?") {
                json!([{ "seq": 1, "user_id": USER, "leaf": bytea(&leaf) }])
            } else if first.contains("/rpc/wiki_member_directory") {
                json!([{ "user_id": USER, "role": "owner", "display_name": "Olive Owner",
                    "email": "olive@example.com", "is_me": true }])
            } else {
                json!([])
            }
            .to_string();
            let _ = write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
        }
    });
    url
}

fn call(core: &mut WebCore, cmd: &str, args: Value) -> Value {
    let out = core
        .invoke(cmd, &args.to_string())
        .unwrap_or_else(|error| panic!("{cmd}: {error}"));
    serde_json::from_str(&out).unwrap()
}

fn signed_in_and_linked() -> WebCore {
    let mut core = WebCore::new().unwrap();
    let claims = URL_SAFE_NO_PAD.encode(format!(r#"{{"sub":"{USER}"}}"#));
    let auth = json!({ "projectUrl": stub_server(), "apiKey": "anon",
        "accessToken": format!("e30.{claims}.sig") });
    call(&mut core, "sync_set_auth", json!({ "auth": auth }));
    let name = format!("sync-user-{USER}");
    core.import_secrets(&json!({ name: STANDARD.encode([7; 176]) }).to_string())
        .unwrap();
    let saved = core.export_db().unwrap();
    let mut db = rusqlite::Connection::open_in_memory().unwrap();
    db.deserialize_read_exact(rusqlite::MAIN_DB, &saved[..], saved.len(), false)
        .unwrap();
    local::link_wiki(&db, "/Unsaved wiki", WIKI, &[], 0).unwrap();
    core.import_db(&db.serialize(rusqlite::MAIN_DB).unwrap())
        .unwrap();
    core
}

#[test]
fn seals_and_opens_presence_and_lists_members() {
    let mut core = signed_in_and_linked();
    let state = r#"{"editing":"Plan"}"#;
    let sealed = call(
        &mut core,
        "collab_seal_presence",
        json!({ "presence": state, "windowLabel": "main" }),
    );
    let peer = call(
        &mut core,
        "collab_open_presence",
        json!({ "sealed": sealed }),
    );
    assert_eq!(peer["userId"], json!(USER));
    assert_eq!(peer["deviceId"], json!(Uuid::from_bytes([7; 16])));
    assert_eq!(peer["state"], state);
    assert!(peer["atMs"].as_i64().unwrap() > 0);
    let members = call(&mut core, "collab_members", json!({}));
    assert_eq!(members[0]["displayName"], "Olive Owner");
    assert_eq!(members[0]["isMe"], true);
}

#[test]
fn presence_needs_a_saved_wiki() {
    let mut core = WebCore::new().unwrap();
    let error = core
        .invoke("collab_seal_presence", r#"{"presence":"{}"}"#)
        .unwrap_err();
    assert!(error.starts_with("not_linked: "), "{error}");
}
