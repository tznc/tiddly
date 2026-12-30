use std::sync::{Arc, Mutex};

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use uuid::Uuid;

use super::command_error::SyncCommandError;
use super::engine::{Remote, SyncError};
use super::http::{Http, HttpRequest, HttpResponse, MAX_BODY_BYTES};
use super::supabase::SupabaseRemote;

/// Records requests and answers each with the next canned response.
struct FakeHttp {
    requests: Mutex<Vec<(HttpRequest, u64)>>,
    responses: Mutex<Vec<Result<HttpResponse, String>>>,
}

impl Http for FakeHttp {
    fn send(&self, req: HttpRequest, max_body: u64) -> Result<HttpResponse, String> {
        self.requests.lock().unwrap().push((req, max_body));
        self.responses.lock().unwrap().remove(0)
    }
}

fn reply(status: u16, body: &str) -> Result<HttpResponse, String> {
    Ok(HttpResponse {
        status,
        body: body.as_bytes().to_vec(),
    })
}

fn fake_remote(response: Result<HttpResponse, String>) -> (SupabaseRemote, Arc<FakeHttp>) {
    let http = Arc::new(FakeHttp {
        requests: Mutex::new(Vec::new()),
        responses: Mutex::new(vec![response]),
    });
    let remote = SupabaseRemote::with_http("https://x.supabase.co/", "anon", "tok", http.clone());
    (remote, http)
}

fn only_request(http: &FakeHttp) -> (HttpRequest, u64) {
    let requests = http.requests.lock().unwrap();
    assert_eq!(requests.len(), 1);
    requests[0].clone()
}

fn header<'a>(req: &'a HttpRequest, name: &str) -> Option<&'a str> {
    req.headers
        .iter()
        .find(|(n, _)| n == name)
        .map(|(_, v)| v.as_str())
}

fn push(response: Result<HttpResponse, String>) -> Result<(), SyncError> {
    fake_remote(response)
        .0
        .push(Uuid::nil(), Uuid::nil(), 1, &[(vec![1], vec![2])])
}

#[test]
fn push_posts_push_changes_rpc() {
    let (remote, http) = fake_remote(reply(204, ""));
    let wiki = Uuid::from_u128(1);
    let device = Uuid::from_u128(2);
    remote
        .push(wiki, device, 3, &[(vec![0x0a, 0x1b], vec![0xff])])
        .unwrap();
    let (req, max_body) = only_request(&http);
    assert_eq!(req.method, "POST");
    assert_eq!(req.url, "https://x.supabase.co/rest/v1/rpc/push_changes");
    assert_eq!(header(&req, "apikey"), Some("anon"));
    assert_eq!(header(&req, "authorization"), Some("Bearer tok"));
    assert_eq!(header(&req, "prefer"), Some("return=minimal"));
    assert_eq!(
        header(&req, "content-type"),
        Some("application/json; charset=utf-8")
    );
    assert_eq!(max_body, MAX_BODY_BYTES);
    let body: serde_json::Value = serde_json::from_slice(&req.body).unwrap();
    assert_eq!(
        body,
        serde_json::json!({
            "p_wiki_id": wiki,
            "p_device_id": device,
            "p_key_version": 3,
            "p_tiddler_keys": ["\\x0a1b"],
            "p_payloads": ["\\xff"],
        })
    );
}

#[test]
fn pull_queries_changes_and_decodes_rows() {
    let rows = r#"[{"sync_id":7,"tiddler_key":"\\x01","key_version":2,"payload":"\\xabcd"}]"#;
    let (remote, http) = fake_remote(reply(200, rows));
    let wiki = Uuid::from_u128(1);
    let pulled = remote.pull(wiki, 5, 100).unwrap();
    let (req, _) = only_request(&http);
    assert_eq!(req.method, "GET");
    assert_eq!(
        req.url,
        format!("https://x.supabase.co/rest/v1/changes?select=sync_id,tiddler_key,key_version,payload&wiki_id=eq.{wiki}&sync_id=gt.5&order=sync_id.asc&limit=100")
    );
    assert_eq!(header(&req, "apikey"), Some("anon"));
    assert_eq!(header(&req, "authorization"), Some("Bearer tok"));
    assert!(req.body.is_empty());
    assert_eq!(pulled.len(), 1);
    assert_eq!(pulled[0].sync_id, 7);
    assert_eq!(pulled[0].tiddler_key, vec![1]);
    assert_eq!(pulled[0].key_version, 2);
    assert_eq!(pulled[0].payload, vec![0xab, 0xcd]);
}

#[test]
fn is_viewer_reads_the_signed_in_members_role() {
    let http = Arc::new(FakeHttp {
        requests: Mutex::default(),
        responses: Mutex::new(vec![reply(200, r#"[{"role":"viewer"}]"#)]),
    });
    let user = Uuid::from_u128(5);
    let claims = URL_SAFE_NO_PAD.encode(format!(r#"{{"sub":"{user}"}}"#));
    let remote = SupabaseRemote::with_http(
        "https://x.supabase.co",
        "anon",
        &format!("h.{claims}.s"),
        http.clone(),
    );
    let wiki = Uuid::from_u128(1);
    assert!(remote.is_viewer(wiki).unwrap());
    assert_eq!(
        only_request(&http).0.url,
        format!("https://x.supabase.co/rest/v1/wiki_members?select=role&wiki_id=eq.{wiki}&user_id=eq.{user}")
    );
}

fn server_error(status: u16, code: &str, message: &str) -> Result<HttpResponse, String> {
    let body = serde_json::json!({ "code": code, "message": message, "details": null });
    reply(status, &body.to_string())
}

fn shown<T: std::fmt::Debug>(result: Result<T, SyncError>) -> String {
    let text = SyncCommandError::from(result.unwrap_err()).to_string();
    text.split_once(": ").unwrap().1.to_string()
}

#[test]
fn refused_invites_say_why() {
    let invite = |status, code, message| {
        let http = Arc::new(FakeHttp {
            requests: Mutex::default(),
            responses: Mutex::new(vec![server_error(status, code, message), reply(200, "10")]),
        });
        let remote = SupabaseRemote::with_http("https://x.supabase.co", "anon", "tok", http);
        shown(remote.invite_member(Uuid::nil(), "a@b.co", "editor"))
    };
    assert_eq!(
        invite(403, "PT403", "this wiki has reached its member limit"),
        "This wiki already has 10 invited people."
    );
    assert_eq!(
        invite(
            409,
            "23505",
            "duplicate key value violates unique constraint"
        ),
        "This address is already invited."
    );
    assert_eq!(
        invite(400, "22023", "you cannot invite yourself"),
        "You cannot invite yourself."
    );
    assert_eq!(
        invite(403, "42501", "only owners can invite"),
        "Only owners can invite."
    );
    assert_eq!(invite(401, "PGRST301", "JWT expired"), "Sign in to sync.");
    let (remote, _) = fake_remote(reply(502, "<html>Bad gateway</html>"));
    assert_eq!(
        shown(remote.cancel_invite(Uuid::nil())),
        "The server refused this request (HTTP 502)."
    );
    let (remote, _) = fake_remote(server_error(
        403,
        "42501",
        "this invite is for another address",
    ));
    assert_eq!(
        shown(remote.accept_invite(Uuid::nil())),
        "This invite is for another address."
    );
}

#[test]
fn error_statuses_map_to_sync_errors() {
    assert_eq!(push(reply(402, "")), Err(SyncError::PaymentRequired));
    assert_eq!(
        push(reply(400, r#"{"code":"PT402"}"#)),
        Err(SyncError::PaymentRequired)
    );
    assert_eq!(
        push(reply(409, r#"{"code":"40001"}"#)),
        Err(SyncError::StaleKey)
    );
    assert_eq!(push(reply(401, "")), Err(SyncError::Unauthorized));
    assert_eq!(push(reply(403, "")), Err(SyncError::Unauthorized));
    assert_eq!(
        push(reply(400, r#"{"code":"42501"}"#)),
        Err(SyncError::Unauthorized)
    );
    assert_eq!(
        push(reply(500, "boom")),
        Err(SyncError::Network("HTTP 500: boom".into()))
    );
}

#[test]
fn network_error_maps_to_network() {
    assert_eq!(
        push(Err("timed out".into())),
        Err(SyncError::Network("timed out".into()))
    );
    let (remote, _) = fake_remote(Err("reset".into()));
    assert_eq!(
        remote.download_asset(Uuid::nil(), "a/b"),
        Err(SyncError::Network("reset".into()))
    );
}

#[test]
fn upload_asset_posts_bytes_and_ignores_duplicates() {
    let (remote, http) = fake_remote(reply(200, "{}"));
    remote.upload_asset(Uuid::nil(), "w/o", &[1, 2, 3]).unwrap();
    let (req, _) = only_request(&http);
    assert_eq!(req.method, "POST");
    assert_eq!(
        req.url,
        "https://x.supabase.co/storage/v1/object/wiki-assets/w/o"
    );
    assert_eq!(
        header(&req, "content-type"),
        Some("application/octet-stream")
    );
    assert_eq!(header(&req, "x-upsert"), Some("false"));
    assert_eq!(header(&req, "authorization"), Some("Bearer tok"));
    assert_eq!(req.body, vec![1, 2, 3]);

    for duplicate in [
        reply(409, "{}"),
        reply(400, r#"{"statusCode":"409","error":"Duplicate"}"#),
    ] {
        assert_eq!(remote_upload(duplicate), Ok(()));
    }
    assert_eq!(remote_upload(reply(403, "")), Err(SyncError::Unauthorized));
}

fn remote_upload(response: Result<HttpResponse, String>) -> Result<(), SyncError> {
    fake_remote(response)
        .0
        .upload_asset(Uuid::nil(), "w/o", &[1])
}

#[test]
fn download_asset_returns_bytes() {
    let (remote, http) = fake_remote(Ok(HttpResponse {
        status: 200,
        body: vec![9, 8, 7],
    }));
    assert_eq!(
        remote.download_asset(Uuid::nil(), "w/o").unwrap(),
        vec![9, 8, 7]
    );
    let (req, max_body) = only_request(&http);
    assert_eq!(req.method, "GET");
    assert_eq!(
        req.url,
        "https://x.supabase.co/storage/v1/object/authenticated/wiki-assets/w/o"
    );
    assert_eq!(max_body, 64 * 1024 * 1024);

    let (remote, _) = fake_remote(reply(401, ""));
    assert_eq!(
        remote.download_asset(Uuid::nil(), "w/o"),
        Err(SyncError::Unauthorized)
    );
    let (remote, _) = fake_remote(reply(404, "gone"));
    assert_eq!(
        remote.download_asset(Uuid::nil(), "w/o"),
        Err(SyncError::Network("HTTP 404: gone".into()))
    );
}

#[test]
fn create_device_wiki_parses_returned_id() {
    let id = Uuid::from_u128(42);
    let (remote, http) = fake_remote(reply(200, &format!("\"{id}\"")));
    assert_eq!(
        remote
            .create_device_wiki(id, &[Uuid::from_u128(1)], &[vec![1]])
            .unwrap(),
        id
    );
    let (req, _) = only_request(&http);
    assert_eq!(
        req.url,
        "https://x.supabase.co/rest/v1/rpc/create_device_wiki"
    );
    assert_eq!(header(&req, "prefer"), Some("return=representation"));
}

#[test]
fn rename_wiki_posts_the_slug() {
    let id = Uuid::from_u128(7);
    let (remote, http) = fake_remote(reply(200, "\"thesis\""));
    assert_eq!(remote.rename_wiki(id, "thesis").unwrap(), "thesis");
    let (req, _) = only_request(&http);
    assert_eq!(req.url, "https://x.supabase.co/rest/v1/rpc/rename_wiki");
    let body: serde_json::Value = serde_json::from_slice(&req.body).unwrap();
    assert_eq!(
        body,
        serde_json::json!({ "p_wiki_id": id, "p_slug": "thesis" })
    );
}

#[test]
fn rename_wiki_reports_a_taken_slug() {
    let (remote, _) = fake_remote(reply(409, r#"{"code":"23505","message":"slug is taken"}"#));
    assert_eq!(
        remote.rename_wiki(Uuid::nil(), "thesis"),
        Err(SyncError::Conflict)
    );
}

#[test]
fn set_wiki_name_posts_the_plaintext_name() {
    let id = Uuid::from_u128(7);
    let (remote, http) = fake_remote(reply(204, ""));
    remote.set_wiki_name(id, "My Thesis").unwrap();
    let (req, _) = only_request(&http);
    assert_eq!(req.url, "https://x.supabase.co/rest/v1/rpc/set_wiki_name");
    let body: serde_json::Value = serde_json::from_slice(&req.body).unwrap();
    assert_eq!(
        body,
        serde_json::json!({ "p_wiki_id": id, "p_name": "My Thesis" })
    );
}

#[test]
fn set_wiki_metadata_posts_hex_ciphertext() {
    let id = Uuid::from_u128(7);
    let (remote, http) = fake_remote(reply(204, ""));
    remote.set_wiki_metadata(id, 3, &[0xde, 0xad]).unwrap();
    let (req, _) = only_request(&http);
    assert_eq!(
        req.url,
        "https://x.supabase.co/rest/v1/rpc/set_wiki_metadata"
    );
    let body: serde_json::Value = serde_json::from_slice(&req.body).unwrap();
    assert_eq!(
        body,
        serde_json::json!({ "p_wiki_id": id, "p_key_version": 3, "p_ciphertext": "\\xdead" })
    );
}
