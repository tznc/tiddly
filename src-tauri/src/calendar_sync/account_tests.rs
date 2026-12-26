//! Signing in and out while other work runs, and what an account may write.

use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use rusqlite::Connection;

use super::api::*;
use super::api_tests::{app, Script};
use super::round_tests::*;
use super::service::CalendarSync;
use super::store::{self, Account, Calendar, Provider};
use crate::ai_keys::MemoryStore;
use crate::sync::http::{Http, HttpRequest, HttpResponse};

fn account() -> Account {
    Account {
        id: "one".into(),
        provider: Provider::Google,
        label: "ada@example.com".into(),
    }
}

/// Says when a request arrives and answers it when told to.
struct Slow(Sender<()>, Mutex<Receiver<()>>);

impl Http for Slow {
    fn send(&self, _: HttpRequest, _: u64) -> Result<HttpResponse, String> {
        self.0.send(()).unwrap();
        self.1.lock().unwrap().recv().unwrap();
        let body = r#"{"access_token":"a1","refresh_token":"late","expires_in":3600}"#;
        Ok(HttpResponse {
            status: 200,
            body: body.into(),
        })
    }
}

/// Runs `work` while the account's token is being replaced.
fn during_refresh(work: impl Fn(&CalendarSync, &Connection) + Send) -> Option<String> {
    let (arrived, wait) = channel();
    let (answer, answers) = channel();
    let http = Arc::new(Slow(arrived, Mutex::new(answers)));
    let secrets = Arc::new(MemoryStore::default());
    let sync = CalendarSync::new(http.clone(), secrets.clone());
    let db = Connection::open_in_memory().unwrap();
    store::init_schema(&db).unwrap();
    sync.keep(&db, &account(), "r1").unwrap();
    let session = Arc::new(OAuthSession::new(app(), "one", secrets.clone(), http));
    let open: Arc<dyn Access> = session.clone();
    sync.sessions.lock().unwrap().insert("one".into(), open);
    std::thread::scope(|scope| {
        scope.spawn(|| session.header(None));
        wait.recv().unwrap();
        let sync = &sync;
        let other = scope.spawn(move || work(sync, &db));
        std::thread::sleep(Duration::from_millis(100));
        answer.send(()).unwrap();
        other.join().unwrap();
    });
    assert!(session.header(None).is_err());
    load_secret(secrets.as_ref(), "one").unwrap()
}

#[test]
fn a_token_that_arrives_after_a_sign_out_is_not_kept() {
    let left = during_refresh(|sync, db| sync.sign_out(db, "one").unwrap());
    assert_eq!(left, None);
}

#[test]
fn a_token_that_arrives_after_a_new_sign_in_does_not_replace_it() {
    let left = during_refresh(|sync, db| sync.keep(db, &account(), "new").unwrap());
    assert_eq!(left.as_deref(), Some("new"));
}

#[test]
fn a_new_sign_in_clears_the_signed_out_state() {
    let sync = CalendarSync::new(Script::new(&[]), Arc::new(MemoryStore::default()));
    let app = super::local_tests::app(None);
    let root = &app.calendar.wiki_root;
    let refuse = |_: &Calendar, _: &mut dyn FnMut(&dyn super::sides::Remote)| {
        Err(super::sides::RemoteError::SignedOut)
    };
    sync.sync_with(&app.core, root, None, None, &refuse);
    assert!(sync.state(app.calendar.id).signed_out);
    let db = app.core.lock().unwrap().connection().unwrap();
    sync.keep(&db, &account(), "new").unwrap();
    assert!(!sync.state(app.calendar.id).signed_out);
}

#[test]
fn the_right_to_write_follows_the_service() {
    let device = device();
    let db = &device.db;
    store::set_writable(db, "a", "work", false).unwrap();
    assert!(!store::calendars(db, "/wiki").unwrap()[0].writable);
    store::set_writable(db, "other", "work", true).unwrap();
    assert!(!store::calendars(db, "/wiki").unwrap()[0].writable);
}

#[test]
fn an_edit_in_a_read_only_calendar_is_reported() {
    let (mut device, cloud) = synced();
    device.calendar.writable = false;
    device.edit("Standup", "calendar-location", "Room 5");
    let report = device.sync(&cloud);
    assert_eq!((report.pushed, report.problems.len()), (0, 1));
    assert!(report.problems[0].starts_with("Standup: "));
    assert_eq!(cloud.events()["1"].data.location, "");
}
