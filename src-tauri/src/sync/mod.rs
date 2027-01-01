//! Cross-device, multi-user sync. See supabase/migrations for the server side.

pub mod change;
pub mod command_error;
pub mod crypto;
pub mod engine;
pub mod http;
pub mod identity;
pub mod keylog;
pub mod local;
pub mod members;
pub mod presence;
pub mod rounds;
pub mod session;
pub mod store;
pub mod supabase;
pub mod text;
pub mod trash;

#[cfg(test)]
mod change_tests;
#[cfg(test)]
mod crypto_tests;
#[cfg(test)]
mod engine_tests;
#[cfg(test)]
mod identity_tests;
#[cfg(test)]
mod keylog_tests;
#[cfg(test)]
mod live_tests;
#[cfg(test)]
mod local_tests;
#[cfg(test)]
mod members_tests;
#[cfg(test)]
mod presence_tests;
#[cfg(test)]
mod rounds_tests;
#[cfg(test)]
mod session_tests;
#[cfg(test)]
mod store_tests;
#[cfg(test)]
mod supabase_tests;
#[cfg(test)]
mod text_tests;
#[cfg(test)]
mod trash_tests;
