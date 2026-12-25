//! tiddly-browser: a live web page over the wiki's browser pane.
//!
//! The page runs in a webview that the app makes itself, not through Tauri. A page therefore gets
//! no `__TAURI_INTERNALS__` and cannot call a command. It can only post text to `window.ipc`, and
//! the pane treats that text as untrusted.

use serde::{Deserialize, Serialize};
use tauri::{
    async_runtime::channel, command, plugin::TauriPlugin, webview::PageLoadEvent, AppHandle,
    Emitter, Manager, RunEvent, WebviewWindow, WindowEvent, Wry,
};

use crate::app_core::AppResult;

mod embedded;
use embedded as view;

const BROWSER_EVENT: &str = "browser-event";
/// A page can post anything, so longer messages are dropped.
const MAX_MESSAGE_BYTES: usize = 256 * 1024;

/// The pane's place in the window, in the CSS pixels of the app's own page.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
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

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Go {
    Back,
    Forward,
    Reload,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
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
    /// Text that the page posted.
    Message {
        text: String,
    },
}

/// Web pages only. A page could otherwise open files, or start other apps through their links.
fn is_web_url(url: &str) -> bool {
    tauri::Url::parse(url)
        .is_ok_and(|url| matches!(url.scheme(), "http" | "https") && url.has_host())
}

/// Frames inside a page also start out blank.
fn may_navigate(url: &str) -> bool {
    is_web_url(url) || matches!(url, "about:blank" | "about:srcdoc")
}

fn send(app: &AppHandle, label: &str, event: Event) {
    if matches!(&event, Event::Message { text } if text.len() > MAX_MESSAGE_BYTES) {
        return;
    }
    let _ = app.emit_to(label, BROWSER_EVENT, event);
}

/// Runs `work` where the views live, and waits for its answer.
async fn on_main<T: Send + 'static>(
    app: &AppHandle,
    work: impl FnOnce() -> AppResult<T> + Send + 'static,
) -> AppResult<T> {
    let (sender, mut receiver) = channel(1);
    app.run_on_main_thread(move || {
        let _ = sender.try_send(work());
    })
    .map_err(|error| error.to_string())?;
    receiver
        .recv()
        .await
        .unwrap_or_else(|| Err("The app is closing".into()))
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
    let app = window.app_handle().clone();
    let bounds = placed(&app, bounds)?;
    on_main(&app, move || view::open(&window, &url, bounds, script)).await
}

/// Moves the view, or hides it when `bounds` is missing.
#[command]
pub async fn browser_place(window: WebviewWindow, bounds: Option<Bounds>) -> AppResult<()> {
    let app = window.app_handle().clone();
    let bounds = bounds.map(|bounds| placed(&app, bounds)).transpose()?;
    on_main(&app, move || view::place(window.label(), bounds)).await
}

#[command]
pub async fn browser_go(window: WebviewWindow, to: Go) -> AppResult<()> {
    let app = window.app_handle().clone();
    on_main(&app, move || view::go(window.label(), to)).await
}

/// Hands `message` to the script that `browser_open` put in the page.
#[command]
pub async fn browser_send(window: WebviewWindow, message: serde_json::Value) -> AppResult<()> {
    let app = window.app_handle().clone();
    let call = format!("window.__tiddlyPage?.({message})");
    on_main(&app, move || view::run(window.label(), &call)).await
}

#[command]
pub async fn browser_close(window: WebviewWindow) -> AppResult<()> {
    let app = window.app_handle().clone();
    on_main(&app, move || {
        view::close(window.label());
        Ok(())
    })
    .await
}

/// A view goes when its window closes, and when the app's page reloads and forgets its pane.
pub fn init() -> TauriPlugin<Wry> {
    tauri::plugin::Builder::new("browser")
        .on_page_load(|webview, payload| {
            if payload.event() == PageLoadEvent::Started {
                let label = webview.label().to_string();
                let _ = webview
                    .app_handle()
                    .run_on_main_thread(move || view::close(&label));
            }
        })
        .on_event(|_, event| {
            if let RunEvent::WindowEvent {
                label,
                event: WindowEvent::Destroyed,
                ..
            } = event
            {
                view::close(label);
            }
        })
        .build()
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
    }
}
