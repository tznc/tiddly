//! Two-way sync between `CalendarEvent` notes and an outside calendar.
//!
//! A round pulls, then pushes. Pulling merges each changed remote event into its note, field by
//! field, against the copy both sides last agreed on. Pushing sends what still differs from it.

mod api;
mod caldav;
mod connect;
mod event;
mod google;
mod ics_edit;
mod ics_read;
mod local;
mod microsoft;
mod ms_event;
mod ms_recurrence;
mod oauth;
mod push;
mod round;
mod service;
mod sides;
mod store;
mod zone;

pub(crate) use connect::providers;
pub(crate) use service::{link, CalendarState, CalendarSync};
pub(crate) use sides::{Question, RemoteCalendar};
pub(crate) use store::{
    accounts, calendars as linked, init_schema, remove_calendar as unlink, Account, Provider,
};

#[cfg(test)]
mod account_tests;
#[cfg(test)]
mod api_tests;
#[cfg(test)]
mod caldav_tests;
#[cfg(test)]
mod connect_tests;
#[cfg(test)]
mod deletes_tests;
#[cfg(test)]
mod draft_tests;
#[cfg(test)]
mod event_tests;
#[cfg(test)]
mod google_tests;
#[cfg(test)]
mod ics_edit_tests;
#[cfg(test)]
mod ics_read_tests;
#[cfg(test)]
mod identity_tests;
#[cfg(test)]
mod local_tests;
#[cfg(test)]
mod microsoft_tests;
#[cfg(test)]
mod ms_event_tests;
#[cfg(test)]
mod oauth_tests;
#[cfg(test)]
mod push_tests;
#[cfg(test)]
mod reply_tests;
#[cfg(test)]
mod round_tests;
#[cfg(test)]
mod send_tests;
#[cfg(test)]
mod service_tests;
#[cfg(test)]
mod store_tests;
