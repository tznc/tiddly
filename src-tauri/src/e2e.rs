//! The control channel the e2e suite (`e2e/`) drives the app through:
//! tauri-plugin-playwright, built only with `--features e2e`. It listens
//! only when `TIDDLY_E2E_SOCKET` names a Unix socket path.

// The plugin runs any script it receives in the webview. Keep it out of
// release builds.
#[cfg(not(debug_assertions))]
compile_error!("the `e2e` feature is for debug builds only");

const SOCKET_ENV: &str = "TIDDLY_E2E_SOCKET";

/// Lets every window send script results back to the plugin.
const CAPABILITY: &str = r#"{ "identifier": "e2e-playwright", "windows": ["*"], "permissions": ["playwright:default"] }"#;

/// The suite cannot click a native dialog, so the app it drives agrees to each one.
pub fn confirmer(app: &tauri::AppHandle) -> crate::confirm::Confirmer {
    match std::env::var_os(SOCKET_ENV) {
        Some(_) => crate::confirm::Confirmer::new(|_, _| true),
        None => crate::confirm::Confirmer::native(app.clone()),
    }
}

pub fn register<R: tauri::Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    let Some(socket) = std::env::var_os(SOCKET_ENV) else {
        return builder;
    };
    let config = tauri_plugin_playwright::PluginConfig::new().socket_path(socket.to_string_lossy());
    builder
        .plugin(tauri_plugin_playwright::init_with_config(config))
        .plugin(
            tauri::plugin::Builder::<R>::new("tiddly-e2e")
                .setup(|app, _| {
                    use tauri::Manager;
                    app.add_capability(CAPABILITY)?;
                    Ok(())
                })
                .build(),
        )
}
