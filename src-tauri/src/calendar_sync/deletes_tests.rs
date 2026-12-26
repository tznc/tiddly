//! When a round may delete many events.

use std::collections::BTreeMap;

use super::event::EventData;
use super::round::run_round;
use super::round_tests::*;
use super::sides::*;

/// A calendar during whose requests something else happens.
pub(super) struct Meanwhile<'a>(pub &'a Cloud, pub &'a dyn Fn(&str));

impl Remote for Meanwhile<'_> {
    fn changes(
        &self,
        cursor: Option<&str>,
        known: &BTreeMap<String, String>,
    ) -> Result<Changes, RemoteError> {
        (self.1)("changes");
        self.0.changes(cursor, known)
    }
    fn get(&self, id: &str) -> Result<Option<RemoteEvent>, RemoteError> {
        self.0.get(id)
    }
    fn create(&self, key: &str, event: &EventData) -> Result<RemoteEvent, RemoteError> {
        (self.1)("write");
        self.0.create(key, event)
    }
    fn update(
        &self,
        id: &str,
        etag: &str,
        before: &EventData,
        after: &EventData,
    ) -> Result<RemoteEvent, RemoteError> {
        (self.1)("write");
        self.0.update(id, etag, before, after)
    }
    fn delete(&self, id: &str, etag: &str) -> Result<(), RemoteError> {
        self.0.delete(id, etag)
    }
}

#[test]
fn notes_that_vanish_during_a_round_wait_for_the_user() {
    let (device, cloud) = (device(), Cloud::default());
    (0..6).for_each(|id| drop(cloud.put(&id.to_string(), event(&format!("Event {id}")))));
    device.sync(&cloud);
    device.edit("Event 0", "calendar-location", "Room 5");
    // The folder goes away between two requests of one round.
    let slow = Meanwhile(&cloud, &|_| device.wiki.borrow_mut().0.clear());
    let round = run_round(&device, &slow, &device.calendar, None);
    assert!(
        matches!(round, Err(RoundError::ManyDeletes(_))),
        "{round:?}"
    );
    assert_eq!(cloud.events().len(), 6);
}

#[test]
fn deletions_that_both_sides_made_need_no_answer() {
    let (device, cloud) = (device(), Cloud::default());
    (0..6).for_each(|id| drop(cloud.put(&id.to_string(), event(&format!("Event {id}")))));
    device.sync(&cloud);
    device.wiki.borrow_mut().0.clear();
    (0..6).for_each(|id| cloud.remove(&id.to_string()));
    assert_eq!(device.sync(&cloud).pushed, 0);
}

#[test]
fn an_answer_allows_only_the_deletions_it_was_about() {
    let (device, cloud) = (device(), Cloud::default());
    (0..6).for_each(|id| drop(cloud.put(&id.to_string(), event(&format!("Event {id}")))));
    device.sync(&cloud);
    device.wiki.borrow_mut().0.clear();
    for (count, in_wiki) in [(6, true), (5, false)] {
        let agreed = Some(ManyDeletes { count, in_wiki });
        assert!(run_round(&device, &cloud, &device.calendar, agreed).is_err());
        assert_eq!(cloud.events().len(), 6);
    }
}
