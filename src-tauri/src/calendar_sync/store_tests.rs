use rusqlite::Connection;

use super::event::EventData;
use super::store::*;

fn calendar(name: &str) -> Calendar {
    Calendar {
        wiki_root: "/wiki".into(),
        account_id: "a".into(),
        remote_id: format!("id-{name}"),
        name: name.into(),
        writable: true,
        ..Calendar::default()
    }
}

#[test]
fn a_calendar_keeps_its_cursor_and_events_until_it_is_removed() {
    let db = Connection::open_in_memory().unwrap();
    init_schema(&db).unwrap();
    init_schema(&db).unwrap();
    let work = add_calendar(&db, &calendar("Work")).unwrap();
    let home = add_calendar(&db, &calendar("Home")).unwrap();
    assert_eq!(cursor(&db, work), Ok(None));
    set_cursor(&db, work, Some("c1")).unwrap();
    assert_eq!(cursor(&db, work), Ok(Some("c1".into())));

    let mut link = Link {
        remote_id: "1".into(),
        uid: "u1".into(),
        title: "Standup".into(),
        etag: "e1".into(),
        ..Link::default()
    };
    put_link(&db, work, &link).unwrap();
    link.etag = "e2".into();
    link.base.location = "Room 5".into();
    link.trail.stamp = "s1".into();
    link.trail.earlier = vec![(String::new(), EventData::default())];
    put_link(&db, work, &link).unwrap();
    assert_eq!(links(&db, work), Ok(vec![link]));
    assert_eq!(links(&db, home), Ok(vec![]));

    remove_calendar(&db, work).unwrap();
    assert_eq!(links(&db, work), Ok(vec![]));
    let left: Vec<_> = calendars(&db, "/wiki")
        .unwrap()
        .into_iter()
        .map(|c| c.name)
        .collect();
    assert_eq!(left, ["Home"]);
}

#[test]
fn two_calendars_of_a_wiki_cannot_share_a_name() {
    let db = Connection::open_in_memory().unwrap();
    init_schema(&db).unwrap();
    add_calendar(&db, &calendar("Work")).unwrap();
    let mut other = calendar("Work");
    other.remote_id = "other".into();
    assert!(add_calendar(&db, &other).is_err());
}
