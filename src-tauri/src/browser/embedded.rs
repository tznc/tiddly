//! The view on desktop and iOS: a wry webview beside the app's own. All but `run` works on the main
//! thread, where the views have to stay.

use std::{cell::RefCell, collections::HashMap};

use base64::Engine;
use tauri::{
    async_runtime::channel, plugin::Builder, AppHandle, Manager, RunEvent, WebviewWindow,
    WindowEvent,
};
use wry::{
    dpi::{LogicalPosition, LogicalSize},
    NewWindowResponse, PageLoadEvent, Rect, WebContext, WebView, WebViewBuilder,
};

use super::{is_web_url, may_navigate, send, Act, Bounds, Event, Go};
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

pub fn init(builder: Builder<tauri::Wry>) -> Builder<tauri::Wry> {
    builder.on_event(|_, event| {
        if let RunEvent::WindowEvent {
            label,
            event: WindowEvent::Destroyed,
            ..
        } = event
        {
            close(label);
        }
    })
}

/// Does `act` on the main thread and waits for its answer.
pub async fn run(window: WebviewWindow, act: Act) -> AppResult<String> {
    let (sender, mut receiver) = channel(1);
    let app = window.app_handle().clone();
    app.run_on_main_thread(move || {
        let label = window.label();
        let done = match act {
            Act::Snapshot => {
                return snapshot(label, move |png| {
                    let encode =
                        |png| base64::engine::general_purpose::STANDARD.encode::<Vec<u8>>(png);
                    let _ = sender.try_send(png.map(encode));
                });
            }
            Act::Open {
                url,
                bounds,
                script,
            } => open(&window, &url, bounds, script),
            Act::Place { bounds } => place(label, bounds),
            Act::Go { to } => go(label, to),
            Act::Run { script } => evaluate(label, &script),
            Act::Close => {
                close(label);
                Ok(())
            }
        };
        let _ = sender.try_send(done.map(|()| String::new()));
    })
    .map_err(text)?;
    // Without an answer the sender is gone.
    receiver
        .recv()
        .await
        .unwrap_or_else(|| Err("The page did not answer".into()))
}

fn open(window: &WebviewWindow, url: &str, bounds: Bounds, script: String) -> AppResult<()> {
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
    let (page_app, page_label) = (window.app_handle().clone(), window.label().to_string());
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
            .with_ipc_handler(move |request| {
                let url = request.uri().to_string();
                let text = request.into_body();
                send(&page_app, &page_label, Event::Message { url, text });
            });
        #[cfg(target_os = "linux")]
        return linux::build(window, builder);
        #[cfg(not(target_os = "linux"))]
        {
            let view = builder.build_as_child(window).map_err(text)?;
            #[cfg(target_vendor = "apple")]
            apple::refuse_capture(&view)?;
            Ok(view)
        }
    })
}

fn place(label: &str, bounds: Option<Bounds>) -> AppResult<()> {
    with_view(label, |view| {
        #[cfg(target_os = "linux")]
        linux::place(view, bounds);
        #[cfg(not(target_os = "linux"))]
        if let Some(bounds) = bounds {
            #[cfg(target_os = "ios")]
            ios::place(view, bounds);
            #[cfg(not(target_os = "ios"))]
            view.set_bounds(rect(bounds))?;
        }
        #[cfg(not(target_os = "linux"))]
        view.set_visible(bounds.is_some())?;
        Ok(())
    })
}

fn go(label: &str, to: Go) -> AppResult<()> {
    match to {
        Go::Back => evaluate(label, "history.back()"),
        Go::Forward => evaluate(label, "history.forward()"),
        Go::Reload => with_view(label, WebView::reload),
    }
}

fn evaluate(label: &str, script: &str) -> AppResult<()> {
    with_view(label, |view| view.evaluate_script(script))
}

/// Takes a picture of what the view shows, and hands `done` a PNG.
fn snapshot(label: &str, done: impl FnOnce(AppResult<Vec<u8>>) + Send + 'static) {
    VIEWS.with_borrow(|views| match views.get(label) {
        #[cfg(target_os = "linux")]
        Some(view) => linux::snapshot(view, done),
        #[cfg(target_vendor = "apple")]
        Some(view) => apple::snapshot(view, done),
        #[cfg(target_os = "windows")]
        Some(view) => windows_view::snapshot(view, done),
        None => done(Err("No page is open".into())),
    });
}

fn close(label: &str) {
    // Dropped after the borrow ends: closing a view can call back into this module.
    let view = VIEWS.with_borrow_mut(|views| views.remove(label));
    drop(view);
}

#[cfg(target_os = "linux")]
mod linux {
    use std::{
        cell::{Cell, RefCell},
        collections::HashMap,
    };

    use gtk::prelude::*;
    use tauri::WebviewWindow;
    use wry::{WebView, WebViewBuilder, WebViewBuilderExtUnix, WebViewExtUnix};

    use super::{text, Bounds};
    use crate::app_core::AppResult;

    thread_local! {
        /// Where each holder goes, counted from the corner of the app's page.
        static PLACES: RefCell<HashMap<gtk::Layout, gtk::Rectangle>> = RefCell::default();
    }

    /// Holds a view over the app's page. The page has to stay the child of the window's own box:
    /// Tauri aborts on a click in it anywhere else. A box does not stack its children, so the
    /// holder asks it for no room and then takes its place itself.
    fn holder(window: &WebviewWindow) -> AppResult<gtk::Layout> {
        let vbox = window.default_vbox().map_err(text)?;
        let app = vbox
            .children()
            .into_iter()
            .find(|child| child.is::<webkit2gtk::WebView>())
            .ok_or("The window has no page")?;
        let holder = gtk::Layout::new(gtk::Adjustment::NONE, gtk::Adjustment::NONE);
        vbox.pack_start(&holder, false, false, 0);
        let on_box = vbox.connect_size_allocate({
            let holder = holder.clone();
            move |_, _| cover(&holder, &app)
        });
        let on_box = Cell::new(Some(on_box));
        // The view goes when the pane closes.
        holder.connect_remove(move |holder, _| {
            if let Some(on_box) = on_box.take() {
                vbox.disconnect(on_box);
            }
            vbox.remove(holder);
            PLACES.with_borrow_mut(|places| places.remove(holder));
        });
        Ok(holder)
    }

    fn cover(holder: &gtk::Layout, app: &gtk::Widget) {
        let Some(place) = PLACES.with_borrow(|places| places.get(holder).copied()) else {
            return;
        };
        let corner = app.allocation();
        holder.size_allocate(&gtk::Allocation::new(
            corner.x() + place.x(),
            corner.y() + place.y(),
            place.width(),
            place.height(),
        ));
    }

    pub fn build(window: &WebviewWindow, builder: WebViewBuilder<'_>) -> AppResult<WebView> {
        builder.build_gtk(&holder(window)?).map_err(text)
    }

    pub fn snapshot(view: &WebView, done: impl FnOnce(AppResult<Vec<u8>>) + 'static) {
        use webkit2gtk::{gio::Cancellable, SnapshotOptions, SnapshotRegion, WebViewExt};

        view.webview().snapshot(
            SnapshotRegion::Visible,
            SnapshotOptions::NONE,
            None::<&Cancellable>,
            |picture| {
                let mut png = Vec::new();
                done(
                    picture
                        .map_err(text)
                        .and_then(|picture| picture.write_to_png(&mut png).map_err(text))
                        .map(|()| png),
                );
            },
        );
    }

    pub fn place(view: &WebView, bounds: Option<Bounds>) {
        let webview = view.webview();
        let Some(holder) = webview.parent().and_downcast::<gtk::Layout>() else {
            return;
        };
        let Some(bounds) = bounds else {
            return holder.hide();
        };
        let [x, y, width, height] =
            [bounds.x, bounds.y, bounds.width, bounds.height].map(|side| side.round() as i32);
        let place = gtk::Rectangle::new(x, y, width.max(1), height.max(1));
        PLACES.with_borrow_mut(|places| places.insert(holder.clone(), place));
        webview.set_size_request(place.width(), place.height());
        holder.show_all();
        holder.queue_resize();
        if let Some(window) = holder.window() {
            window.raise();
        }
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

#[cfg(target_vendor = "apple")]
mod apple {
    use std::cell::Cell;

    use block2::{Block, RcBlock};
    use objc2::{
        msg_send,
        rc::Retained,
        runtime::{AnyClass, AnyObject, ClassBuilder, Sel},
        sel,
    };
    use objc2_foundation::NSError;
    use wry::WebView;
    #[cfg(target_os = "macos")]
    use {objc2_app_kit::NSImage as Image, wry::WebViewExtMacOS};
    #[cfg(target_os = "ios")]
    use {objc2_ui_kit::UIImage as Image, wry::WebViewExtIOS};

    use crate::app_core::AppResult;

    /// WKPermissionDecisionDeny
    const DENY: isize = 2;

    extern "C-unwind" fn deny(
        _this: &AnyObject,
        _cmd: Sel,
        _view: *mut AnyObject,
        _origin: *mut AnyObject,
        _frame: *mut AnyObject,
        _kind: isize,
        decide: &Block<dyn Fn(isize)>,
    ) {
        decide.call((DENY,));
    }

    /// wry grants each page the camera and the microphone without asking, and has no setting for it.
    pub fn refuse_capture(view: &WebView) -> AppResult<()> {
        let webview = view.webview();
        // SAFETY: WKWebView's own getter, on the main thread as all of this module.
        let delegate: Option<Retained<AnyObject>> = unsafe { msg_send![&*webview, UIDelegate] };
        make_deny(&*delegate.ok_or("The page has no delegate")?)
    }

    /// Gives this one delegate a class that differs in this answer, so the app's own view keeps its own.
    fn make_deny(delegate: &AnyObject) -> AppResult<()> {
        const NAME: &std::ffi::CStr = c"TiddlyBrowserUIDelegate";
        let class = match AnyClass::get(NAME) {
            Some(class) => class,
            None => {
                let mut class = ClassBuilder::new(NAME, delegate.class())
                    .ok_or("The page's delegate has no class")?;
                // SAFETY: the signature is the one WKUIDelegate declares for this method.
                unsafe {
                    class.add_method(
                        sel!(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:),
                        deny as extern "C-unwind" fn(_, _, _, _, _, _, _),
                    );
                }
                class.register()
            }
        };
        // SAFETY: the new class is the old one with one method replaced and no data of its own.
        unsafe { AnyObject::set_class(delegate, class) };
        Ok(())
    }

    #[cfg(target_os = "ios")]
    fn png(image: &Image) -> Option<Vec<u8>> {
        image.png_representation().map(|data| data.to_vec())
    }

    #[cfg(target_os = "macos")]
    fn png(image: &Image) -> Option<Vec<u8>> {
        use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep};
        use objc2_foundation::NSDictionary;

        let bitmap = NSBitmapImageRep::imageRepWithData(&*image.TIFFRepresentation()?)?;
        // SAFETY: an empty dictionary holds no value of a wrong type.
        let data = unsafe {
            bitmap.representationUsingType_properties(
                NSBitmapImageFileType::PNG,
                &NSDictionary::new(),
            )
        };
        data.map(|data| data.to_vec())
    }

    pub fn snapshot(view: &WebView, done: impl FnOnce(AppResult<Vec<u8>>) + 'static) {
        let done = Cell::new(Some(done));
        let finished = RcBlock::new(move |image: *mut Image, error: *mut NSError| {
            // SAFETY: WebKit passes a valid object or null, for the length of this call.
            let (image, error) = unsafe { (image.as_ref(), error.as_ref()) };
            let picture = image.and_then(png).ok_or_else(|| {
                error.map_or("The page gave no picture".into(), |error| {
                    error.localizedDescription().to_string()
                })
            });
            if let Some(done) = done.take() {
                done(picture);
            }
        });
        let webview = view.webview();
        let config = std::ptr::null::<AnyObject>();
        // SAFETY: WKWebView's own signature, on the main thread as all of this module.
        unsafe {
            let _: () = msg_send![
                &*webview,
                takeSnapshotWithConfiguration: config,
                completionHandler: &*finished,
            ];
        }
    }
    #[cfg(test)]
    mod tests {
        use objc2::{rc::Retained, runtime::NSObject, ClassType};

        use super::*;

        const GRANT: isize = 1;

        extern "C-unwind" fn grant(
            _this: &AnyObject,
            _cmd: Sel,
            _view: *mut AnyObject,
            _origin: *mut AnyObject,
            _frame: *mut AnyObject,
            _kind: isize,
            decide: &Block<dyn Fn(isize)>,
        ) {
            decide.call((GRANT,));
        }

        fn answer(delegate: &AnyObject) -> isize {
            let decision = std::rc::Rc::new(Cell::new(-1));
            let told = decision.clone();
            let decide = RcBlock::new(move |answer: isize| told.set(answer));
            let none = std::ptr::null_mut::<AnyObject>();
            // SAFETY: the signature of `grant` and `deny`, which read no object.
            unsafe {
                let _: () = msg_send![
                    delegate,
                    webView: none,
                    requestMediaCapturePermissionForOrigin: none,
                    initiatedByFrame: none,
                    type: 0isize,
                    decisionHandler: &*decide,
                ];
            }
            decision.get()
        }

        #[test]
        fn refuses_the_camera_for_one_delegate_only() {
            let mut granting =
                ClassBuilder::new(c"TestGrantingDelegate", NSObject::class()).unwrap();
            unsafe {
                granting.add_method(
                    sel!(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:),
                    grant as extern "C-unwind" fn(_, _, _, _, _, _, _),
                );
            }
            let granting = granting.register();
            let make = || -> Retained<AnyObject> { unsafe { msg_send![granting, new] } };
            let (page, next_page, app) = (make(), make(), make());
            assert_eq!(answer(&page), GRANT);

            make_deny(&page).unwrap();
            make_deny(&next_page).unwrap();

            assert_eq!([answer(&page), answer(&next_page)], [DENY, DENY]);
            assert_eq!(answer(&app), GRANT);
        }
    }
}

#[cfg(target_os = "windows")]
mod windows_view {
    use webview2_com::{
        CapturePreviewCompletedHandler,
        Microsoft::Web::WebView2::Win32::COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
    };
    use windows::Win32::{
        System::Com::{IStream, STREAM_SEEK_SET},
        UI::Shell::SHCreateMemStream,
    };
    use wry::{WebView, WebViewExtWindows};

    use super::text;
    use crate::app_core::AppResult;

    fn read(stream: &IStream) -> windows::core::Result<Vec<u8>> {
        let mut png = Vec::new();
        let mut part = vec![0u8; 64 * 1024];
        // SAFETY: `part` outlives each call, which writes no more than its length.
        unsafe {
            stream.Seek(0, STREAM_SEEK_SET, None)?;
            loop {
                let mut count = 0;
                stream
                    .Read(
                        part.as_mut_ptr().cast(),
                        part.len() as u32,
                        Some(&mut count),
                    )
                    .ok()?;
                if count == 0 {
                    return Ok(png);
                }
                png.extend_from_slice(&part[..count as usize]);
            }
        }
    }

    pub fn snapshot(view: &WebView, done: impl FnOnce(AppResult<Vec<u8>>) + 'static) {
        // SAFETY: plain COM calls on the main thread, where the view was made.
        let Some(stream) = (unsafe { SHCreateMemStream(None) }) else {
            return done(Err("No memory for the picture".into()));
        };
        let picture = stream.clone();
        let handler = CapturePreviewCompletedHandler::create(Box::new(move |result| {
            done(result.and_then(|()| read(&picture)).map_err(text));
            Ok(())
        }));
        // A failed start drops the handler and with it `done`, which the caller hears as an error.
        let _ = unsafe {
            view.webview().CapturePreview(
                COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
                &stream,
                &handler,
            )
        };
    }
}
