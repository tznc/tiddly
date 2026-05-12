//! Standalone HTML / static-site export built from wiki roots.

use std::{
    collections::BTreeMap,
    fmt::Write as _,
    fs,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};

use crate::TwFields;

use super::{AppResult, WikiStore};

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
) -> AppResult<PathBuf> {
    let mut store = WikiStore::new(root.to_path_buf())?;
    store.reload_from_disk()?;
    let mut notes = store.note_snapshot();
    notes.sort_by(|(a, _), (b, _)| a.to_lowercase().cmp(&b.to_lowercase()));
    let user_notes: Vec<(String, TwFields)> = notes
        .into_iter()
        .filter(|(title, _)| !title.starts_with("$:/"))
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

fn export_single_html_file(output_file: &Path, notes: &[(String, TwFields)], theme: ExportTheme) -> AppResult<()> {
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
            "{{\"title\":{},\"text\":{}}}",
            serde_json::to_string(name).map_err(|error| error.to_string())?,
            serde_json::to_string(&text).map_err(|error| error.to_string())?
        )
        .map_err(|error| error.to_string())?;
    }
    payload.push(']');
    let html = format!(
        "<!doctype html><html><head><meta charset=\"utf-8\"/><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"/><title>{}</title><style>{}</style></head><body><div id=\"app\"><aside><h2>Tiddlers</h2><ul id=\"toc\"></ul></aside><main><h1 id=\"title\"></h1><article id=\"text\"></article></main></div><script>const data={};const toc=document.getElementById('toc');const title=document.getElementById('title');const text=document.getElementById('text');const byTitle=new Map(data.map(t=>[t.title,t]));function show(name){{const t=byTitle.get(name);if(!t)return;title.textContent=t.title;text.textContent=t.text;history.replaceState(null,'','#'+encodeURIComponent(name));}}data.forEach(t=>{{const li=document.createElement('li');const a=document.createElement('a');a.href='#'+encodeURIComponent(t.title);a.textContent=t.title;a.onclick=(e)=>{{e.preventDefault();show(t.title);}};li.appendChild(a);toc.appendChild(li);}});const initial=decodeURIComponent((location.hash||'').replace(/^#/,'')||'');show(initial&&byTitle.has(initial)?initial:(data[0]?.title||''));</script></body></html>",
        title, theme_css, payload
    );
    fs::write(output_file, html).map_err(|error| error.to_string())
}

pub(crate) fn export_static_site_dir(output_dir: &Path, notes: &[(String, TwFields)], theme: ExportTheme) -> AppResult<()> {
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
        fs::write(static_dir.join(format!("{filename}.html")), page).map_err(|error| error.to_string())?;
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
