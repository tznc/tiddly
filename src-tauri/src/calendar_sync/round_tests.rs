use std::cell::{Cell, RefCell};
use std::collections::BTreeMap;

use rusqlite::Connection;

use super::event::{EventData, When};
use super::round::run_round;
use super::sides::*;
use super::store::{self, Calendar};
use crate::app_core::AppResult;
use crate::TwFields;

#[derive(Default)]
pub(super) struct Wiki(pub BTreeMap<String, TwFields>);

impl Notes for Wiki {
    fn events(&self) -> Vec<Note> {
        let note = |(title, fields): (&String, &TwFields)| Note {
            title: title.clone(),
            fields: fields.clone(),
        };
        self.0.iter().map(note).collect()
    }
    fn exists(&self, title: &str) -> bool {
        self.0.contains_key(title)
    }
    fn save(&mut self, title: &str, fields: TwFields) -> AppResult<()> {
        self.0.insert(title.into(), fields);
        Ok(())
    }
    fn delete(&mut self, title: &str) -> AppResult<()> {
        self.0.remove(title);
        Ok(())
    }
}

pub(super) struct Device {
    pub wiki: RefCell<Wiki>,
    pub db: Connection,
    pub calendar: Calendar,
}

impl LocalSide for Device {
    fn step(&self, work: &mut Step<'_>) -> AppResult<()> {
        work(&mut *self.wiki.borrow_mut(), &self.db)
    }
}

/// A calendar in memory. Its cursor is the number of changes so far.
#[derive(Default)]
pub(super) struct Cloud {
    pub log: RefCell<Vec<Change>>,
    pub refuse: Cell<bool>,
    /// Stores text in a form of its own, as Outlook can.
    pub rewords: Cell<bool>,
    /// Stores what it is sent, but the reply does not arrive.
    pub loses_replies: Cell<bool>,
}

impl Cloud {
    pub fn events(&self) -> BTreeMap<String, RemoteEvent> {
        let mut events = BTreeMap::new();
        for change in self.log.borrow().iter() {
            match change {
                Change::Saved(event) => events.insert(event.id.clone(), (**event).clone()),
                Change::Gone(id) => events.remove(id),
            };
        }
        events
    }
    pub fn put(&self, id: &str, data: EventData) -> RemoteEvent {
        let event = RemoteEvent {
            id: id.into(),
            etag: format!("e{}", self.log.borrow().len()),
            uid: format!("{id}@cloud"),
            key: Some(id.into()),
            data,
        };
        self.log
            .borrow_mut()
            .push(Change::Saved(Box::new(event.clone())));
        event
    }
    pub fn edit(&self, id: &str, change: impl Fn(&mut EventData)) {
        let mut data = self.events()[id].data.clone();
        change(&mut data);
        self.put(id, data);
    }
    pub fn remove(&self, id: &str) {
        self.log.borrow_mut().push(Change::Gone(id.into()));
    }
    fn store(&self, id: &str, mut data: EventData) -> Result<RemoteEvent, RemoteError> {
        if self.rewords.get() && !data.description.starts_with("<p>") {
            data.description = format!("<p>{}</p>", data.description);
        }
        let saved = self.put(id, data);
        match self.loses_replies.get() {
            true => Err(RemoteError::Failed("offline".into())),
            false => Ok(saved),
        }
    }
    fn check(&self, id: &str, etag: &str) -> Result<(), RemoteError> {
        match self.events().get(id) {
            None => Err(RemoteError::Gone),
            Some(event) if event.etag != etag => Err(RemoteError::Conflict),
            Some(_) => Ok(()),
        }
    }
}

impl Remote for Cloud {
    fn changes(
        &self,
        cursor: Option<&str>,
        _: &BTreeMap<String, String>,
    ) -> Result<Changes, RemoteError> {
        let log = self.log.borrow();
        let from = cursor.map_or(0, |cursor| cursor.parse().unwrap());
        // As a service does, this lists only the last change of each event.
        let id = |change: &Change| match change {
            Change::Saved(event) => event.id.clone(),
            Change::Gone(id) => id.clone(),
        };
        let last = |(at, change): &(usize, &Change)| {
            !log[from..][at + 1..]
                .iter()
                .any(|later| id(later) == id(change))
        };
        let listed = log[from..].iter().enumerate().filter(last);
        let changes = listed.map(|(_, change)| change.clone()).collect();
        Ok(Changes {
            changes,
            cursor: Some(log.len().to_string()),
            all_ids: None,
        })
    }
    fn get(&self, id: &str) -> Result<Option<RemoteEvent>, RemoteError> {
        Ok(self.events().remove(id))
    }
    fn create(&self, key: &str, event: &EventData) -> Result<RemoteEvent, RemoteError> {
        if self.refuse.get() {
            return Err(RemoteError::Rejected("no".into()));
        }
        match self.events().remove(key) {
            Some(first) => Ok(first),
            None => self.store(key, event.clone()),
        }
    }
    fn update(
        &self,
        id: &str,
        etag: &str,
        _: &EventData,
        after: &EventData,
    ) -> Result<RemoteEvent, RemoteError> {
        self.check(id, etag)?;
        self.store(id, after.clone())
    }
    fn delete(&self, id: &str, etag: &str) -> Result<(), RemoteError> {
        self.check(id, etag)?;
        self.remove(id);
        Ok(())
    }
}

/// A device on which the user already sends notes to the calendar.
pub(super) fn device() -> Device {
    let device = just_linked("work");
    store::allow_sends(&device.db, device.calendar.id).unwrap();
    device
}

pub(super) fn just_linked(calendar: &str) -> Device {
    let db = Connection::open_in_memory().unwrap();
    store::init_schema(&db).unwrap();
    let mut calendar = Calendar {
        wiki_root: "/wiki".into(),
        account_id: "a".into(),
        remote_id: calendar.into(),
        name: "Work".into(),
        writable: true,
        ..Calendar::default()
    };
    calendar.id = store::add_calendar(&db, &calendar).unwrap();
    let wiki = RefCell::default();
    Device { wiki, db, calendar }
}

impl Device {
    pub fn sync(&self, cloud: &Cloud) -> Report {
        run_round(self, cloud, &self.calendar, None).unwrap()
    }
    pub fn edit(&self, title: &str, name: &str, value: &str) {
        let mut wiki = self.wiki.borrow_mut();
        let note = wiki.0.get_mut(title).unwrap();
        note.insert(name.into(), value.into());
    }
    pub fn titles(&self) -> Vec<String> {
        self.wiki.borrow().0.keys().cloned().collect()
    }
    pub fn field(&self, title: &str, name: &str) -> String {
        self.wiki.borrow().0[title]
            .get(name)
            .cloned()
            .unwrap_or_default()
    }
    pub fn add(&self, title: &str) {
        let note = event(title).new_note("standup@tiddly.local", "Work");
        self.wiki.borrow_mut().0.insert(title.into(), note);
    }
}

pub(super) fn event(title: &str) -> EventData {
    EventData {
        title: title.into(),
        when: When {
            start: "2099-01-04T09:00:00Z".into(),
            end: "2099-01-04T10:00:00Z".into(),
            ..When::default()
        },
        ..EventData::default()
    }
}

/// A device and a calendar that agree on the event `Standup`, id `1`.
pub(super) fn synced() -> (Device, Cloud) {
    let (device, cloud) = (device(), Cloud::default());
    cloud.put("1", event("Standup"));
    assert_eq!(device.sync(&cloud).pulled, 1);
    (device, cloud)
}

#[test]
fn a_round_without_changes_does_nothing() {
    let (device, cloud) = synced();
    assert_eq!(device.titles(), ["Standup"]);
    assert_eq!(device.sync(&cloud), Report::default());
}

#[test]
fn a_remote_rename_keeps_the_note_and_its_own_fields() {
    let (device, cloud) = synced();
    device.edit("Standup", "tags", "CalendarEvent Urgent");
    cloud.edit("1", |event| event.title = "Daily".into());
    device.sync(&cloud);
    assert_eq!(device.titles(), ["Daily"]);
    assert_eq!(device.field("Daily", "tags"), "CalendarEvent Urgent");
}

#[test]
fn an_event_deleted_in_the_calendar_leaves_the_wiki() {
    let (device, cloud) = synced();
    cloud.remove("1");
    device.sync(&cloud);
    assert!(device.titles().is_empty());
}

#[test]
fn a_note_that_already_has_the_uid_is_linked_and_not_doubled() {
    let (device, cloud) = (device(), Cloud::default());
    device.add("Standup");
    device.edit("Standup", "calendar-uid", "1@cloud");
    cloud.put("1", event("Standup"));
    device.sync(&cloud);
    assert_eq!(device.titles(), ["Standup"]);
}

#[test]
pub(super) fn events_that_all_vanish_wait_for_the_user() {
    let (device, cloud) = (device(), Cloud::default());
    for id in 0..6 {
        cloud.put(&id.to_string(), event(&format!("Event {id}")));
    }
    device.sync(&cloud);
    (0..6).for_each(|id: i32| cloud.remove(&id.to_string()));
    let round = |allow| run_round(&device, &cloud, &device.calendar, allow);
    assert_eq!(
        round(None),
        Err(RoundError::Question(Question {
            count: 6,
            ask: Ask::DeleteNotes
        }))
    );
    assert_eq!(device.titles().len(), 6);
    assert_eq!(
        round(Some(Question {
            count: 6,
            ask: Ask::DeleteNotes
        }))
        .unwrap()
        .pulled,
        6
    );
    assert!(device.titles().is_empty());
}
