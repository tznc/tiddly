//! Client for Tiddly's plugin registry (supabase/migrations/*_plugin_registry.sql).
//! Signed-in users publish user plugins and install other people's. A published pack
//! moves from `$:/plugins/user/<slug>` to `$:/plugins/registry/<slug>`, so an installed
//! copy never collides with the user's own plugins. Installs land pending review.

use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::ai_hosted::HostedAuth;
use crate::ai_http::HttpCall;
use crate::TwFields;

const USER_PREFIX: &str = "$:/plugins/user/";
const REGISTRY_PREFIX: &str = "$:/plugins/registry/";

#[derive(Debug, Clone, PartialEq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryListing {
    pub slug: String,
    pub name: String,
    pub description: String,
    #[serde(alias = "latest_version")]
    pub latest_version: String,
    #[serde(alias = "has_javascript")]
    pub has_javascript: bool,
    #[serde(alias = "updated_at")]
    pub updated_at: String,
}

fn rest(auth: &HostedAuth, method: &'static str, path: &str, body: Option<Value>) -> HttpCall {
    let mut headers = vec![
        ("content-type".to_string(), "application/json".to_string()),
        ("apikey".to_string(), auth.api_key.clone()),
        (
            "authorization".to_string(),
            format!("Bearer {}", auth.access_token),
        ),
    ];
    if method == "POST" {
        headers.push(("prefer".to_string(), "return=representation".to_string()));
    }
    HttpCall {
        method,
        url: format!("{}/rest/v1/{path}", auth.project_url.trim_end_matches('/')),
        headers,
        body,
    }
}

fn encode(text: &str) -> String {
    text.bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (byte as char).to_string()
            }
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

/// Visible plugins, newest first; `query` matches name or description.
pub fn search_call(auth: &HostedAuth, query: &str) -> HttpCall {
    let mut path = "registry_plugins?select=slug,name,description,latest_version,has_javascript,updated_at&order=updated_at.desc&limit=50".to_string();
    let query: String = query
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == ' ' || *c == '-')
        .collect();
    if !query.trim().is_empty() {
        let pattern = encode(&format!("*{}*", query.trim()));
        path.push_str(&format!(
            "&or=(name.ilike.{pattern},description.ilike.{pattern})"
        ));
    }
    rest(auth, "GET", &path, None)
}

/// The newest version's pack and hash.
pub fn pack_call(auth: &HostedAuth, slug: &str) -> HttpCall {
    rest(
        auth,
        "GET",
        &format!("registry_plugin_versions?select=version,pack,sha256&slug=eq.{}&order=published_at.desc&limit=1", encode(slug)),
        None,
    )
}

pub fn publish_call(auth: &HostedAuth, slug: &str, fields: &TwFields, pack: &str) -> HttpCall {
    let field = |name: &str| fields.get(name).cloned().unwrap_or_default();
    rest(
        auth,
        "POST",
        "rpc/registry_publish",
        Some(json!({
            "p_slug": slug,
            "p_name": field("name"),
            "p_description": field("description"),
            "p_version": field("version"),
            "p_pack": pack,
        })),
    )
}

/// Renames the workshop's widget `user-<slug>`, so that a plugin from the registry and the user's
/// own plugin of the same name do not replace each other. Only tags and quoted names count.
fn rename_widget(text: &str, slug: &str) -> String {
    let widget = format!("user-{slug}");
    let mut renamed = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find(&widget) {
        let (before, after) = rest.split_at(at);
        let next = after[widget.len()..].chars().next();
        let ends = !next.is_some_and(|c| c.is_ascii_alphanumeric() || c == '-');
        let starts = ["<$", "</$", "\""]
            .iter()
            .any(|mark| before.ends_with(mark));
        renamed.push_str(before);
        renamed.push_str(if starts && ends { "registry-" } else { "user-" });
        renamed.push_str(slug);
        rest = &after[widget.len()..];
    }
    renamed + rest
}

/// The registry copy of a user plugin: titles and references move to the registry
/// namespace, and local-only fields are dropped. Returns the slug and the pack JSON.
pub fn to_registry_pack(fields: &TwFields) -> Result<(String, String), String> {
    let title = fields.get("title").cloned().unwrap_or_default();
    let slug = title
        .strip_prefix(USER_PREFIX)
        .filter(|slug| !slug.is_empty() && !slug.contains('/'))
        .ok_or("Only user plugins ($:/plugins/user/<slug>) can be published.")?
        .to_string();
    let from = format!("{USER_PREFIX}{slug}");
    let to = format!("{REGISTRY_PREFIX}{slug}");
    let mut shared = TwFields::new();
    for (name, value) in fields {
        if matches!(name.as_str(), "bag" | "revision" | "created" | "modified") {
            continue;
        }
        let value = value.replace(&from, &to);
        shared.insert(
            name.clone(),
            if name == "text" {
                rename_widget(&value, &slug)
            } else {
                value
            },
        );
    }
    let pack = serde_json::to_string(&[shared]).map_err(|error| error.to_string())?;
    Ok((slug, pack))
}

/// Checks a downloaded pack against its hash and namespace and returns its fields.
pub fn verify_download(slug: &str, row: &Value) -> Result<TwFields, String> {
    let pack = row["pack"].as_str().ok_or("The registry sent no plugin.")?;
    let hash: String = Sha256::digest(pack.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    if row["sha256"].as_str() != Some(hash.as_str()) {
        return Err("The downloaded plugin does not match its published hash.".into());
    }
    let mut tiddlers: Vec<TwFields> =
        serde_json::from_str(pack).map_err(|_| "The plugin is not a TiddlyWiki JSON export.")?;
    let fields = tiddlers
        .pop()
        .filter(|_| tiddlers.is_empty())
        .ok_or("The plugin must be exactly one tiddler.")?;
    if fields.get("title").map(String::as_str) != Some(&format!("{REGISTRY_PREFIX}{slug}"))
        || !fields.contains_key("plugin-type")
    {
        return Err(format!("The plugin is not titled {REGISTRY_PREFIX}{slug}."));
    }
    Ok(fields)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn auth() -> HostedAuth {
        HostedAuth {
            project_url: "https://x.supabase.co/".into(),
            api_key: "anon".into(),
            access_token: "jwt".into(),
        }
    }

    fn user_pack() -> TwFields {
        [
            ("title", "$:/plugins/user/habits"),
            ("type", "application/json"),
            ("plugin-type", "plugin"),
            ("name", "Habits"),
            ("version", "0.0.3"),
            ("revision", "7"),
            ("text", r#"{"tiddlers":{"$:/plugins/user/habits/page":{"text":"{{$:/plugins/user/habits/grid}}"}}}"#),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
    }

    #[test]
    fn search_filters_by_name_or_description_and_strips_operators() {
        let call = search_call(&auth(), "habit) or(");
        assert!(call
            .url
            .starts_with("https://x.supabase.co/rest/v1/registry_plugins?select="));
        assert!(
            call.url
                .ends_with("&or=(name.ilike.%2Ahabit%20or%2A,description.ilike.%2Ahabit%20or%2A)"),
            "{}",
            call.url
        );
        assert!(call
            .headers
            .contains(&("authorization".into(), "Bearer jwt".into())));
        assert!(!search_call(&auth(), " ").url.contains("&or="));
    }

    #[test]
    fn publishing_moves_the_pack_into_the_registry_namespace() {
        let (slug, pack) = to_registry_pack(&user_pack()).unwrap();
        assert_eq!(slug, "habits");
        let shared: Vec<TwFields> = serde_json::from_str(&pack).unwrap();
        assert_eq!(shared[0]["title"], "$:/plugins/registry/habits");
        assert!(shared[0]["text"].contains(
            r#""$:/plugins/registry/habits/page":{"text":"{{$:/plugins/registry/habits/grid}}"}"#
        ));
        assert!(!shared[0].contains_key("revision"));
        let call = publish_call(&auth(), &slug, &user_pack(), &pack);
        assert_eq!(
            call.url,
            "https://x.supabase.co/rest/v1/rpc/registry_publish"
        );
        assert_eq!(call.body.unwrap()["p_version"], "0.0.3");
    }

    #[test]
    fn publishing_renames_the_workshop_widget_so_both_copies_can_run() {
        let mut fields = user_pack();
        fields.insert(
            "text".into(),
            r#"{"tiddlers":{"a":{"text":"exports[\"user-habits\"] + <$user-habits/> </$user-habits> <$user-habits.Card/>"},"b":{"text":"<$user-habits-2/> user-habits"}}}"#.into(),
        );
        let shared: Vec<TwFields> =
            serde_json::from_str(&to_registry_pack(&fields).unwrap().1).unwrap();
        assert_eq!(
            shared[0]["text"],
            r#"{"tiddlers":{"a":{"text":"exports[\"registry-habits\"] + <$registry-habits/> </$registry-habits> <$registry-habits.Card/>"},"b":{"text":"<$user-habits-2/> user-habits"}}}"#
        );
    }

    #[test]
    fn only_user_plugins_can_be_published() {
        let mut fields = user_pack();
        fields.insert("title".into(), "$:/plugins/tiddly-app-inbox".into());
        assert!(to_registry_pack(&fields).is_err());
    }

    #[test]
    fn downloads_must_match_their_hash_and_namespace() {
        let (_, pack) = to_registry_pack(&user_pack()).unwrap();
        let hash: String = Sha256::digest(pack.as_bytes())
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        let fields = verify_download("habits", &json!({ "pack": pack, "sha256": hash })).unwrap();
        assert_eq!(fields["title"], "$:/plugins/registry/habits");

        assert!(verify_download("habits", &json!({ "pack": pack, "sha256": "00" })).is_err());
        assert!(verify_download("other", &json!({ "pack": pack, "sha256": hash })).is_err());
    }
}
