use std::sync::Arc;

use rusqlite::Connection;
use serde_json::json;

use super::api::load_secret;
use super::api_tests::Script;
use super::service::CalendarSync;
use super::sides::RemoteError;
use super::store::{self, Account, Calendar, Provider};
use crate::ai_keys::MemoryStore;

const ADA: &str = "ada@icloud.com";

fn setup(replies: &[(u16, serde_json::Value)]) -> (CalendarSync, Connection, Arc<Script>) {
    let http = Script::new(replies);
    let sync = CalendarSync::new(http.clone(), Arc::new(MemoryStore::default()));
    let connection = Connection::open_in_memory().unwrap();
    store::init_schema(&connection).unwrap();
    (sync, connection, http)
}

fn work(account: &Account) -> Calendar {
    Calendar {
        account_id: account.id.clone(),
        remote_id: "https://p42-caldav.icloud.com/1/calendars/work/".into(),
        ..Calendar::default()
    }
}

#[test]
fn a_password_that_apple_refuses_says_which_one_to_use() {
    let (sync, _, http) = setup(&[(401, json!({}))]);
    let error = sync.sign_in_icloud(ADA, "secret").unwrap_err();
    assert!(error.contains("app-specific password"), "{error}");
    let sent = http.sent.lock().unwrap()[0].url.clone();
    assert!(sent.starts_with("https://caldav.icloud.com/"), "{sent}");
}

#[test]
fn a_calendar_opens_while_its_account_is_signed_in() {
    let (sync, connection, http) = setup(&[(500, json!({})), (500, json!({}))]);
    let account = Account {
        id: "one".into(),
        provider: Provider::Icloud,
        label: ADA.into(),
    };
    let error = |sync: &CalendarSync| sync.open(&connection, &work(&account)).err();
    assert_eq!(error(&sync), Some(RemoteError::SignedOut));

    sync.keep(&connection, &account, "first").unwrap();
    let remote = sync.open(&connection, &work(&account)).unwrap();
    assert!(remote.get("/1/calendars/work/a.ics").is_err());
    let first = http.header(0, "Authorization").unwrap();

    // A new password counts at once.
    sync.keep(&connection, &account, "second").unwrap();
    let remote = sync.open(&connection, &work(&account)).unwrap();
    assert!(remote.get("/1/calendars/work/a.ics").is_err());
    assert_ne!(http.header(1, "Authorization").unwrap(), first);

    sync.sign_out(&connection, "one").unwrap();
    assert_eq!(error(&sync), Some(RemoteError::SignedOut));
    assert_eq!(load_secret(sync.secrets.as_ref(), "one").unwrap(), None);
}

#[test]
fn a_build_without_a_registration_does_not_offer_the_service() {
    // Test builds have none.
    let offered = super::connect::providers();
    assert_eq!(offered, [Provider::Icloud]);
    let (sync, ..) = setup(&[]);
    let open = |_: &str| panic!("no page must open");
    assert!(sync.sign_in_browser(Provider::Google, &open).is_err());
}
