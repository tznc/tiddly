//! App zoom: one percentage for every wiki and window on this computer, saved in `app_settings`.
//! The View menu, the keys (`zoom_keys.js`) and the slider in Settings all change it here.

use tauri::{command, AppHandle, Emitter, Manager, State};

use crate::{app_core::AppResult, AppCore, AppHost};

const UI_ZOOM_SETTING: &str = "ui_zoom";
const UI_ZOOM_CHANGED_EVENT: &str = "ui-zoom-changed";
const MIN: u16 = 50;
const MAX: u16 = 200;
const STEP: u16 = 5;
const DEFAULT: u16 = 100;

impl AppCore {
    pub(crate) fn ui_zoom(&self) -> u16 {
        let saved = self.get_setting(UI_ZOOM_SETTING).ok().flatten();
        saved
            .and_then(|value| value.parse().ok())
            .filter(|percent| (MIN..=MAX).contains(percent) && percent % STEP == 0)
            .unwrap_or(DEFAULT)
    }

    /// Saves what `change` makes of the current zoom, on the nearest step in range.
    fn update_ui_zoom(&self, change: impl FnOnce(u16) -> u16) -> AppResult<u16> {
        let percent = change(self.ui_zoom()).clamp(MIN, MAX);
        let percent = (percent + STEP / 2) / STEP * STEP;
        self.set_setting(UI_ZOOM_SETTING, &percent.to_string())?;
        Ok(percent)
    }
}

/// `None` where the app has no zoom of its own (iOS and Android).
#[command]
pub fn ui_zoom(state: State<'_, AppHost>) -> AppResult<Option<u16>> {
    let core = state.core.lock().map_err(|error| error.to_string())?;
    Ok(cfg!(desktop).then(|| core.ui_zoom()))
}

#[command]
pub fn set_ui_zoom(app: AppHandle, percent: u16) -> AppResult<()> {
    update(&app, |_| percent)
}

#[command]
pub fn step_ui_zoom(app: AppHandle, zoom_in: bool) -> AppResult<()> {
    step(&app, zoom_in)
}

pub fn step(app: &AppHandle, zoom_in: bool) -> AppResult<()> {
    update(app, |percent| {
        if zoom_in {
            percent + STEP
        } else {
            percent - STEP
        }
    })
}

fn update(app: &AppHandle, change: impl FnOnce(u16) -> u16) -> AppResult<()> {
    let percent = {
        let host = app.state::<AppHost>();
        let core = host.core.lock().map_err(|error| error.to_string())?;
        core.update_ui_zoom(change)?
    };
    for window in app.webview_windows().values() {
        apply(window.as_ref(), percent).map_err(|error| error.to_string())?;
    }
    app.emit(UI_ZOOM_CHANGED_EVENT, percent)
        .map_err(|error| error.to_string())
}

fn apply(webview: &tauri::Webview, percent: u16) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    crate::title_bar::center_buttons(&webview.window(), percent)?;
    webview.set_zoom(f64::from(percent) / 100.0)
}

/// Listens for the zoom keys in every frame and opens each new window at the saved zoom.
#[cfg(desktop)]
pub fn init() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("ui-zoom")
        .js_init_script_on_all_frames(include_str!("zoom_keys.js"))
        .on_webview_ready(|webview| restore(&webview))
        .build()
}

/// Tauri opens the first window before `setup` creates `AppHost`, so `setup` calls this again.
#[cfg(desktop)]
pub fn restore(webview: &tauri::Webview) {
    let Some(host) = webview.try_state::<AppHost>() else {
        return;
    };
    let percent = host.core.lock().map_or(DEFAULT, |core| core.ui_zoom());
    let _ = apply(webview, percent);
}

#[cfg(test)]
mod tests {
    use crate::{AppCore, PlatformMode};
    use tempfile::tempdir;

    fn core(dir: &std::path::Path) -> AppCore {
        AppCore::new(dir.to_path_buf(), PlatformMode::Desktop).expect("open app data")
    }

    #[test]
    fn a_missing_or_broken_saved_zoom_is_100() {
        let dir = tempdir().unwrap();
        let core = core(dir.path());
        assert_eq!(core.ui_zoom(), 100);
        for broken in ["", "big", "-50", "0", "45", "205", "103", "1e9"] {
            core.set_setting("ui_zoom", broken).unwrap();
            assert_eq!(core.ui_zoom(), 100, "{broken:?}");
        }
    }

    #[test]
    fn the_zoom_survives_a_restart() {
        let dir = tempdir().unwrap();
        assert_eq!(core(dir.path()).update_ui_zoom(|_| 125).unwrap(), 125);
        assert_eq!(core(dir.path()).ui_zoom(), 125);
    }

    #[test]
    fn steps_stop_at_both_ends() {
        let dir = tempdir().unwrap();
        let core = core(dir.path());
        assert_eq!(core.update_ui_zoom(|z| z + 5).unwrap(), 105);
        assert_eq!(core.update_ui_zoom(|z| z - 5).unwrap(), 100);
        core.update_ui_zoom(|_| 200).unwrap();
        assert_eq!(core.update_ui_zoom(|z| z + 5).unwrap(), 200);
        core.update_ui_zoom(|_| 50).unwrap();
        assert_eq!(core.update_ui_zoom(|z| z - 5).unwrap(), 50);
        assert_eq!(core.update_ui_zoom(|_| 123).unwrap(), 125);
        assert_eq!(core.update_ui_zoom(|_| u16::MAX).unwrap(), 200);
    }
}
