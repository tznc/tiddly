//! Crate root of `tiddly-web-core` (see web-core/Cargo.toml): the modules of
//! the desktop crate that need no Tauri, terminal, OS keychain or MCP server.
//! The desktop crate (lib.rs) declares the same modules; this file is not
//! part of it.

// Parts of the core are only called from the desktop app for now.
#![allow(dead_code, unused_imports)]

mod anki;
mod app_core;
mod babel_trust;
#[cfg(not(target_arch = "wasm32"))]
#[doc(hidden)]
pub mod bench;
mod cite;
mod cite_sources;
pub mod graph;
pub mod history;
mod ics;
mod rag;
pub mod sync;
mod web;
mod workflows;

pub type TwFields = std::collections::BTreeMap<String, String>;

pub(crate) use app_core::{
    tw_timestamp_now, AppResult, ExportMode, ExportSubwikiResponse, ExportTheme, PluginList,
    SubwikiListResponse, SubwikiRecord, TwPutTiddlerResult, WikiSummary,
    DEFAULT_DESKTOP_WINDOW_LABEL, DEFAULT_RECIPE, PLUGIN_DISABLED_PREFIX,
};
pub use app_core::{AppCore, PlatformMode, SharedAppState};
pub use web::{account_name, WebCore};
