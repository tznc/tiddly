//! Windows that show one note of the wiki that is open in the window that asked.

use tauri::{
    command, plugin::TauriPlugin, AppHandle, Manager, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, Wry,
};

use crate::{
    app_core::{AppResult, PlatformMode},
    AppHost,
};

/// Tells the wiki, before it loads, that notes can open in their own window.
pub fn init() -> TauriPlugin<Wry> {
    tauri::plugin::Builder::new("note-windows")
        .js_init_script("window.__TIDDLY_NOTE_WINDOWS__ = true;")
        .build()
}

/// The page reads this on each load, so a reload shows the same note.
fn note_script(title: &str) -> AppResult<String> {
    let title = serde_json::to_string(title).map_err(|error| error.to_string())?;
    Ok(format!("window.__TIDDLY_NOTE__ = {title};"))
}

/// Async, because building a window in a sync command deadlocks on Windows.
#[command]
pub async fn open_note_window(
    title: String,
    window: WebviewWindow,
    app: AppHandle,
    host: State<'_, AppHost>,
) -> AppResult<()> {
    let script = note_script(&title)?;
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|error| error.to_string())?
        .as_nanos();
    let label = format!("note{nanos}");
    {
        let mut core = host.core.lock().map_err(|error| error.to_string())?;
        let wiki_id = core.wiki_id_for_invocation(window.label())?;
        core.open_wiki_by_id_and_platform_for_window(&wiki_id, PlatformMode::Desktop, &label)?;
    }
    let built = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("index.html".into()))
        .title(&title)
        .inner_size(760.0, 720.0)
        .initialization_script(script)
        .build();
    if let Err(error) = built {
        if let Ok(mut core) = app.state::<AppHost>().core.lock() {
            core.detach_window_binding(&label);
        }
        return Err(error.to_string());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::note_script;

    #[test]
    fn a_title_cannot_end_the_string_that_holds_it() {
        assert_eq!(
            note_script("a\"; alert(1); \"\n\\").unwrap(),
            r#"window.__TIDDLY_NOTE__ = "a\"; alert(1); \"\n\\";"#
        );
    }
}
