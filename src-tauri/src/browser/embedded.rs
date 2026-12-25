//! The view on desktop and iOS: a wry webview beside the app's own. Everything here runs on the
//! main thread, where the views have to stay.

use std::{cell::RefCell, collections::HashMap};

use tauri::{AppHandle, Manager, WebviewWindow};
use wry::{
    dpi::{LogicalPosition, LogicalSize},
    NewWindowResponse, PageLoadEvent, Rect, WebContext, WebView, WebViewBuilder,
};

use super::{is_web_url, may_navigate, send, Bounds, Event, Go};
use crate::app_core::AppResult;

thread_local! {
    static VIEWS: RefCell<HashMap<String, WebView>> = RefCell::default();
    /// Cookies and storage of web pages, shared by all windows and apart from the app's own.
    static CONTEXT: RefCell<Option<WebContext>> = const { RefCell::new(None) };
}

fn text(error: impl ToString) -> String {
    error.to_string()
}

fn rect(bounds: Bounds) -> Rect {
    Rect {
        position: LogicalPosition::new(bounds.x, bounds.y).into(),
        size: LogicalSize::new(bounds.width, bounds.height).into(),
    }
}

/// No view is not an error: the pane can close while a call is on its way.
fn with_view(label: &str, act: impl FnOnce(&WebView) -> wry::Result<()>) -> AppResult<()> {
    VIEWS.with_borrow(|views| views.get(label).map_or(Ok(()), act).map_err(text))
}

pub fn open(window: &WebviewWindow, url: &str, bounds: Bounds, script: String) -> AppResult<()> {
    let label = window.label();
    if VIEWS.with_borrow(|views| views.contains_key(label)) {
        place(label, Some(bounds))?;
        return with_view(label, |view| view.load_url(url));
    }
    let view = build(window, url, bounds, script)?;
    VIEWS.with_borrow_mut(|views| views.insert(label.into(), view));
    place(label, Some(bounds))
}

fn build(window: &WebviewWindow, url: &str, bounds: Bounds, script: String) -> AppResult<WebView> {
    let data = window.path().app_data_dir().map_err(text)?.join("browser");
    let sender = |make: fn(String) -> Event| {
        let (app, label): (AppHandle, String) =
            (window.app_handle().clone(), window.label().into());
        move |value: String| send(&app, &label, make(value))
    };
    let loading = sender(|url| Event::Loading { url });
    let loaded = sender(|url| Event::Loaded { url });
    let titled = sender(|title| Event::Title { title });
    let message = sender(|text| Event::Message { text });
    let (popup_app, popup_label) = (window.app_handle().clone(), window.label().to_string());

    CONTEXT.with_borrow_mut(|context| {
        let context = context.get_or_insert_with(|| WebContext::new(Some(data)));
        let builder = WebViewBuilder::new_with_web_context(context)
            .with_url(url)
            .with_bounds(rect(bounds))
            .with_initialization_script(script)
            .with_back_forward_navigation_gestures(true)
            .with_navigation_handler(|url| may_navigate(&url))
            .with_download_started_handler(|_, _| false)
            // A link to a new window opens in the same view.
            .with_new_window_req_handler(move |url, _| {
                if is_web_url(&url) {
                    let label = popup_label.clone();
                    let _ = popup_app.run_on_main_thread(move || {
                        let _ = with_view(&label, |view| view.load_url(&url));
                    });
                }
                NewWindowResponse::Deny
            })
            .with_on_page_load_handler(move |event, url| match event {
                PageLoadEvent::Started => loading(url),
                PageLoadEvent::Finished => loaded(url),
            })
            .with_document_title_changed_handler(titled)
            .with_ipc_handler(move |request| message(request.into_body()));
        #[cfg(target_os = "linux")]
        return linux::build(window, builder);
        #[cfg(not(target_os = "linux"))]
        builder.build_as_child(window).map_err(text)
    })
}

pub fn place(label: &str, bounds: Option<Bounds>) -> AppResult<()> {
    with_view(label, |view| {
        if let Some(bounds) = bounds {
            #[cfg(target_os = "ios")]
            ios::place(view, bounds);
            #[cfg(target_os = "linux")]
            linux::place(view, bounds);
            #[cfg(not(any(target_os = "ios", target_os = "linux")))]
            view.set_bounds(rect(bounds))?;
        }
        view.set_visible(bounds.is_some())
    })
}

pub fn go(label: &str, to: Go) -> AppResult<()> {
    match to {
        Go::Back => run(label, "history.back()"),
        Go::Forward => run(label, "history.forward()"),
        Go::Reload => with_view(label, WebView::reload),
    }
}

pub fn run(label: &str, script: &str) -> AppResult<()> {
    with_view(label, |view| view.evaluate_script(script))
}

pub fn close(label: &str) {
    // Dropped after the borrow ends: closing a view can call back into this module.
    let view = VIEWS.with_borrow_mut(|views| views.remove(label));
    drop(view);
}

#[cfg(target_os = "linux")]
mod linux {
    use gtk::prelude::*;
    use tauri::WebviewWindow;
    use wry::{WebView, WebViewBuilder, WebViewBuilderExtUnix, WebViewExtUnix};

    use super::{text, Bounds};
    use crate::app_core::AppResult;

    /// Holds the views above the app's page. GTK stacks widgets only in an overlay, so the app's
    /// own webview moves into one the first time.
    fn layer(window: &WebviewWindow) -> AppResult<gtk::Fixed> {
        const NAME: &str = "tiddly-browser";
        let vbox = window.default_vbox().map_err(text)?;
        let children = vbox.children();
        let known = children
            .iter()
            .filter_map(|child| child.downcast_ref::<gtk::Overlay>())
            .flat_map(|overlay| overlay.children())
            .filter_map(|child| child.downcast::<gtk::Fixed>().ok())
            .find(|fixed| fixed.widget_name() == NAME);
        if let Some(fixed) = known {
            return Ok(fixed);
        }
        let app = children
            .iter()
            .find(|child| child.is::<webkit2gtk::WebView>())
            .ok_or("The window has no page")?;
        let focused = app.has_focus();
        let (overlay, fixed) = (gtk::Overlay::new(), gtk::Fixed::new());
        fixed.set_widget_name(NAME);
        vbox.remove(app);
        overlay.add(app);
        overlay.add_overlay(&fixed);
        // Clicks beside the views belong to the app.
        overlay.set_overlay_pass_through(&fixed, true);
        vbox.pack_start(&overlay, true, true, 0);
        overlay.show_all();
        if focused {
            app.grab_focus();
        }
        Ok(fixed)
    }

    pub fn build(window: &WebviewWindow, builder: WebViewBuilder<'_>) -> AppResult<WebView> {
        builder.build_gtk(&layer(window)?).map_err(text)
    }

    /// Asks GTK for the place. wry's `set_bounds` lasts only until the next layout.
    pub fn place(view: &WebView, bounds: Bounds) {
        let webview = view.webview();
        if let Some(layer) = webview.parent().and_downcast::<gtk::Fixed>() {
            layer.move_(&webview, bounds.x.round() as i32, bounds.y.round() as i32);
        }
        webview.set_size_request(bounds.width.round() as i32, bounds.height.round() as i32);
    }
}

#[cfg(target_os = "ios")]
mod ios {
    use objc2_core_foundation::{CGPoint, CGRect, CGSize};
    use wry::{WebView, WebViewExtIOS};

    use super::Bounds;

    /// wry places child views on desktop only.
    pub fn place(view: &WebView, bounds: Bounds) {
        view.webview().setFrame(CGRect {
            origin: CGPoint::new(bounds.x, bounds.y),
            size: CGSize::new(bounds.width, bounds.height),
        });
    }
}
