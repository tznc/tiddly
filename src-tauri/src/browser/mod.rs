//! tiddly-browser: a live web page over the wiki's browser pane.
//!
//! The page runs in a webview that the app makes itself, not through Tauri. A page therefore gets
//! no `__TAURI_INTERNALS__` and cannot call a command. It can only post text to `window.ipc`, and
//! the pane treats that text as untrusted.

use serde::{Deserialize, Serialize};
use tauri::{
    async_runtime::spawn, command, plugin::TauriPlugin, webview::PageLoadEvent, AppHandle, Emitter,
    Manager, WebviewWindow, Wry,
};

use crate::app_core::AppResult;

#[cfg(target_os = "android")]
mod android;
#[cfg(not(target_os = "android"))]
mod embedded;
#[cfg(target_os = "android")]
use android as view;
#[cfg(not(target_os = "android"))]
use embedded as view;

const BROWSER_EVENT: &str = "browser-event";
/// A page can post anything, so longer messages are dropped.
const MAX_MESSAGE_BYTES: usize = 256 * 1024;

/// The pane's place in the window, in the CSS pixels of the app's own page.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize, Serialize)]
pub struct Bounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl Bounds {
    /// The app's zoom scales its CSS pixels, but not the window that holds the view.
    fn zoomed(self, percent: u16) -> Self {
        let scale = f64::from(percent) / 100.0;
        Self {
            x: self.x * scale,
            y: self.y * scale,
            width: self.width * scale,
            height: self.height * scale,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Go {
    Back,
    Forward,
    Reload,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Event {
    Loading {
        url: String,
    },
    Loaded {
        url: String,
    },
    Title {
        title: String,
    },
    /// Text that the page at `url` posted. The address comes from the webview, not from the page.
    Message {
        url: String,
        text: String,
    },
}

/// Web pages only. A page could otherwise open files, or start other apps through their links.
fn is_web_url(url: &str) -> bool {
    tauri::Url::parse(url)
        .is_ok_and(|url| matches!(url.scheme(), "http" | "https") && url.has_host())
}

/// Frames inside a page also start out blank.
#[cfg_attr(target_os = "android", allow(dead_code))]
fn may_navigate(url: &str) -> bool {
    is_web_url(url) || matches!(url, "about:blank" | "about:srcdoc")
}

fn send(app: &AppHandle, label: &str, event: Event) {
    if matches!(&event, Event::Message { text, .. } if text.len() > MAX_MESSAGE_BYTES) {
        return;
    }
    let _ = app.emit_to(label, BROWSER_EVENT, event);
}

/// What to do with a window's view. `run` hands it to the view of this platform.
#[derive(Debug, Serialize)]
#[serde(tag = "action", rename_all = "lowercase")]
enum Act {
    Open {
        url: String,
        bounds: Bounds,
        script: String,
    },
    /// Hides the view when `bounds` is missing.
    Place {
        bounds: Option<Bounds>,
    },
    Go {
        to: Go,
    },
    Run {
        script: String,
    },
    /// Answers with a PNG in base64. The others answer "".
    Snapshot,
    Close,
}

fn placed(app: &AppHandle, bounds: Bounds) -> AppResult<Bounds> {
    if !cfg!(desktop) {
        return Ok(bounds);
    }
    let core = app.state::<crate::AppHost>();
    let core = core.core.lock().map_err(|error| error.to_string())?;
    Ok(bounds.zoomed(core.ui_zoom()))
}

/// Opens `url` in this window's browser view. `script` runs in each page before the page's own.
#[command]
pub async fn browser_open(
    window: WebviewWindow,
    url: String,
    bounds: Bounds,
    script: String,
) -> AppResult<()> {
    if !is_web_url(&url) {
        return Err("Only http and https pages can be opened".into());
    }
    let bounds = placed(window.app_handle(), bounds)?;
    let open = Act::Open {
        url,
        bounds,
        script,
    };
    view::run(window, open).await.map(drop)
}

/// Moves the view, or hides it when `bounds` is missing.
#[command]
pub async fn browser_place(window: WebviewWindow, bounds: Option<Bounds>) -> AppResult<()> {
    let bounds = bounds
        .map(|bounds| placed(window.app_handle(), bounds))
        .transpose()?;
    view::run(window, Act::Place { bounds }).await.map(drop)
}

#[command]
pub async fn browser_go(window: WebviewWindow, to: Go) -> AppResult<()> {
    view::run(window, Act::Go { to }).await.map(drop)
}

/// Hands `message` to the script that `browser_open` put in the page.
#[command]
pub async fn browser_send(window: WebviewWindow, message: serde_json::Value) -> AppResult<()> {
    let script = format!("window.__tiddlyPage?.({message})");
    view::run(window, Act::Run { script }).await.map(drop)
}

/// A picture of the visible part of the page, as a base64 PNG.
#[command]
pub async fn browser_snapshot(window: WebviewWindow) -> AppResult<String> {
    view::run(window, Act::Snapshot).await
}

#[command]
pub async fn browser_close(window: WebviewWindow) -> AppResult<()> {
    view::run(window, Act::Close).await.map(drop)
}

/// A view goes when its window closes, and when the app's page reloads and forgets its pane.
pub fn init() -> TauriPlugin<Wry> {
    let builder = tauri::plugin::Builder::new("browser").on_page_load(|webview, payload| {
        if payload.event() == PageLoadEvent::Started {
            if let Some(window) = webview.get_webview_window(webview.label()) {
                spawn(view::run(window, Act::Close));
            }
        }
    });
    view::init(builder).build()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_pages_open() {
        for url in ["https://example.com/a?b#c", "http://localhost:3000"] {
            assert!(is_web_url(url), "{url}");
        }
        for url in [
            "file:///etc/passwd",
            "tauri://localhost/index.html",
            "tiddly://share?url=x",
            "javascript:alert(1)",
            "data:text/html,hi",
            "about:blank",
            "example.com",
            "",
        ] {
            assert!(!is_web_url(url), "{url}");
        }
    }

    #[test]
    fn frames_may_be_blank_but_not_leave_the_web() {
        assert!(may_navigate("about:blank"));
        assert!(may_navigate("about:srcdoc"));
        assert!(!may_navigate("about:config"));
        assert!(!may_navigate("tiddly://share?url=x"));
    }

    #[test]
    fn the_view_follows_the_app_zoom() {
        let bounds = Bounds {
            x: 10.0,
            y: 20.0,
            width: 300.0,
            height: 400.0,
        };
        assert_eq!(bounds.zoomed(100), bounds);
        assert_eq!(
            bounds.zoomed(150),
            Bounds {
                x: 15.0,
                y: 30.0,
                width: 450.0,
                height: 600.0
            }
        );
    }

    #[test]
    fn events_name_their_type() {
        let json = serde_json::to_value(Event::Loaded { url: "u".into() }).unwrap();
        assert_eq!(json, serde_json::json!({ "type": "loaded", "url": "u" }));
        // The Android view reads this shape.
        let place = serde_json::to_value(Act::Place { bounds: None }).unwrap();
        assert_eq!(
            place,
            serde_json::json!({ "action": "place", "bounds": null })
        );
    }
}
