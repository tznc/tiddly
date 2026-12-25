//! The view on Android: `BrowserPlugin.kt`. wry cannot put a second webview in the activity there.

use serde_json::json;
use tauri::{
    ipc::{Channel, InvokeResponseBody},
    plugin::{Builder, PluginHandle},
    Manager, WebviewWindow, Wry,
};

use super::{send, Act};
use crate::app_core::AppResult;

struct View(PluginHandle<Wry>);

pub fn init(builder: Builder<Wry>) -> Builder<Wry> {
    builder.setup(|app, api| {
        app.manage(View(
            api.register_android_plugin("com.tiddly.app", "BrowserPlugin")?,
        ));
        Ok(())
    })
}

pub async fn run(window: WebviewWindow, act: Act) -> AppResult<String> {
    let mut payload = json!(act);
    if matches!(act, Act::Open { .. }) {
        let (app, label) = (window.app_handle().clone(), window.label().to_string());
        payload["events"] = json!(Channel::<serde_json::Value>::new(move |body| {
            if let InvokeResponseBody::Json(event) = body {
                if let Ok(event) = serde_json::from_str(&event) {
                    send(&app, &label, event);
                }
            }
            Ok(())
        }));
    }
    let view = window.state::<View>().0.clone();
    let answer: serde_json::Value = view
        .run_mobile_plugin_async("act", payload)
        .await
        .map_err(|error| error.to_string())?;
    Ok(answer["png"].as_str().unwrap_or_default().to_string())
}
