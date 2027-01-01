//! Closing a window, quitting and reloading all wait until the page has saved its wiki.
//! The page answers `leave-window` with `leave_window`, or with `stay_in_window` when a save fails.
//! While its save takes long, it says `still_saving` about once a second.

use std::{
    collections::HashMap,
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use tauri::{
    command, plugin::TauriPlugin, AppHandle, Emitter, Manager, RunEvent, WebviewWindow, Wry,
};

const LEAVE_WINDOW_EVENT: &str = "leave-window";
/// A page that hangs must not keep the window open. A page that saves gets this long again
/// each time it says so, and it gives up by itself when nothing gets saved (`leave-wiki.ts`).
const LIMIT: Duration = Duration::from_secs(5);

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Leave {
    Close,
    Reload,
}

/// The answer when macOS asks to quit, from the Dock or at logout.
#[derive(Debug, PartialEq)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
enum Quit {
    Now,
    Later,
    /// An earlier question still waits for its answer.
    Refused,
}

/// What each window does once its page has saved.
#[derive(Default)]
struct Waiting {
    turn: u64,
    /// macOS waits for `answer_quit`.
    quitting: bool,
    windows: HashMap<String, Wait>,
}

struct Wait {
    turn: u64,
    leave: Leave,
    until: Instant,
}

impl Waiting {
    /// `None` when the window waits already. A close then replaces a reload.
    fn start(&mut self, label: &str, leave: Leave, now: Instant) -> Option<u64> {
        if let Some(wait) = self.windows.get_mut(label) {
            if leave == Leave::Close {
                wait.leave = leave;
            }
            return None;
        }
        self.turn += 1;
        let (turn, until) = (self.turn, now + LIMIT);
        let wait = Wait { turn, leave, until };
        self.windows.insert(label.into(), wait);
        Some(turn)
    }

    fn stop(&mut self, label: &str) -> Option<Leave> {
        self.windows.remove(label).map(|wait| wait.leave)
    }

    /// The limit of a window that waits starts again.
    fn keep(&mut self, label: &str, now: Instant) {
        if let Some(wait) = self.windows.get_mut(label) {
            wait.until = now + LIMIT;
        }
    }

    /// Like `stop`, but only for the wait that `start` numbered `turn`, and only once its
    /// limit has passed. `Err` holds the time that is left.
    fn expire(&mut self, label: &str, turn: u64, now: Instant) -> Result<Option<Leave>, Duration> {
        let Some(wait) = self.windows.get(label).filter(|wait| wait.turn == turn) else {
            return Ok(None);
        };
        match wait.until.checked_duration_since(now) {
            Some(left) if !left.is_zero() => Err(left),
            _ => Ok(self.stop(label)),
        }
    }

    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    fn start_quit(&mut self, open_windows: usize) -> Quit {
        if self.quitting {
            return Quit::Refused;
        }
        self.quitting = open_windows > 0;
        if self.quitting {
            Quit::Later
        } else {
            Quit::Now
        }
    }

    fn stop_quit(&mut self) -> bool {
        std::mem::take(&mut self.quitting)
    }
}

type WaitingState = Mutex<Waiting>;

pub fn init() -> TauriPlugin<Wry> {
    tauri::plugin::Builder::new("leaving")
        .setup(|app, _| {
            app.manage(WaitingState::default());
            #[cfg(target_os = "macos")]
            macos::ask_before_quit(app);
            Ok(())
        })
        .on_event(|app, event| match event {
            // The last window has closed.
            RunEvent::ExitRequested { .. } => answer_quit(app, true),
            // Saves leave the search index for later: write it now, not at the next open.
            RunEvent::Exit => crate::rag::flush(),
            _ => {}
        })
        .build()
}

fn waiting<T>(app: &AppHandle, change: impl FnOnce(&mut Waiting) -> T) -> T {
    let state = app.state::<WaitingState>();
    let mut waiting = state.lock().unwrap_or_else(|error| error.into_inner());
    change(&mut waiting)
}

/// Asks the page of `label` to save, and leaves when it answers or says nothing for `LIMIT`.
pub fn request(app: &AppHandle, label: &str, leave: Leave) {
    let now = Instant::now();
    let Some(turn) = waiting(app, |waiting| waiting.start(label, leave, now)) else {
        return;
    };
    let _ = app.emit_to(label, LEAVE_WINDOW_EVENT, leave);
    let (app, label) = (app.clone(), label.to_string());
    thread::spawn(move || {
        let mut left = LIMIT;
        let expired = loop {
            thread::sleep(left);
            match waiting(&app, |waiting| waiting.expire(&label, turn, Instant::now())) {
                Ok(expired) => break expired,
                Err(more) => left = more,
            }
        };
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

/// Answers macOS if it asked to quit.
fn answer_quit(app: &AppHandle, quit: bool) {
    if waiting(app, Waiting::stop_quit) {
        #[cfg(target_os = "macos")]
        macos::answer_quit(app, quit);
        #[cfg(not(target_os = "macos"))]
        let _ = quit;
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
pub fn still_saving(window: WebviewWindow) {
    let now = Instant::now();
    waiting(window.app_handle(), |waiting| {
        waiting.keep(window.label(), now)
    });
}

#[command]
pub fn stay_in_window(window: WebviewWindow) {
    waiting(window.app_handle(), |waiting| waiting.stop(window.label()));
    answer_quit(window.app_handle(), false);
}

/// The Dock and a logout quit through `terminate:`, which tao does not let the app delay.
#[cfg(target_os = "macos")]
mod macos {
    use std::sync::OnceLock;

    use objc2::{
        ffi::class_addMethod,
        runtime::{AnyClass, AnyObject, Imp, Sel},
        sel, MainThreadMarker,
    };
    use objc2_app_kit::{NSApplication, NSApplicationTerminateReply as Reply};
    use tauri::{AppHandle, Manager};

    use super::{quit, waiting, Quit};

    static APP: OnceLock<AppHandle> = OnceLock::new();

    unsafe extern "C-unwind" fn should_terminate(
        _delegate: &AnyObject,
        _selector: Sel,
        _sender: *mut AnyObject,
    ) -> Reply {
        let Some(app) = APP.get() else {
            return Reply::TerminateNow;
        };
        let open_windows = app.webview_windows().len();
        match waiting(app, |waiting| waiting.start_quit(open_windows)) {
            Quit::Now => Reply::TerminateNow,
            Quit::Refused => Reply::TerminateCancel,
            Quit::Later => {
                quit(app);
                Reply::TerminateLater
            }
        }
    }

    /// Adds `applicationShouldTerminate:` to tao's app delegate, which has none.
    pub fn ask_before_quit(app: &AppHandle) {
        let Some(main_thread) = MainThreadMarker::new() else {
            return;
        };
        let ns_app = NSApplication::sharedApplication(main_thread);
        let Some(delegate) = ns_app.delegate() else {
            return;
        };
        let _ = APP.set(app.clone());
        let object: &AnyObject = (*delegate).as_ref();
        let class: *const AnyClass = object.class();
        // SAFETY: the function has the signature that the type string gives:
        // an NSUInteger result, then self, the selector and one object.
        unsafe {
            let function: Imp = std::mem::transmute(
                should_terminate
                    as unsafe extern "C-unwind" fn(
                        &'static AnyObject,
                        Sel,
                        *mut AnyObject,
                    ) -> Reply,
            );
            class_addMethod(
                class.cast_mut(),
                sel!(applicationShouldTerminate:),
                function,
                c"Q@:@".as_ptr(),
            );
        }
        // AppKit may remember which methods a delegate has, so set it anew.
        ns_app.setDelegate(None);
        ns_app.setDelegate(Some(&delegate));
    }

    pub fn answer_quit(app: &AppHandle, quit: bool) {
        let _ = app.run_on_main_thread(move || {
            if let Some(main_thread) = MainThreadMarker::new() {
                NSApplication::sharedApplication(main_thread)
                    .replyToApplicationShouldTerminate(quit);
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_window_waits_once_and_a_close_replaces_a_reload() {
        let (mut waiting, now) = (Waiting::default(), Instant::now());
        assert!(waiting.start("main", Leave::Reload, now).is_some());
        assert_eq!(waiting.start("main", Leave::Close, now), None);
        assert_eq!(waiting.start("main", Leave::Reload, now), None);
        assert!(waiting.start("other", Leave::Reload, now).is_some());
        assert_eq!(waiting.stop("main"), Some(Leave::Close));
        assert_eq!(waiting.stop("main"), None);
        assert_eq!(waiting.stop("other"), Some(Leave::Reload));
    }

    #[test]
    fn the_time_limit_of_an_answered_wait_does_not_end_the_next_one() {
        let (mut waiting, now) = (Waiting::default(), Instant::now());
        let first = waiting.start("main", Leave::Close, now).unwrap();
        waiting.stop("main");
        let second = waiting.start("main", Leave::Close, now).unwrap();
        assert_eq!(waiting.expire("main", first, now + LIMIT), Ok(None));
        assert_eq!(
            waiting.expire("main", second, now + LIMIT),
            Ok(Some(Leave::Close))
        );
    }

    #[test]
    fn a_page_that_still_saves_gets_its_time_again() {
        let (mut waiting, start) = (Waiting::default(), Instant::now());
        let second = Duration::from_secs(1);
        let turn = waiting.start("main", Leave::Close, start).unwrap();
        waiting.start("other", Leave::Close, start);
        waiting.keep("main", start + 4 * second);
        assert_eq!(waiting.expire("main", turn, start + LIMIT), Err(4 * second));
        // Another window has its own limit.
        assert_eq!(
            waiting.expire("other", turn + 1, start + LIMIT),
            Ok(Some(Leave::Close))
        );
        // A page that says no more is cut.
        assert_eq!(
            waiting.expire("main", turn, start + 4 * second + LIMIT),
            Ok(Some(Leave::Close))
        );
        // A word from a window that does not wait starts nothing.
        waiting.keep("main", start);
        assert_eq!(waiting.stop("main"), None);
    }

    #[test]
    fn a_system_quit_waits_for_open_windows_and_is_answered_once() {
        let mut waiting = Waiting::default();
        assert_eq!(waiting.start_quit(0), Quit::Now);
        assert!(!waiting.stop_quit());
        assert_eq!(waiting.start_quit(2), Quit::Later);
        assert_eq!(waiting.start_quit(2), Quit::Refused);
        assert!(waiting.stop_quit());
        assert!(!waiting.stop_quit());
        assert_eq!(waiting.start_quit(1), Quit::Later);
    }
}
