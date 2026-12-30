//! The Trash (`$:/TiddlyTrash`) is one JSON tiddler, but it syncs entry by entry, so notes
//! trashed on two offline devices all stay in it. Each entry is last-writer-wins, like a field
//! (see `sync::store`). A change also carries the whole text, for older app versions, which
//! ignore `entries`. The whole text of a change from such a version replaces the entries that
//! did not change after it.

use std::collections::{hash_map::DefaultHasher, BTreeMap};
use std::hash::{Hash, Hasher};

use serde_json::{json, Map, Value};

use super::change::Hlc;

pub const TITLE: &str = "$:/TiddlyTrash";

/// Above this size a change carries only the whole text, which can move to asset storage.
const MAX_ENTRIES_BYTES: usize = 4 * 1024 * 1024;

/// Entry id to its JSON; `None` removes the entry.
pub type Entries = BTreeMap<String, Option<String>>;

/// Names the same entry on every device. Its key in the store can differ: two devices can
/// trash different notes of one title.
fn id(key: &str, entry: &Value) -> String {
    let trashed_at = entry["trashedAt"].as_str().unwrap_or_default();
    let title = entry["fields"]["title"].as_str().unwrap_or(key);
    format!("{trashed_at} {title}")
}

/// `None` when the text cannot be read as a Trash store.
fn read(text: &str) -> Option<Map<String, Value>> {
    if text.trim().is_empty() {
        return Some(Map::new());
    }
    let mut store: Value = serde_json::from_str(text).ok()?;
    if store["version"].as_u64() != Some(1) {
        return None;
    }
    match store["items"].take() {
        Value::Object(items) => Some(items),
        _ => None,
    }
}

fn by_id(items: &Map<String, Value>) -> BTreeMap<String, String> {
    items
        .iter()
        .map(|(key, entry)| (id(key, entry), entry.to_string()))
        .collect()
}

/// The entries of one version of the Trash: id to a hash of the content.
pub type Seen = BTreeMap<String, u64>;

/// `None` when the text is damaged.
pub fn seen(text: &str) -> Option<Seen> {
    let hash = |entry: &String| {
        let mut hasher = DefaultHasher::new();
        entry.hash(&mut hasher);
        hasher.finish()
    };
    let entries = by_id(&read(text)?);
    Some(
        entries
            .iter()
            .map(|(id, entry)| (id.clone(), hash(entry)))
            .collect(),
    )
}

/// `sent`, which was made from `base`, with what changed between `base` and `current`. `None`
/// when that adds nothing or a text is damaged.
pub fn rebase(sent: &str, base: &Seen, current: &str) -> Option<String> {
    let now = seen(current)?;
    let mut entries: Entries = base
        .keys()
        .filter(|id| !now.contains_key(*id))
        .map(|id| (id.clone(), None))
        .collect();
    entries.extend(
        by_id(&read(current)?)
            .into_iter()
            .filter(|(id, _)| base.get(id) != now.get(id))
            .map(|(id, entry)| (id, Some(entry))),
    );
    apply(sent, &entries)
}

/// What a local save of the Trash sends.
#[derive(Debug, PartialEq, Eq)]
pub enum Diff {
    /// The whole text replaces the Trash of other devices.
    WholeText,
    Entries(Entries),
    /// No entry changed, or the new text is damaged and must not reach other devices.
    Nothing,
}

pub fn diff(old: &str, new: &str) -> Diff {
    let Some(new) = read(new) else {
        return Diff::Nothing;
    };
    // A store that replaces a damaged one has lost the old entries, not deleted them.
    let old = by_id(&read(old).unwrap_or_default());
    let new = by_id(&new);
    let mut entries: Entries = old
        .keys()
        .filter(|id| !new.contains_key(*id))
        .map(|id| (id.clone(), None))
        .collect();
    entries.extend(
        new.into_iter()
            .filter(|(id, entry)| old.get(id) != Some(entry))
            .map(|(id, entry)| (id, Some(entry))),
    );
    if entries.is_empty() {
        return Diff::Nothing;
    }
    let bytes: usize = entries.values().flatten().map(String::len).sum();
    if bytes > MAX_ENTRIES_BYTES {
        return Diff::WholeText;
    }
    Diff::Entries(entries)
}

/// The changes that turn `current` into `whole`, but for entries whose clock is newer than `at`.
pub fn replace(current: &str, whole: &str, clocks: &BTreeMap<String, Hlc>, at: Hlc) -> Entries {
    let (Some(current), Some(whole)) = (read(current), read(whole)) else {
        return Entries::new();
    };
    let whole = by_id(&whole);
    let mut entries: Entries = by_id(&current).into_keys().map(|id| (id, None)).collect();
    entries.extend(whole.into_iter().map(|(id, entry)| (id, Some(entry))));
    entries.retain(|id, _| clocks.get(id).is_none_or(|clock| *clock < at));
    entries
}

/// The new text, or `None` when it stays as it is. A damaged text also stays: the app keeps a
/// copy of it when it next saves the Trash.
pub fn apply(current: &str, entries: &Entries) -> Option<String> {
    let before = read(current)?;
    let mut items = before.clone();
    for (entry_id, entry) in entries {
        let key = items
            .iter()
            .find(|(key, entry)| id(key, entry) == *entry_id)
            .map(|(key, _)| key.clone());
        let Some(entry) = entry else {
            if let Some(key) = key {
                items.remove(&key);
            }
            continue;
        };
        let Ok(entry) = serde_json::from_str::<Value>(entry) else {
            continue;
        };
        let key = key.unwrap_or_else(|| free_key(&items, entry_id));
        items.insert(key, entry);
    }
    if items == before {
        return None;
    }
    let store = json!({ "version": 1, "items": items });
    serde_json::to_string_pretty(&store).ok()
}

/// The keys of `upsertItem` in the trash plugin.
fn free_key(items: &Map<String, Value>, entry_id: &str) -> String {
    let title = entry_id
        .split_once(' ')
        .map_or(entry_id, |(_, title)| title);
    let base = format!("{title} (from trash)");
    std::iter::once(title.to_string())
        .chain(std::iter::once(base.clone()))
        .chain((2..).map(|n| format!("{base} {n}")))
        .find(|key| !items.contains_key(key))
        .expect("the numbers do not end")
}
