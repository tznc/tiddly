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

/// Height of the page's header at 100% zoom (`BAR_HEIGHT` in src/title-bar.ts).
const HEADER_HEIGHT: f64 = 40.0;

/// How far below their configured place the window buttons are centred in the zoomed header,
/// which grows with the zoom above 100% and keeps its height below.
fn buttons_offset(percent: u16) -> f64 {
    HEADER_HEIGHT / 2.0 * (f64::from(percent.max(100)) / 100.0 - 1.0)
}

#[cfg(target_os = "macos")]
mod macos {
    use std::cell::{Cell, RefCell};

    use objc2::{
        define_class, msg_send,
        rc::{Retained, Weak},
        sel, DefinedClass, MainThreadMarker, MainThreadOnly,
    };
    use objc2_app_kit::{
        NSViewFrameDidChangeNotification, NSWindow, NSWindowButton, NSWindowStyleMask,
    };
    use objc2_foundation::{
        ns_string, NSNotification, NSNotificationCenter, NSObject, NSUserDefaults,
    };
    use tauri::{
        command, plugin::TauriPlugin, Manager, Runtime, WebviewWindow, WebviewWindowBuilder, Wry,
    };

    use super::{buttons_offset, double_click_action, DoubleClick};

    struct ButtonsIvars {
        window: Weak<NSWindow>,
        /// `trafficLightPosition.y` from the config.
        top: f64,
        offset: Cell<f64>,
    }

    define_class!(
        /// Holds the buttons of one window in place. wry puts them back at the configured
        /// position each time the window draws, so this corrects the title bar after each change.
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "TiddlyWindowButtons"]
        #[ivars = ButtonsIvars]
        struct WindowButtons;

        impl WindowButtons {
            #[unsafe(method(titleBarChanged:))]
            fn title_bar_changed(&self, _: &NSNotification) {
                // Without an offset wry's own position is right.
                if self.ivars().offset.get() > 0.0 {
                    self.place();
                }
            }
        }
    );

    impl WindowButtons {
        fn new(mtm: MainThreadMarker, window: &Retained<NSWindow>, top: f64) -> Retained<Self> {
            let this = Self::alloc(mtm).set_ivars(ButtonsIvars {
                window: Weak::from_retained(window),
                top,
                offset: Cell::new(0.0),
            });
            let this: Retained<Self> = unsafe { msg_send![super(this), init] };
            if let Some(title_bar) = title_bar(window) {
                // The center drops an observer by itself when the observer is freed.
                unsafe {
                    NSNotificationCenter::defaultCenter().addObserver_selector_name_object(
                        &this,
                        sel!(titleBarChanged:),
                        Some(NSViewFrameDidChangeNotification),
                        Some(&title_bar),
                    );
                }
            }
            this
        }

        /// Same sums as `inset_traffic_lights` in wry: a taller title bar lowers the buttons.
        fn place(&self) {
            let Some(window) = self.ivars().window.load() else {
                return;
            };
            // Full screen has a title bar of its own, which slides in from the top.
            if window.styleMask().contains(NSWindowStyleMask::FullScreen) {
                return;
            }
            let (Some(close), Some(title_bar)) = (
                window.standardWindowButton(NSWindowButton::CloseButton),
                title_bar(&window),
            ) else {
                return;
            };
            let mut frame = title_bar.frame();
            frame.size.height =
                close.frame().size.height + self.ivars().top + self.ivars().offset.get();
            frame.origin.y = window.frame().size.height - frame.size.height;
            if frame != title_bar.frame() {
                title_bar.setFrame(frame);
            }
        }
    }

    /// The view around the window buttons.
    fn title_bar(window: &NSWindow) -> Option<Retained<objc2_app_kit::NSView>> {
        let close = window.standardWindowButton(NSWindowButton::CloseButton)?;
        unsafe { close.superview()?.superview() }
    }

    thread_local! {
        static BUTTONS: RefCell<Vec<Retained<WindowButtons>>> = const { RefCell::new(Vec::new()) };
    }

    /// Keeps the window buttons in the middle of the header, which zooms while they do not.
    pub fn center_buttons(window: &tauri::Window, percent: u16) -> tauri::Result<()> {
        let config = window.config().app.windows.first();
        let Some(top) = config.and_then(|window| Some(window.traffic_light_position.as_ref()?.y))
        else {
            return Ok(());
        };
        let target = window.clone();
        window.run_on_main_thread(move || {
            let (Some(mtm), Ok(ns_window)) = (MainThreadMarker::new(), target.ns_window()) else {
                return;
            };
            let Some(ns_window) = (unsafe { Retained::retain(ns_window.cast::<NSWindow>()) })
            else {
                return;
            };
            let buttons = BUTTONS.with_borrow_mut(|all| {
                all.retain(|buttons| buttons.ivars().window.load().is_some());
                let known = all
                    .iter()
                    .find(|buttons| buttons.ivars().window.load().as_ref() == Some(&ns_window));
                known.cloned().unwrap_or_else(|| {
                    let new = WindowButtons::new(mtm, &ns_window, top);
                    all.push(new.clone());
                    new
                })
            });
            buttons.ivars().offset.set(buttons_offset(percent));
            buttons.place();
        })
    }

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

    #[test]
    fn window_buttons_move_down_to_the_middle_of_a_zoomed_header() {
        // The header is 40pt tall at 100% and grows with the zoom, but is never shorter (title-bar.ts).
        assert_eq!(buttons_offset(50), 0.0);
        assert_eq!(buttons_offset(100), 0.0);
        assert_eq!(buttons_offset(125), 5.0);
        assert_eq!(buttons_offset(200), 20.0);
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
