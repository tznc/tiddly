use std::sync::Arc;

use super::api::load_secret;
use super::api_tests::Script;
use super::local_tests::{app, App};
use super::round_tests::{event, Cloud};
use super::service::*;
use super::sides::{ManyDeletes, Remote, RemoteError};
use super::store::{self, Account, Provider};
use crate::ai_keys::MemoryStore;

fn service() -> CalendarSync {
    CalendarSync::new(Script::new(&[]), Arc::new(MemoryStore::default()))
}

fn sync(service: &CalendarSync, app: &App, cloud: &Cloud, agreed: Option<ManyDeletes>) -> bool {
    let open = |_: &_, round: &mut dyn FnMut(&dyn Remote)| {
        round(cloud);
        Ok(())
    };
    service.sync_with(&app.core, &app.calendar.wiki_root, None, agreed, &open)
}

#[test]
fn a_round_is_remembered_with_what_it_could_not_do() {
    let (service, app, cloud) = (service(), app(None), Cloud::default());
    let state = |id| service.state(id);
    assert_eq!(state(app.calendar.id), CalendarState::default());

    cloud.put("1", event("Tea"));
    assert!(sync(&service, &app, &cloud, None));
    assert!(!sync(&service, &app, &cloud, None));
    let after = state(app.calendar.id);
    assert!(after.last_synced.is_some() && after.error.is_none());

    cloud.refuse.set(true);
    app.add("Lunch");
    sync(&service, &app, &cloud, None);
    assert_eq!(state(app.calendar.id).problems, ["Lunch: no"]);
}

#[test]
fn a_failed_round_keeps_the_time_of_the_last_good_one() {
    let (service, app, cloud) = (service(), app(None), Cloud::default());
    sync(&service, &app, &cloud, None);
    let good = service.state(app.calendar.id).last_synced;
    let round = |error: RemoteError| {
        let open = |_: &_, _: &mut dyn FnMut(&dyn Remote)| Err(error.clone());
        service.sync_with(&app.core, &app.calendar.wiki_root, None, None, &open);
        service.state(app.calendar.id)
    };
    let failed = round(RemoteError::Failed("offline".into()));
    assert_eq!(failed.error.as_deref(), Some("offline"));
    assert_eq!(failed.last_synced, good);
    let signed_out = round(RemoteError::SignedOut);
    assert!(signed_out.signed_out && signed_out.error.is_none());
}

#[test]
fn many_deletions_wait_for_an_answer_that_counts_once() {
    let (service, app, cloud) = (service(), app(None), Cloud::default());
    for number in 0..6 {
        cloud.put(&number.to_string(), event(&format!("Tea {number}")));
    }
    sync(&service, &app, &cloud, None);
    for number in 0..6 {
        cloud.remove(&number.to_string());
    }
    sync(&service, &app, &cloud, None);
    let waiting = service.state(app.calendar.id).many_deletes.unwrap();
    assert_eq!((waiting.count, waiting.in_wiki), (6, true));
    assert!(app.note("Tea 1").is_some());

    assert!(sync(&service, &app, &cloud, Some(waiting)));
    assert!(app.note("Tea 1").is_none());
    assert!(service.state(app.calendar.id).many_deletes.is_none());
}

#[test]
fn a_calendar_gets_a_name_that_no_other_link_of_the_wiki_has() {
    let app = app(None);
    let connection = app.core.lock().unwrap().connection().unwrap();
    let account = Account {
        id: "two".into(),
        provider: Provider::Google,
        label: "ada@example.com".into(),
    };
    store::put_account(&connection, &account).unwrap();
    let root = &app.calendar.wiki_root;
    link(&connection, root, "two", "other-work", " Work ", true).unwrap();
    let names: Vec<String> = store::calendars(&connection, root)
        .unwrap()
        .into_iter()
        .map(|calendar| calendar.name)
        .collect();
    assert_eq!(names, ["Work", "Work (ada@example.com)"]);

    let again = link(&connection, root, "two", "other-work", "Work", true);
    assert_eq!(again.unwrap_err(), "This calendar is already linked.");
    assert!(link(&connection, root, "gone", "x", "X", true).is_err());
}

#[test]
fn signing_out_forgets_the_secret_and_the_links_but_keeps_the_notes() {
    let (app, cloud, secrets) = (
        app(None),
        Cloud::default(),
        Arc::new(MemoryStore::default()),
    );
    let service = CalendarSync::new(Script::new(&[]), secrets.clone());
    cloud.put("1", event("Tea"));
    sync(&service, &app, &cloud, None);
    let connection = app.core.lock().unwrap().connection().unwrap();
    let account = Account {
        id: app.calendar.account_id.clone(),
        provider: Provider::Icloud,
        label: "ada@icloud.com".into(),
    };
    service.keep(&connection, &account, "secret").unwrap();
    assert_eq!(store::accounts(&connection).unwrap().len(), 1);

    service.sign_out(&connection, &account.id).unwrap();
    assert!(store::accounts(&connection).unwrap().is_empty());
    let links = store::calendars(&connection, &app.calendar.wiki_root).unwrap();
    assert!(links.is_empty());
    assert!(app.note("Tea").is_some());
    assert_eq!(load_secret(secrets.as_ref(), &account.id).unwrap(), None);
}

#[test]
fn signing_in_again_keeps_the_account_and_its_links() {
    let one = account_id(Provider::Google, "Ada@example.com");
    assert_eq!(one, account_id(Provider::Google, "ada@example.com"));
    assert_ne!(one, account_id(Provider::Microsoft, "ada@example.com"));
}
