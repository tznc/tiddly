//! `WebCore::invoke`, the web app's stand-in for Tauri's IPC. Runs natively:
//! `cargo test -p tiddly-web-core` from src-tauri/.
#![cfg(not(target_arch = "wasm32"))]

use serde_json::{json, Value};
use tiddly_web_core::{account_name, WebCore};

fn call(core: &mut WebCore, cmd: &str, args: Value) -> Value {
    let out = core
        .invoke(cmd, &args.to_string())
        .unwrap_or_else(|error| panic!("{cmd}: {error}"));
    serde_json::from_str(&out).unwrap()
}

#[test]
fn opens_an_in_browser_wiki_at_start() {
    let mut core = WebCore::new().unwrap();
    let state = call(&mut core, "get_shared_app_state", json!({}));
    assert_eq!(state["platform"], "web");
    assert_eq!(state["onboarding"], false);
    assert_eq!(state["currentWiki"]["id"], "web");
    assert_eq!(state["currentWiki"]["platform"], "web");
}

#[test]
fn reports_status_for_the_sync_adaptor() {
    let mut core = WebCore::new().unwrap();
    let status = call(&mut core, "tw_get_status", json!({ "windowLabel": "main" }));
    assert_eq!(status["username"], "local");
    assert_eq!(status["readOnly"], false);
    assert_eq!(status["space"]["recipe"], "default");
}

#[test]
fn seeds_the_empty_wiki() {
    let mut core = WebCore::new().unwrap();
    let skinny = call(&mut core, "tw_get_skinny_tiddlers", json!({}));
    let titles: Vec<&str> = skinny
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|t| t["title"].as_str())
        .collect();
    assert!(titles.contains(&"GettingStarted"), "{titles:?}");
    assert!(
        skinny[0].get("text").is_none(),
        "skinny tiddlers have no text"
    );
}

#[test]
fn saves_reads_and_deletes_a_tiddler() {
    let mut core = WebCore::new().unwrap();
    let fields = json!({ "title": "Note", "text": "Hello from the web" });
    let put = call(
        &mut core,
        "tw_put_tiddler",
        json!({ "title": "Note", "fields": fields }),
    );
    assert_eq!(put["bag"], "default");

    let got = call(&mut core, "tw_get_tiddler", json!({ "title": "Note" }));
    assert_eq!(got["text"], "Hello from the web");

    call(&mut core, "tw_delete_tiddler", json!({ "title": "Note" }));
    assert!(core
        .invoke("tw_get_tiddler", &json!({ "title": "Note" }).to_string())
        .is_err());
}

fn save_note(core: &mut WebCore, title: &str, text: &str, tags: &str) {
    let fields = json!({ "title": title, "text": text, "tags": tags });
    let put = json!({ "title": title, "fields": fields });
    call(core, "tw_put_tiddler", put);
}

#[test]
fn graphs_the_notes_of_a_reopened_wiki() {
    let mut core = WebCore::new().unwrap();
    save_note(&mut core, "Beta", "Links to [[Alpha]].", "");
    save_note(&mut core, "Alpha", "Links to [[Gamma]].", "project");
    save_note(&mut core, "Gamma", "A leaf.", "");
    let mut core = WebCore::from_files(&core.export_files().unwrap()).unwrap();

    let graph = call(&mut core, "graph_network", json!({}));
    let alpha = json!({ "id": "Alpha", "title": "Alpha", "nodeType": "note", "degree": 3 });
    assert!(
        graph["nodes"].as_array().unwrap().contains(&alpha),
        "{graph}"
    );
    assert_eq!(
        graph["edges"],
        json!([
            { "source": "Alpha", "target": "Gamma", "relation": "wikilink" },
            { "source": "Alpha", "target": "project", "relation": "tag" },
            { "source": "Beta", "target": "Alpha", "relation": "wikilink" },
        ])
    );
    assert_eq!(graph["stats"], json!({ "nodeCount": 4, "edgeCount": 3 }));

    let detail = call(&mut core, "graph_node_detail", json!({ "title": "Alpha" }));
    assert_eq!(detail["tags"], json!(["project"]));
    assert_eq!(detail["outgoing"], json!(["Gamma"]));
    assert_eq!(detail["backlinks"][0]["title"], "Beta");
    let snippet = detail["backlinks"][0]["snippet"].as_str().unwrap();
    assert!(snippet.contains("Alpha"), "{snippet}");
}

#[test]
fn graph_follows_edits_and_deletes() {
    let mut core = WebCore::new().unwrap();
    save_note(&mut core, "A", "[[B]]", "");
    save_note(&mut core, "B", "", "");
    let links = |core: &mut WebCore| {
        let graph = call(core, "graph_network", json!({}));
        let detail = call(core, "graph_node_detail", json!({ "title": "A" }));
        assert_eq!(
            graph["stats"]["edgeCount"],
            detail["outgoing"].as_array().unwrap().len()
        );
        detail["outgoing"].clone()
    };
    assert_eq!(links(&mut core), json!(["B"]));
    save_note(&mut core, "A", "no link", "");
    assert_eq!(links(&mut core), json!([]));
    save_note(&mut core, "A", "[[B]]", "");
    assert_eq!(links(&mut core), json!(["B"]));
    call(&mut core, "tw_delete_tiddler", json!({ "title": "B" }));
    assert_eq!(links(&mut core), json!([]));
}

#[test]
fn shows_a_plugin_with_the_hash_that_approves_it() {
    let mut core = WebCore::new().unwrap();
    let pack = json!({ "title": "P", "plugin-type": "plugin", "text": "{}" });
    let put = json!({ "title": "P", "fields": pack });
    call(&mut core, "tw_put_tiddler", put.clone());
    let review = call(&mut core, "plugin_review", json!({ "title": "P" }));
    assert_eq!(review["fields"]["text"], "{}");
    assert_eq!(review["hash"].as_str().unwrap().len(), 64);
    call(&mut core, "tw_put_tiddler", put);
    let again = call(&mut core, "plugin_review", json!({ "title": "P" }));
    assert_eq!(again["hash"], review["hash"], "a save alone keeps the hash");
}

#[test]
fn reloads_the_store() {
    let mut core = WebCore::new().unwrap();
    assert_eq!(
        call(&mut core, "tw_reload_wiki_store", json!({})),
        Value::Null
    );
}

#[test]
fn refuses_desktop_only_commands() {
    let mut core = WebCore::new().unwrap();
    let error = core.invoke("open_desktop_wiki", "{}").unwrap_err();
    assert!(error.contains("not available on the web"), "{error}");
}

#[test]
fn rejects_bad_arguments() {
    let mut core = WebCore::new().unwrap();
    assert!(core.invoke("tw_get_tiddler", "{}").is_err());
    assert!(core.invoke("tw_get_tiddler", "not json").is_err());
}

#[test]
fn reopens_a_folder_with_changes_appended_to_it() {
    let files = r#"{"tiddlers/A.tid":"title: A\n\nold","tiddlers/B.tid":"title: B","tiddlers/A.tid":"title: A\n\nnew","tiddlers/B.tid":null}"#;
    let core = WebCore::from_files(files).unwrap();
    let saved: Value = serde_json::from_str(&core.export_files().unwrap()).unwrap();
    assert_eq!(saved["tiddlers/A.tid"], "title: A\n\nnew");
    assert!(saved.get("tiddlers/B.tid").is_none());
}

#[test]
fn hands_over_only_the_files_that_changed_since_the_last_call() {
    let mut core = WebCore::new().unwrap();
    for title in ["Kept", "Gone"] {
        let fields = json!({ "title": title, "text": "text" });
        call(
            &mut core,
            "tw_put_tiddler",
            json!({ "title": title, "fields": fields }),
        );
    }
    let export =
        |core: &WebCore| -> Value { serde_json::from_str(&core.export_files().unwrap()).unwrap() };
    let take =
        |core: &WebCore| -> Value { serde_json::from_str(&core.take_changes().unwrap()).unwrap() };
    // A new wiki hands over everything it holds.
    assert_eq!(take(&core), export(&core));

    let reopened = &mut WebCore::from_files(&core.export_files().unwrap()).unwrap();
    assert_eq!(take(reopened), json!({}));
    let fields = json!({ "title": "Kept", "text": "more" });
    call(
        reopened,
        "tw_put_tiddler",
        json!({ "title": "Kept", "fields": fields }),
    );
    call(reopened, "tw_delete_tiddler", json!({ "title": "Gone" }));
    let changes = take(reopened);
    let now = export(reopened);
    assert_eq!(
        changes,
        json!({ "tiddlers/Kept.tid": now["tiddlers/Kept.tid"], "tiddlers/Gone.tid": null })
    );
}

#[test]
fn exports_the_wiki_folder_and_reopens_it() {
    let mut core = WebCore::new().unwrap();
    call(
        &mut core,
        "tw_put_tiddler",
        json!({ "title": "A", "fields": { "title": "A", "text": "hi" } }),
    );
    call(
        &mut core,
        "tw_delete_tiddler",
        json!({ "title": "GettingStarted" }),
    );
    let files: Value = serde_json::from_str(&core.export_files().unwrap()).unwrap();
    assert!(
        files["tiddlers/A.tid"].as_str().unwrap().contains("hi"),
        "{files}"
    );

    let mut reopened = WebCore::from_files(&files.to_string()).unwrap();
    assert_eq!(
        call(&mut reopened, "tw_get_tiddler", json!({ "title": "A" }))["text"],
        "hi"
    );
    // A non-empty folder is not seeded again.
    let titles = call(&mut reopened, "tw_get_skinny_tiddlers", json!({}));
    assert!(
        !titles.to_string().contains("\"GettingStarted\""),
        "{titles}"
    );
}

#[test]
fn refuses_files_outside_the_wiki_folder() {
    assert!(WebCore::from_files(r#"{"../etc/passwd":"x"}"#).is_err());
    assert!(WebCore::from_files(r#"{"/abs.tid":"x"}"#).is_err());
}

const PACK: &str = "$:/plugins/acme/kanban";

fn save_pack(core: &mut WebCore, text: &str) {
    let fields = json!({ "title": PACK, "type": "application/json", "plugin-type": "plugin", "name": "Kanban", "text": text });
    call(
        core,
        "tw_put_tiddler",
        json!({ "title": PACK, "fields": fields }),
    );
}

/// Approves the pack as the review dialog does, by the hash of what it showed.
fn approve(core: &mut WebCore) {
    let review = call(core, "plugin_review", json!({ "title": PACK }));
    let args = json!({ "title": PACK, "hash": review["hash"] });
    call(core, "approve_plugin", args);
}

/// The packs the next boot loads, holds for review, and keeps off.
fn plugins(core: &mut WebCore) -> (Vec<String>, Value, Value) {
    let state = call(core, "plugin_boot_state", json!({}));
    let approved = state["approved"].as_array().unwrap();
    let titles = approved
        .iter()
        .map(|pack| pack["title"].as_str().unwrap().to_string())
        .collect();
    (titles, state["pending"].clone(), state["disabled"].clone())
}

/// The wiki as the next page load opens it.
fn reload(core: &WebCore) -> WebCore {
    let mut reopened = WebCore::from_files(&core.export_files().unwrap()).unwrap();
    reopened
        .import_secrets(&core.export_secrets().unwrap())
        .unwrap();
    reopened
        .import_approval_key(&core.export_approval_key().unwrap())
        .unwrap();
    reopened.import_db(&core.export_db().unwrap()).unwrap();
    reopened
}

#[test]
fn loads_a_plugin_only_after_the_user_approves_it() {
    let mut core = WebCore::new().unwrap();
    save_pack(&mut core, r#"{"tiddlers":{}}"#);
    let list = call(&mut core, "list_plugins", json!({}));
    assert_eq!(list["installed"][0]["name"], "Kanban");
    assert_eq!(plugins(&mut core), (vec![], json!([PACK]), json!([PACK])));

    approve(&mut core);

    assert_eq!(
        plugins(&mut core),
        (vec![PACK.into()], json!([]), json!([]))
    );
    let mut reopened = reload(&core);
    assert_eq!(plugins(&mut reopened).0, [PACK]);
}

#[test]
fn holds_an_edited_plugin_for_review_again() {
    let mut core = WebCore::new().unwrap();
    save_pack(&mut core, r#"{"tiddlers":{}}"#);
    approve(&mut core);
    let shown = call(&mut core, "plugin_review", json!({ "title": PACK }));
    save_pack(&mut core, r#"{"tiddlers":{"x":{"text":"new"}}}"#);
    let args = json!({ "title": PACK, "hash": shown["hash"] }).to_string();
    assert!(core.invoke("approve_plugin", &args).is_err());
    let mut reopened = reload(&core);
    assert_eq!(
        plugins(&mut reopened),
        (vec![], json!([PACK]), json!([PACK]))
    );
}

#[test]
fn keeps_a_plugin_off_until_the_user_turns_it_on() {
    let mut core = WebCore::new().unwrap();
    save_pack(&mut core, r#"{"tiddlers":{}}"#);
    approve(&mut core);
    let off = json!({ "title": PACK, "disabled": true });
    call(&mut core, "set_plugin_disabled", off);
    let mut reopened = reload(&core);
    assert_eq!(plugins(&mut reopened), (vec![], json!([]), json!([PACK])));
    let on = json!({ "title": PACK, "disabled": false });
    call(&mut reopened, "set_plugin_disabled", on);
    assert_eq!(plugins(&mut reload(&reopened)).0, [PACK]);
}

#[test]
fn keeps_the_approval_key_apart_from_the_device_keys() {
    let mut core = WebCore::new().unwrap();
    save_pack(&mut core, r#"{"tiddlers":{}}"#);
    approve(&mut core);
    assert_eq!(core.export_secrets().unwrap(), "{}");

    let mut copied = WebCore::from_files(&core.export_files().unwrap()).unwrap();
    assert_eq!(plugins(&mut copied).1, json!([PACK]));
}

#[test]
fn an_account_approval_holds_before_the_sign_in_is_known() {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let keys = STANDARD.encode([7u8; 32 + 16 + 128]);
    let name = "sync-user-00000000-0000-4000-8000-000000000001";
    let secrets = json!({ name: keys }).to_string();
    let mut core = WebCore::new().unwrap();
    core.import_secrets(&secrets).unwrap();
    call(&mut core, "sync_set_auth", signed_in());
    save_pack(&mut core, r#"{"tiddlers":{}}"#);
    approve(&mut core);

    let mut other_device = WebCore::from_files(&core.export_files().unwrap()).unwrap();
    assert_eq!(plugins(&mut other_device).1, json!([PACK]));
    other_device.import_secrets(&secrets).unwrap();
    assert_eq!(plugins(&mut other_device).0, [PACK]);

    call(&mut other_device, "sync_sign_out", json!({}));
    assert_eq!(plugins(&mut other_device).1, json!([PACK]));
}

#[test]
fn sends_plugin_choices_to_the_account_wiki() {
    use tiddly_web_core::sync::local::link_wiki;
    let mut db = rusqlite::Connection::open_in_memory().unwrap();
    let mut core = WebCore::new().unwrap();
    let saved = core.export_db().unwrap();
    db.deserialize_read_exact(rusqlite::MAIN_DB, &saved[..], saved.len(), false)
        .unwrap();
    link_wiki(&db, "/Unsaved wiki", uuid::Uuid::nil(), &[], 0).unwrap();
    core.import_db(&db.serialize(rusqlite::MAIN_DB).unwrap())
        .unwrap();
    let queued = |core: &mut WebCore| {
        call(core, "sync_status", json!({}))["pending"]
            .as_i64()
            .unwrap()
    };
    save_pack(&mut core, r#"{"tiddlers":{}}"#);
    let mut last = queued(&mut core);
    approve(&mut core);
    assert!(queued(&mut core) > last);
    for disabled in [true, false] {
        last = queued(&mut core);
        let args = json!({ "title": PACK, "disabled": disabled });
        call(&mut core, "set_plugin_disabled", args);
        assert!(queued(&mut core) > last, "disabled: {disabled}");
    }
}

#[test]
fn names_the_browser_wiki_unsaved() {
    let mut core = WebCore::new().unwrap();
    let state = call(&mut core, "get_shared_app_state", json!({}));
    assert_eq!(state["currentWiki"]["displayName"], "Unsaved wiki");
    let title = call(
        &mut core,
        "tw_get_tiddler",
        json!({ "title": "$:/SiteTitle" }),
    );
    assert_eq!(title["text"], "Unsaved wiki");
}

#[test]
fn key_setup_needs_a_signed_in_user() {
    let mut core = WebCore::new().unwrap();
    let error = core.invoke("sync_setup_keys", "{}").unwrap_err();
    assert!(error.starts_with("unauthorized: "), "{error}");
    let error = core.invoke("sync_request_link", "{}").unwrap_err();
    assert!(error.starts_with("unauthorized: "), "{error}");
}

fn base64_url(bytes: &[u8]) -> String {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
    URL_SAFE_NO_PAD.encode(bytes)
}

#[test]
fn takes_and_clears_the_sign_in() {
    let mut core = WebCore::new().unwrap();
    // The user id comes from the token's `sub` claim; the signature is not checked here.
    let claims = r#"{"sub":"00000000-0000-4000-8000-000000000001"}"#;
    let token = format!("e30.{}.sig", base64_url(claims.as_bytes()));
    let auth = json!({ "auth": { "projectUrl": "http://127.0.0.1:9", "apiKey": "anon", "accessToken": token } });
    assert_eq!(call(&mut core, "sync_set_auth", auth), Value::Null);
    // Signed in now, so the refusal is about the unreachable server, not the sign-in.
    let error = core.invoke("sync_setup_keys", "{}").unwrap_err();
    assert!(error.starts_with("network: "), "{error}");
    assert_eq!(
        call(&mut core, "sync_set_auth", json!({ "auth": null })),
        Value::Null
    );
    assert!(core
        .invoke("sync_setup_keys", "{}")
        .unwrap_err()
        .starts_with("unauthorized: "));
}

#[test]
fn finishing_a_link_needs_a_request_first() {
    let mut core = WebCore::new().unwrap();
    let error = core.invoke("sync_finish_link", "{}").unwrap_err();
    assert!(error.starts_with("keys_missing: "), "{error}");
}

#[test]
fn exports_and_reloads_the_device_keys() {
    let core = WebCore::new().unwrap();
    assert_eq!(core.export_secrets().unwrap(), "{}");
    let mut reopened = WebCore::new().unwrap();
    reopened.import_secrets(r#"{"device-key":"AAEC"}"#).unwrap();
    assert_eq!(
        reopened.export_secrets().unwrap(),
        r#"{"device-key":"AAEC"}"#
    );
    assert!(reopened.import_secrets("not json").is_err());
    assert!(reopened.import_secrets(r#"{"k":"not base64!"}"#).is_err());
}

#[test]
fn saving_to_an_account_needs_a_signed_in_user() {
    let mut core = WebCore::new().unwrap();
    let error = core.invoke("sync_enable", "{}").unwrap_err();
    assert!(error.starts_with("unauthorized: "), "{error}");
}

#[test]
fn saving_to_an_account_needs_device_keys() {
    let mut core = WebCore::new().unwrap();
    let claims = r#"{"sub":"00000000-0000-4000-8000-000000000001"}"#;
    let token = format!("e30.{}.sig", base64_url(claims.as_bytes()));
    let auth = json!({ "auth": { "projectUrl": "http://127.0.0.1:9", "apiKey": "anon", "accessToken": token } });
    call(&mut core, "sync_set_auth", auth);
    let error = core.invoke("sync_enable", "{}").unwrap_err();
    assert!(error.starts_with("keys_missing: "), "{error}");
}

#[test]
fn reports_sync_status_before_sign_in() {
    let mut core = WebCore::new().unwrap();
    call(
        &mut core,
        "tw_put_tiddler",
        json!({ "title": "A", "fields": { "title": "A", "text": "hi" } }),
    );
    let status = call(&mut core, "sync_status", json!({}));
    assert_eq!(
        status,
        json!({ "signedIn": false, "keysReady": false, "linkedWikiId": null, "pending": 0, "nextRoundAt": null, "queuePosition": null, "unreadableFile": null })
    );
}

#[test]
fn sync_now_needs_a_saved_wiki() {
    let mut core = WebCore::new().unwrap();
    let error = core.invoke("sync_now", "{}").unwrap_err();
    assert!(error.starts_with("not_linked: "), "{error}");
}

#[test]
fn exports_and_reloads_the_sync_database() {
    let core = WebCore::new().unwrap();
    let saved = core.export_db().unwrap();
    assert!(saved.starts_with(b"SQLite format 3\0"));
    let mut reopened = WebCore::new().unwrap();
    reopened.import_db(&saved).unwrap();
    assert_eq!(reopened.export_db().unwrap(), saved);
    assert_eq!(call(&mut reopened, "sync_status", json!({}))["pending"], 0);
    assert!(WebCore::new()
        .unwrap()
        .import_db(b"not a database")
        .is_err());
}

#[test]
fn links_a_wiki_whose_saved_database_lacks_a_newer_table() {
    use tiddly_web_core::sync::local::link_wiki;
    let mut core = WebCore::new().unwrap();
    let load = |saved: &[u8]| {
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        db.deserialize_read_exact(rusqlite::MAIN_DB, saved, saved.len(), false)
            .unwrap();
        db
    };
    let older = load(&core.export_db().unwrap());
    older.execute_batch("DROP TABLE sync_backfilled").unwrap();
    core.import_db(&older.serialize(rusqlite::MAIN_DB).unwrap())
        .unwrap();
    let db = load(&core.export_db().unwrap());
    link_wiki(&db, "/wiki", uuid::Uuid::nil(), &[], 0).unwrap();
}

#[test]
fn welcomes_the_user_to_a_wiki_in_this_browser() {
    let mut core = WebCore::new().unwrap();
    let welcome = call(
        &mut core,
        "tw_get_tiddler",
        json!({ "title": "GettingStarted" }),
    );
    let text = welcome["text"].as_str().unwrap();
    assert!(text.contains("in this browser"), "{text}");
    assert!(!text.contains("folder"), "{text}");
}

#[test]
fn names_the_wiki_after_its_site_title() {
    let mut core = WebCore::new().unwrap();
    let fields = json!({ "title": "$:/SiteTitle", "text": "Field notes" });
    call(
        &mut core,
        "tw_put_tiddler",
        json!({ "title": "$:/SiteTitle", "fields": fields }),
    );
    let state = call(&mut core, "get_shared_app_state", json!({}));
    assert_eq!(state["currentWiki"]["displayName"], "Field notes");
}

#[test]
fn joining_an_account_wiki_needs_device_keys() {
    let mut core = WebCore::new().unwrap();
    let claims = r#"{"sub":"00000000-0000-4000-8000-000000000001"}"#;
    let token = format!("e30.{}.sig", base64_url(claims.as_bytes()));
    let auth = json!({ "auth": { "projectUrl": "http://127.0.0.1:9", "apiKey": "anon", "accessToken": token } });
    call(&mut core, "sync_set_auth", auth);
    let id = r#"{"remoteWikiId":"00000000-0000-4000-8000-000000000003"}"#;
    let error = core.invoke("sync_join", id).unwrap_err();
    assert!(error.starts_with("keys_missing: "), "{error}");
    assert!(core
        .invoke("sync_join", r#"{"remoteWikiId":"nope"}"#)
        .is_err());
    assert_eq!(
        call(&mut core, "sync_status", json!({}))["linkedWikiId"],
        Value::Null
    );
}

#[test]
fn names_a_saved_wiki() {
    assert_eq!(account_name("Unsaved wiki", None), "My wiki");
    assert_eq!(account_name("Field notes", None), "Field notes");
    assert_eq!(account_name("Unsaved wiki", Some("Garden")), "Garden");
    assert_eq!(account_name("Field notes", Some("  ")), "Field notes");
}

#[test]
fn signing_out_forgets_the_user_and_their_keys() {
    let mut core = WebCore::new().unwrap();
    call(&mut core, "sync_set_auth", signed_in());
    core.import_secrets(r#"{"sync-user-identity":"AAEC","other":"AAEC"}"#)
        .unwrap();
    assert_eq!(call(&mut core, "sync_sign_out", json!({})), Value::Null);
    assert_eq!(core.export_secrets().unwrap(), r#"{"other":"AAEC"}"#);
    assert_eq!(call(&mut core, "sync_status", json!({}))["signedIn"], false);
}

#[test]
fn device_commands_need_this_devices_keys() {
    let mut core = WebCore::new().unwrap();
    call(&mut core, "sync_set_auth", signed_in());
    let error = core.invoke("sync_list_devices", "{}").unwrap_err();
    assert!(error.starts_with("keys_missing: "), "{error}");
    let error = core
        .invoke("sync_approve_link", r#"{"code":"ABCD-EFGH-JKMN"}"#)
        .unwrap_err();
    assert!(error.starts_with("keys_missing: "), "{error}");
    // Unlinking only needs the account: the server is unreachable here.
    let id = r#"{"id":"00000000-0000-4000-8000-000000000002"}"#;
    assert!(core
        .invoke("sync_unlink_device", id)
        .unwrap_err()
        .starts_with("network: "));
    assert!(core
        .invoke("sync_unlink_device", r#"{"id":"nope"}"#)
        .is_err());
}

fn signed_in() -> Value {
    let claims = r#"{"sub":"00000000-0000-4000-8000-000000000001"}"#;
    let token = format!("e30.{}.sig", base64_url(claims.as_bytes()));
    json!({ "auth": { "projectUrl": "http://127.0.0.1:9", "apiKey": "anon", "accessToken": token } })
}

#[test]
fn exports_a_pdf_that_is_not_utf8_and_reopens_it() {
    let mut core = WebCore::new().unwrap();
    // "%PDF-" and then the bytes FF 00 E2 E3 CF D3.
    let pdf = "JVBERi3/AOLjz9M=";
    let fields = json!({ "title": "Paper.pdf", "type": "application/pdf", "text": pdf });
    call(
        &mut core,
        "tw_put_tiddler",
        json!({ "title": "Paper.pdf", "fields": fields }),
    );
    call(
        &mut core,
        "tw_put_tiddler",
        json!({ "title": "After", "fields": { "title": "After", "text": "typed later" } }),
    );

    let mut reopened = WebCore::from_files(&core.export_files().unwrap()).unwrap();

    let got = call(
        &mut reopened,
        "tw_get_tiddler",
        json!({ "title": "Paper.pdf" }),
    );
    assert_eq!(got["text"], pdf);
    let note = call(&mut reopened, "tw_get_tiddler", json!({ "title": "After" }));
    assert_eq!(note["text"], "typed later");
}

#[test]
fn a_saved_wiki_from_an_older_version_gets_the_current_built_in_titles() {
    let file = "title: $:/plugins/tiddly-reminders/Store\n\n{}";
    let files = json!({ "tiddlers/store.tid": file }).to_string();
    let mut core = WebCore::from_files(&files).unwrap();
    core.rename_former_titles();
    let saved = core.export_files().unwrap();
    assert!(saved.contains("$:/plugins/tiddly-app-reminders/Store"));
    assert!(!saved.contains("$:/plugins/tiddly-reminders/Store"));
}
