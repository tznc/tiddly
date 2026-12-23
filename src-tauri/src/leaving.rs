//! Closing a window, quitting and reloading all wait until the page has saved its wiki.
//! The page answers `leave-window` with `leave_window`, or with `stay_in_window` when a save fails.

use std::{collections::HashMap, sync::Mutex, thread, time::Duration};

use serde::{Deserialize, Serialize};
use tauri::{command, plugin::TauriPlugin, AppHandle, Emitter, Manager, WebviewWindow, Wry};

const LEAVE_WINDOW_EVENT: &str = "leave-window";
/// A page that hangs must not keep the window open.
const LIMIT: Duration = Duration::from_secs(5);

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Leave {
    Close,
    Reload,
}

/// What each window does once its page has saved.
#[derive(Default)]
struct Waiting {
    turn: u64,
    windows: HashMap<String, (u64, Leave)>,
}

impl Waiting {
    /// `None` when the window waits already. A close then replaces a reload.
    fn start(&mut self, label: &str, leave: Leave) -> Option<u64> {
        if let Some((_, waiting)) = self.windows.get_mut(label) {
            if leave == Leave::Close {
                *waiting = leave;
            }
            return None;
        }
        self.turn += 1;
        self.windows.insert(label.into(), (self.turn, leave));
        Some(self.turn)
    }

    fn stop(&mut self, label: &str) -> Option<Leave> {
        self.windows.remove(label).map(|(_, leave)| leave)
    }

    /// Like `stop`, but only for the wait that `start` numbered `turn`.
    fn expire(&mut self, label: &str, turn: u64) -> Option<Leave> {
        let (waiting, _) = self.windows.get(label)?;
        (*waiting == turn).then(|| self.stop(label)).flatten()
    }
}

type WaitingState = Mutex<Waiting>;

pub fn init() -> TauriPlugin<Wry> {
    tauri::plugin::Builder::new("leaving")
        .setup(|app, _| {
            app.manage(WaitingState::default());
            Ok(())
        })
        .build()
}

fn waiting<T>(app: &AppHandle, change: impl FnOnce(&mut Waiting) -> T) -> T {
    let state = app.state::<WaitingState>();
    let mut waiting = state.lock().unwrap_or_else(|error| error.into_inner());
    change(&mut waiting)
}

/// Asks the page of `label` to save, and leaves when it answers or after `LIMIT`.
pub fn request(app: &AppHandle, label: &str, leave: Leave) {
    let Some(turn) = waiting(app, |waiting| waiting.start(label, leave)) else {
        return;
    };
    let _ = app.emit_to(label, LEAVE_WINDOW_EVENT, leave);
    let (app, label) = (app.clone(), label.to_string());
    thread::spawn(move || {
        thread::sleep(LIMIT);
        let expired = waiting(&app, |waiting| waiting.expire(&label, turn));
        if let (Some(leave), Some(window)) = (expired, app.get_webview_window(&label)) {
            let _ = perform(&window, leave);
        }
    });
}

/// The app exits when its last window has closed.
pub fn quit(app: &AppHandle) {
    for window in app.webview_windows().values() {
        let _ = window.close();
    }
}

fn perform(window: &WebviewWindow, leave: Leave) -> tauri::Result<()> {
    match leave {
        Leave::Close => window.destroy(),
        Leave::Reload => window.reload(),
    }
}

/// `asked` is what the page was told; a close may have replaced it since.
#[command]
pub fn leave_window(window: WebviewWindow, asked: Leave) -> tauri::Result<()> {
    let leave = waiting(window.app_handle(), |waiting| waiting.stop(window.label()));
    perform(&window, leave.unwrap_or(asked))
}

#[command]
pub fn stay_in_window(window: WebviewWindow) {
    waiting(window.app_handle(), |waiting| waiting.stop(window.label()));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_window_waits_once_and_a_close_replaces_a_reload() {
        let mut waiting = Waiting::default();
        assert!(waiting.start("main", Leave::Reload).is_some());
        assert_eq!(waiting.start("main", Leave::Close), None);
        assert_eq!(waiting.start("main", Leave::Reload), None);
        assert!(waiting.start("other", Leave::Reload).is_some());
        assert_eq!(waiting.stop("main"), Some(Leave::Close));
        assert_eq!(waiting.stop("main"), None);
        assert_eq!(waiting.stop("other"), Some(Leave::Reload));
    }

    #[test]
    fn the_time_limit_of_an_answered_wait_does_not_end_the_next_one() {
        let mut waiting = Waiting::default();
        let first = waiting.start("main", Leave::Close).unwrap();
        waiting.stop("main");
        let second = waiting.start("main", Leave::Close).unwrap();
        assert_eq!(waiting.expire("main", first), None);
        assert_eq!(waiting.expire("main", second), Some(Leave::Close));
    }
}
