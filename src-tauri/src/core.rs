//! Crate root of `tiddly-web-core` (see web-core/Cargo.toml): the modules of
//! the desktop crate that need no Tauri, terminal, OS keychain or MCP server.
//! The desktop crate (lib.rs) declares the same modules; this file is not
//! part of it.

// Parts of the core are only called from the desktop app for now.
#![allow(dead_code, unused_imports)]

mod anki;
mod app_core;
mod babel_trust;
mod cite;
mod cite_sources;
pub mod graph;
pub mod history;
mod ics;
mod rag;
pub mod sync;
mod workflows;
mod web;

pub type TwFields = std::collections::BTreeMap<String, String>;

pub use app_core::{AppCore, PlatformMode, SharedAppState};
pub use web::{account_name, WebCore};
pub(crate) use app_core::{
    tw_timestamp_now, AppResult, DEFAULT_DESKTOP_WINDOW_LABEL, DEFAULT_RECIPE, ExportMode,
    ExportSubwikiResponse, ExportTheme, PluginList, PLUGIN_DISABLED_PREFIX, SubwikiListResponse, SubwikiRecord,
    TwPutTiddlerResult, WikiSummary,
};
