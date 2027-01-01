//! Native dialogs for what a plugin must not do by itself. A plugin can call every
//! command, but it cannot click a dialog that Rust opens.

use std::sync::Mutex;

use tauri::AppHandle;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

/// Error of a command the user did not agree to. The shell stays quiet about it.
const DECLINED: &str = "declined: Nothing was changed, because you did not confirm.";

/// Gets the message and the label of the button that agrees.
type Ask = Box<dyn Fn(&str, &str) -> bool + Send + Sync>;

pub struct Confirmer {
    ask: Ask,
    open: Mutex<()>,
}

impl Confirmer {
    pub fn new(ask: impl Fn(&str, &str) -> bool + Send + Sync + 'static) -> Self {
        Self {
            ask: Box::new(ask),
            open: Mutex::new(()),
        }
    }

    /// Asks in a system dialog. Not for the main thread: it waits for the answer.
    pub fn native(app: AppHandle) -> Self {
        Self::new(move |message, ok| {
            // GTK reads the message as a printf format.
            #[cfg(target_os = "linux")]
            let message = message.replace('%', "%%");
            let dialog = app
                .dialog()
                .message(message)
                .title("Tiddly")
                .kind(MessageDialogKind::Warning)
                .buttons(MessageDialogButtons::OkCancelCustom(
                    ok.to_string(),
                    "Cancel".to_string(),
                ));
            #[cfg(desktop)]
            let dialog = {
                use tauri::Manager;
                let mut windows = app.webview_windows().into_values();
                match windows.find(|window| window.is_focused().unwrap_or(false)) {
                    Some(window) => dialog.parent(&window),
                    None => dialog,
                }
            };
            dialog.blocking_show()
        })
    }

    /// An error unless the user agrees. Only one dialog is open at a time, so a
    /// plugin cannot stack them.
    pub fn require(&self, message: &str, ok: &str) -> Result<(), String> {
        let Ok(_open) = self.open.try_lock() else {
            return Err(DECLINED.into());
        };
        if (self.ask)(message, ok) {
            Ok(())
        } else {
            Err(DECLINED.into())
        }
    }
}

/// Untrusted text as one short line, so that it cannot fake the rest of a message.
/// A long text keeps its start and its end.
pub fn one_line(text: &str) -> String {
    const MAX: usize = 80;
    let shown: String = text
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        // Invisible characters, and those that change the reading direction.
        .filter(|c| !matches!(c, '\u{ad}' | '\u{61c}' | '\u{180e}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}'))
        .collect();
    let line: Vec<char> = shown
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .collect();
    if line.len() <= MAX {
        return line.into_iter().collect();
    }
    let start: String = line[..50].iter().collect();
    let end: String = line[line.len() - 29..].iter().collect();
    format!("{start}…{end}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn untrusted_text_stays_one_short_line() {
        assert_eq!(one_line("a\n\n b\t\u{202e}c\u{7}\u{2028}d"), "a b c d");
        let long = one_line(&format!("$:/plugins/{}/end", "x".repeat(200)));
        assert_eq!(long.chars().count(), 80);
        assert!(long.starts_with("$:/plugins/") && long.ends_with("/end"));
    }
}
