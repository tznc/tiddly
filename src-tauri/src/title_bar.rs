//! macOS only: the page draws under the window buttons and its header acts as the title bar
//! (src/title-bar.ts). `tauri.macos.conf.json` holds the window settings.

#[derive(Debug, PartialEq)]
enum DoubleClick {
    Zoom,
    Minimize,
    Nothing,
}

/// `setting` is `AppleActionOnDoubleClick`, which is absent until the user changes it.
fn double_click_action(setting: Option<&str>) -> DoubleClick {
    match setting {
        Some("Minimize") => DoubleClick::Minimize,
        Some("None") => DoubleClick::Nothing,
        // "Maximize" (Zoom), and "Fill", which has no public API; zooming is the closest.
        _ => DoubleClick::Zoom,
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use objc2_foundation::{ns_string, NSUserDefaults};
    use tauri::{
        command, plugin::TauriPlugin, Manager, Runtime, WebviewWindow, WebviewWindowBuilder, Wry,
    };

    use super::{double_click_action, DoubleClick};

    /// Tells the page, before it loads, that the window buttons are drawn over it.
    pub fn init() -> TauriPlugin<Wry> {
        tauri::plugin::Builder::new("title-bar")
            .js_init_script("window.__TIDDLY_OVERLAY_TITLE_BAR__ = true;")
            .build()
    }

    /// Gives a window built in Rust the same title bar as the one from the config.
    pub fn overlay<'a, R: Runtime, M: Manager<R>>(
        builder: WebviewWindowBuilder<'a, R, M>,
        config: &tauri::Config,
    ) -> WebviewWindowBuilder<'a, R, M> {
        let Some(window) = config.app.windows.first() else {
            return builder;
        };
        let builder = builder
            .title_bar_style(window.title_bar_style)
            .hidden_title(window.hidden_title);
        match &window.traffic_light_position {
            Some(at) => builder.traffic_light_position(tauri::LogicalPosition::new(at.x, at.y)),
            None => builder,
        }
    }

    // Imported, not written `tauri::command`: tauri_test collects that path on every system.
    #[command]
    pub fn title_bar_double_click(window: WebviewWindow) -> tauri::Result<()> {
        let setting = NSUserDefaults::standardUserDefaults()
            .stringForKey(ns_string!("AppleActionOnDoubleClick"))
            .map(|value| value.to_string());
        match double_click_action(setting.as_deref()) {
            DoubleClick::Zoom if window.is_maximized()? => window.unmaximize(),
            DoubleClick::Zoom => window.maximize(),
            DoubleClick::Minimize => window.minimize(),
            DoubleClick::Nothing => Ok(()),
        }
    }
}
#[cfg(target_os = "macos")]
pub use macos::*;

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    #[test]
    fn double_click_follows_the_system_setting() {
        assert_eq!(double_click_action(None), DoubleClick::Zoom);
        assert_eq!(double_click_action(Some("Maximize")), DoubleClick::Zoom);
        assert_eq!(double_click_action(Some("Fill")), DoubleClick::Zoom);
        assert_eq!(double_click_action(Some("Minimize")), DoubleClick::Minimize);
        assert_eq!(double_click_action(Some("None")), DoubleClick::Nothing);
    }

    /// Tauri replaces the whole `windows` array, so the macOS copy must not drift.
    #[test]
    fn macos_window_differs_from_the_others_only_in_its_title_bar() {
        let read = |text: &str| -> Value {
            let config: Value = serde_json::from_str(text).unwrap();
            config["app"]["windows"].clone()
        };
        let mut expected = read(include_str!("../tauri.conf.json"));
        assert_eq!(expected.as_array().unwrap().len(), 1);
        let window = expected[0].as_object_mut().unwrap();
        assert!(!window.contains_key("titleBarStyle"));
        window.insert("titleBarStyle".into(), json!("Overlay"));
        window.insert("hiddenTitle".into(), json!(true));
        window.insert("trafficLightPosition".into(), json!({ "x": 13, "y": 18 }));
        assert_eq!(read(include_str!("../tauri.macos.conf.json")), expected);
    }
}
