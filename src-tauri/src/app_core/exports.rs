//! Standalone HTML / static-site export built from wiki roots.

use std::{
    collections::{BTreeMap, HashMap},
    fmt::Write as _,
    fs,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};

use crate::TwFields;

use super::{excalidraw, AppResult, WikiStore};

/// Marks a drawing whose `text` was replaced by its rendered SVG for export.
const EXPORT_SVG_FIELD: &str = "export-svg";

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExportWikiSpec {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) path: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExportSubwikiResponse {
    pub(crate) exported: Vec<ExportWikiSpec>,
    pub(crate) output_dir: String,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum ExportMode {
    Static,
    SingleHtml,
}

#[derive(Clone, Copy, Debug, Deserialize)]
pub(crate) enum ExportTheme {
    #[serde(rename = "tiddly-theme")]
    TiddlyTheme,
    #[serde(rename = "vanilla")]
    Vanilla,
}

pub(super) fn export_wiki_root(
    root: &Path,
    output_base_dir: &Path,
    wiki_slug: &str,
    mode: ExportMode,
    theme: ExportTheme,
    drawing_svgs: &HashMap<String, String>,
) -> AppResult<PathBuf> {
    let rendered: Vec<(String, TwFields)> = user_notes(root)?
        .into_iter()
        .map(|(title, fields)| (title, with_rendered_drawing(fields, drawing_svgs)))
        .collect();
    let svgs_by_title: HashMap<String, String> = rendered
        .iter()
        .filter(|(_, fields)| fields.contains_key(EXPORT_SVG_FIELD))
        .filter_map(|(title, fields)| Some((title.clone(), fields.get("text")?.clone())))
        .collect();
    let user_notes: Vec<(String, TwFields)> = rendered
        .into_iter()
        .map(|(title, fields)| (title, with_embedded_drawings(fields, &svgs_by_title, mode)))
        .collect();
    match mode {
        ExportMode::SingleHtml => {
            let output_file = output_base_dir.join(format!("{wiki_slug}.html"));
            export_single_html_file(&output_file, &user_notes, theme)?;
            Ok(output_file)
        }
        ExportMode::Static => {
            let output_dir = output_base_dir.join(wiki_slug);
            fs::create_dir_all(&output_dir).map_err(|error| error.to_string())?;
            export_static_site_dir(&output_dir, &user_notes, theme)?;
            Ok(output_dir)
        }
    }
}

fn user_notes(root: &Path) -> AppResult<Vec<(String, TwFields)>> {
    let mut store = WikiStore::new(root.to_path_buf())?;
    store.reload_from_disk()?;
    let mut notes = store.note_snapshot();
    notes.sort_by(|(a, _), (b, _)| a.to_lowercase().cmp(&b.to_lowercase()));
    Ok(notes
        .into_iter()
        .filter(|(title, _)| !title.starts_with("$:/"))
        .collect())
}

/// Scene texts of the drawings in a wiki root, which the webview renders to SVG for export.
pub(super) fn drawing_scenes(root: &Path) -> AppResult<Vec<String>> {
    Ok(user_notes(root)?
        .into_iter()
        .filter(|(_, fields)| excalidraw::is_excalidraw_type(fields))
        .filter_map(|(_, fields)| fields.get("text").cloned())
        .collect())
}

/// A drawing exports as its rendered SVG, looked up by scene text; without one it keeps its JSON.
fn with_rendered_drawing(mut fields: TwFields, drawing_svgs: &HashMap<String, String>) -> TwFields {
    if !excalidraw::is_excalidraw_type(&fields) {
        return fields;
    }
    let svg = fields
        .get("text")
        .and_then(|scene| drawing_svgs.get(scene))
        .cloned();
    if let Some(svg) = svg {
        fields.insert("text".into(), svg);
        fields.insert(EXPORT_SVG_FIELD.into(), "yes".into());
    }
    fields
}

/// `{{Drawing}}`, `![[Drawing]]` and `![[Drawing.excalidraw]]` in another tiddler become the
/// drawing's SVG. Single-HTML export shows text with `textContent`, so there the rest of the
/// text is escaped and the tiddler is marked as markup.
fn with_embedded_drawings(
    mut fields: TwFields,
    svgs_by_title: &HashMap<String, String>,
    mode: ExportMode,
) -> TwFields {
    if fields.contains_key(EXPORT_SVG_FIELD) || svgs_by_title.is_empty() {
        return fields;
    }
    let Some(text) = fields.get("text") else {
        return fields;
    };
    let escape = matches!(mode, ExportMode::SingleHtml);
    let mut output = if escape {
        escape_html(text)
    } else {
        text.clone()
    };
    let mut embedded = false;
    for (title, svg) in svgs_by_title {
        let title = if escape {
            escape_html(title)
        } else {
            title.clone()
        };
        for pattern in [
            format!("{{{{{title}}}}}"),
            format!("![[{title}]]"),
            format!("![[{title}.excalidraw]]"),
        ] {
            if output.contains(&pattern) {
                output = output.replace(&pattern, svg);
                embedded = true;
            }
        }
    }
    if embedded {
        fields.insert("text".into(), output);
        if escape {
            fields.insert(EXPORT_SVG_FIELD.into(), "yes".into());
        }
    }
    fields
}

fn export_single_html_file(
    output_file: &Path,
    notes: &[(String, TwFields)],
    theme: ExportTheme,
) -> AppResult<()> {
    let title = "wiki";
    let theme_css = match theme {
        ExportTheme::TiddlyTheme => "body{font-family:ui-sans-serif,system-ui,-apple-system,sans-serif;background:#f6f7f8;color:#101216;}a{color:#1e66f5;}#app{display:grid;grid-template-columns:280px 1fr;min-height:100vh;}aside{padding:16px;border-right:1px solid #d9dde3;background:#fff;}main{padding:20px;}li{margin:6px 0;}article{background:#fff;border:1px solid #d9dde3;border-radius:10px;padding:16px;white-space:pre-wrap;}",
        ExportTheme::Vanilla => "body{font-family:Georgia,serif;background:#fff;color:#111;}a{color:#06c;}#app{display:grid;grid-template-columns:280px 1fr;min-height:100vh;}aside{padding:16px;border-right:1px solid #ddd;}main{padding:20px;}li{margin:6px 0;}article{white-space:pre-wrap;}",
    };
    let mut payload = String::new();
    payload.push('[');
    for (index, (name, fields)) in notes.iter().enumerate() {
        if index > 0 {
            payload.push(',');
        }
        let text = fields.get("text").cloned().unwrap_or_default();
        write!(
            &mut payload,
            "{{\"title\":{},\"text\":{}{}}}",
            serde_json::to_string(name).map_err(|error| error.to_string())?,
            serde_json::to_string(&text).map_err(|error| error.to_string())?,
            if fields.contains_key(EXPORT_SVG_FIELD) {
                ",\"svg\":true"
            } else {
                ""
            }
        )
        .map_err(|error| error.to_string())?;
    }
    payload.push(']');
    let html = format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"/><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"/><title>{}</title><style>{}</style></head><body><div id=\"app\"><aside><h2>Tiddlers</h2><ul id=\"toc\"></ul></aside><main><h1 id=\"title\"></h1><article id=\"text\"></article></main></div><script>const data={};const toc=document.getElementById('toc');const title=document.getElementById('title');const text=document.getElementById('text');const byTitle=new Map(data.map(t=>[t.title,t]));function show(name){{const t=byTitle.get(name);if(!t)return;title.textContent=t.title;if(t.svg)text.innerHTML=t.text;else text.textContent=t.text;history.replaceState(null,'','#'+encodeURIComponent(name));}}data.forEach(t=>{{const li=document.createElement('li');const a=document.createElement('a');a.href='#'+encodeURIComponent(t.title);a.textContent=t.title;a.onclick=(e)=>{{e.preventDefault();show(t.title);}};li.appendChild(a);toc.appendChild(li);}});const initial=decodeURIComponent((location.hash||'').replace(/^#/,'')||'');show(initial&&byTitle.has(initial)?initial:(data[0]?.title||''));</script></body></html>",
        title, theme_css, payload
    );
    fs::write(output_file, html).map_err(|error| error.to_string())
}

pub(crate) fn export_static_site_dir(
    output_dir: &Path,
    notes: &[(String, TwFields)],
    theme: ExportTheme,
) -> AppResult<()> {
    let static_dir = output_dir.join("static");
    fs::create_dir_all(&static_dir).map_err(|error| error.to_string())?;
    let file_map = build_static_filename_map(notes);
    let mut items = String::new();
    for (title, fields) in notes {
        let Some(filename) = file_map.get(title) else {
            return Err(format!("Missing static filename for tiddler '{title}'"));
        };
        let text = fields.get("text").map(String::as_str).unwrap_or_default();
        let page = format!(
            "<!doctype html><html><head><meta charset=\"utf-8\"/><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"/><title>{}</title><link rel=\"stylesheet\" href=\"./static.css\"/></head><body><main><h1>{}</h1><article class=\"tiddler-content\" data-static-content>{}</article></main><script src=\"./runtime.js\"></script><script>window.__TIDDLY_STATIC_RUNTIME__&&window.__TIDDLY_STATIC_RUNTIME__.boot();</script></body></html>",
            escape_html(title),
            escape_html(title),
            text
        );
        fs::write(static_dir.join(format!("{filename}.html")), page)
            .map_err(|error| error.to_string())?;
        let _ = writeln!(
            items,
            "<li><a href=\"static/{}.html\">{}</a></li>",
            filename,
            escape_html(title)
        );
    }
    let css = match theme {
        ExportTheme::TiddlyTheme => "body{font-family:ui-sans-serif,system-ui,sans-serif;background:#f6f7f8;color:#111;margin:0;}main{max-width:860px;margin:28px auto;padding:0 16px;}.tiddler-content{white-space:normal;background:#fff;border:1px solid #d9dde3;border-radius:10px;padding:14px;}",
        ExportTheme::Vanilla => "body{font-family:Georgia,serif;color:#111;}main{max-width:860px;margin:28px auto;padding:0 16px;}.tiddler-content{white-space:normal;}",
    };
    fs::write(static_dir.join("static.css"), css).map_err(|error| error.to_string())?;
    let runtime = "window.__TIDDLY_STATIC_RUNTIME__={boot(){document.querySelectorAll('article[data-static-content] script').forEach((s)=>{if(s.dataset.staticExecuted==='1')return;const n=document.createElement('script');for(const a of s.attributes){if(a.name!=='data-static-executed')n.setAttribute(a.name,a.value);}n.textContent=s.textContent||'';n.dataset.staticExecuted='1';s.replaceWith(n);});}};";
    fs::write(static_dir.join("runtime.js"), runtime).map_err(|error| error.to_string())?;
    let index = format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"/><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"/><title>Static Wiki</title><link rel=\"stylesheet\" href=\"static/static.css\"/></head><body><main><h1>Static Wiki Export</h1><ul>{}</ul></main></body></html>",
        items
    );
    fs::write(output_dir.join("static.html"), index).map_err(|error| error.to_string())
}

fn escape_html(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('\"', "&quot;")
}

fn build_static_filename_map(notes: &[(String, TwFields)]) -> BTreeMap<String, String> {
    let mut slug_counts: BTreeMap<String, usize> = BTreeMap::new();
    let mut map = BTreeMap::new();
    for (title, _) in notes {
        let base = static_title_to_basename(title);
        let count = slug_counts.entry(base.clone()).or_insert(0);
        *count += 1;
        let filename = if *count == 1 {
            base
        } else {
            format!("{base}-{}", *count)
        };
        map.insert(title.clone(), filename);
    }
    map
}

fn static_title_to_basename(title: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in title.chars().flat_map(|c| c.to_lowercase()) {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            prev_dash = false;
        } else if !prev_dash {
            out.push('-');
            prev_dash = true;
        }
    }
    let trimmed = out.trim_matches('-');
    if trimmed.is_empty() {
        "tiddler".to_string()
    } else {
        trimmed.to_string()
    }
}

#[cfg(test)]
mod drawing_export_tests {
    use std::collections::HashMap;

    use tempfile::tempdir;

    use super::super::excalidraw::EXCALIDRAW_TYPE;
    use super::super::{AppCore, PlatformMode, DEFAULT_DESKTOP_WINDOW_LABEL as LABEL};
    use super::*;

    const SCENE: &str = r#"{"type":"excalidraw","elements":[{"id":"a"}]}"#;
    const SVG: &str = r#"<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>"#;

    fn core_with_drawing() -> (tempfile::TempDir, AppCore) {
        let temp = tempdir().unwrap();
        let mut core = AppCore::new(temp.path().join("data"), PlatformMode::Desktop).unwrap();
        core.open_desktop_path(temp.path().join("wiki")).unwrap();
        let store = core.wiki_store_for_invocation_mut(LABEL).unwrap();
        let mut fields = TwFields::new();
        fields.insert("type".into(), EXCALIDRAW_TYPE.into());
        fields.insert("text".into(), SCENE.into());
        store.save_tiddler("Architecture", fields).unwrap();
        (temp, core)
    }

    fn export(
        core: &mut AppCore,
        out: &Path,
        mode: ExportMode,
        svgs: HashMap<String, String>,
    ) -> PathBuf {
        let response = core
            .subwiki_export_for_window(
                LABEL,
                out.to_path_buf(),
                vec![],
                mode,
                ExportTheme::Vanilla,
                &svgs,
            )
            .unwrap();
        PathBuf::from(&response.exported[0].path)
    }

    #[test]
    fn lists_the_scenes_of_drawings_in_the_exported_wikis() {
        let (_temp, core) = core_with_drawing();
        assert_eq!(
            core.export_drawing_scenes_for_window(LABEL, vec![])
                .unwrap(),
            vec![SCENE.to_string()]
        );
    }

    #[test]
    fn static_export_writes_the_rendered_svg_for_a_drawing() {
        let (temp, mut core) = core_with_drawing();
        let svgs = HashMap::from([(SCENE.to_string(), SVG.to_string())]);
        let dir = export(
            &mut core,
            &temp.path().join("out"),
            ExportMode::Static,
            svgs,
        );
        let page = fs::read_to_string(dir.join("static/architecture.html")).unwrap();
        assert!(page.contains(SVG));
        assert!(!page.contains("\"elements\""));
    }

    #[test]
    fn single_html_export_marks_drawings_as_svg_markup() {
        let (temp, mut core) = core_with_drawing();
        let svgs = HashMap::from([(SCENE.to_string(), SVG.to_string())]);
        let file = export(
            &mut core,
            &temp.path().join("out"),
            ExportMode::SingleHtml,
            svgs,
        );
        let html = fs::read_to_string(file).unwrap();
        assert!(html.contains(r#""svg":true"#));
        assert!(html.contains("innerHTML"));
        assert!(!html.contains(r#"\"elements\""#));
    }

    fn add_note(core: &mut AppCore, title: &str, text: &str) {
        let mut fields = TwFields::new();
        fields.insert("text".into(), text.into());
        core.wiki_store_for_invocation_mut(LABEL)
            .unwrap()
            .save_tiddler(title, fields)
            .unwrap();
    }

    #[test]
    fn static_export_shows_embedded_drawings_in_other_tiddlers() {
        let (temp, mut core) = core_with_drawing();
        add_note(
            &mut core,
            "Notes",
            "Before {{Architecture}} and ![[Architecture.excalidraw]] and ![[Architecture]]",
        );
        let svgs = HashMap::from([(SCENE.to_string(), SVG.to_string())]);
        let dir = export(
            &mut core,
            &temp.path().join("out"),
            ExportMode::Static,
            svgs,
        );
        let page = fs::read_to_string(dir.join("static/notes.html")).unwrap();
        assert_eq!(page.matches(SVG).count(), 3);
        assert!(!page.contains("{{Architecture}}"));
    }

    #[test]
    fn single_html_export_shows_embedded_drawings_and_keeps_the_rest_as_text() {
        let (temp, mut core) = core_with_drawing();
        add_note(&mut core, "Notes", "<b>not html</b>\n{{Architecture}}");
        let svgs = HashMap::from([(SCENE.to_string(), SVG.to_string())]);
        let file = export(
            &mut core,
            &temp.path().join("out"),
            ExportMode::SingleHtml,
            svgs,
        );
        let html = fs::read_to_string(file).unwrap();
        let note = html.split(r#"{"title":"Notes""#).nth(1).unwrap();
        assert!(note.contains("&lt;b&gt;not html&lt;/b&gt;"));
        assert!(note.contains(r#"<svg xmlns"#));
        assert!(note.contains(r#""svg":true"#));
    }

    #[test]
    fn embeds_of_non_drawings_and_unrendered_drawings_are_left_alone() {
        let (temp, mut core) = core_with_drawing();
        add_note(&mut core, "Notes", "{{Other}} {{Architecture}}");
        let dir = export(
            &mut core,
            &temp.path().join("out"),
            ExportMode::Static,
            HashMap::new(),
        );
        let page = fs::read_to_string(dir.join("static/notes.html")).unwrap();
        assert!(page.contains("{{Other}} {{Architecture}}"));
    }

    #[test]
    fn a_drawing_without_a_rendered_svg_keeps_its_scene_json() {
        let (temp, mut core) = core_with_drawing();
        let dir = export(
            &mut core,
            &temp.path().join("out"),
            ExportMode::Static,
            HashMap::new(),
        );
        let page = fs::read_to_string(dir.join("static/architecture.html")).unwrap();
        assert!(page.contains("\"elements\""));
    }
}
