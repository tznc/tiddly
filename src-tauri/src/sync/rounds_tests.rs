use super::rounds::{Admit, RoundQueue};
use chrono::{DateTime, Duration, Utc};
use uuid::Uuid;

fn t(minutes: i64) -> DateTime<Utc> {
    DateTime::from_timestamp(1_800_000_000, 0).unwrap() + Duration::minutes(minutes)
}

#[test]
fn a_wiki_that_synced_waits_for_the_next_hour() {
    let a = Uuid::new_v4();
    let mut q = RoundQueue::default();
    assert_eq!(q.admit(a, t(0)), Admit::Go);
    q.started(a, true);
    assert_eq!(q.admit(a, t(1)), Admit::Go, "the server says when");
    q.limited(t(60));
    assert!(matches!(q.admit(a, t(2)), Admit::Wait { .. }));
}

#[test]
fn the_device_that_synced_last_lets_another_device_go_first() {
    let a = Uuid::new_v4();
    let mut q = RoundQueue::default();
    q.started(a, true);
    assert_eq!(q.limited(t(60)), t(61), "this device had the round");
    assert!(matches!(q.admit(a, t(60)), Admit::Wait { .. }));
    assert_eq!(q.admit(a, t(61)), Admit::Go);
    assert_eq!(q.limited(t(120)), t(120), "another device had it");
}

#[test]
fn a_rate_limited_wiki_waits_without_asking_the_server() {
    let (a, b) = (Uuid::new_v4(), Uuid::new_v4());
    let mut q = RoundQueue::default();
    assert_eq!(q.admit(b, t(11)), Admit::Go);
    q.limited(t(60));
    assert_eq!(
        q.admit(b, t(12)),
        Admit::Wait {
            next_at: t(60),
            position: 1
        }
    );
    assert_eq!(
        q.admit(a, t(13)),
        Admit::Wait {
            next_at: t(60),
            position: 2
        }
    );
    assert_eq!(q.status(a), (Some(t(60)), Some(2)));
}

#[test]
fn the_oldest_waiting_wiki_goes_first_when_the_hour_opens() {
    let (a, b, c) = (Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4());
    let mut q = RoundQueue::default();
    q.limited(t(60));
    q.admit(b, t(57));
    q.admit(a, t(57));
    q.admit(c, t(58));
    assert_eq!(
        q.admit(a, t(58)),
        Admit::Wait {
            next_at: t(60),
            position: 2
        }
    );
    assert_eq!(
        q.admit(a, t(61)),
        Admit::Wait {
            next_at: t(61),
            position: 2
        },
        "b is first"
    );
    assert_eq!(q.admit(b, t(61)), Admit::Go);
    q.started(b, true);
    assert_eq!(q.status(a), (None, Some(1)), "b left the queue");
    q.limited(t(120));
    assert_eq!(
        q.admit(c, t(72)),
        Admit::Wait {
            next_at: t(121),
            position: 1
        },
        "a went quiet"
    );
}

#[test]
fn a_closed_wiki_leaves_the_queue_after_five_minutes() {
    let (a, b) = (Uuid::new_v4(), Uuid::new_v4());
    let mut q = RoundQueue::default();
    q.limited(t(60));
    q.admit(a, t(0));
    q.admit(b, t(59));
    assert_eq!(q.admit(b, t(61)), Admit::Go, "a stopped asking at t(0)");
}

#[test]
fn paid_wikis_skip_the_queue() {
    let (paid, free) = (Uuid::new_v4(), Uuid::new_v4());
    let mut q = RoundQueue::default();
    q.limited(t(60));
    q.admit(free, t(1));
    q.started(paid, false);
    assert_eq!(q.admit(paid, t(2)), Admit::Go);
    assert_eq!(q.status(paid), (None, None));
}
