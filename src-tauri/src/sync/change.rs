//! The unit of sync: a [`Change`] to one tiddler, stamped with a hybrid
//! logical clock ([`Hlc`]). Changes carry only the fields that changed, and
//! each field is merged last-writer-wins by HLC (see `sync::store`), except
//! `text`, which travels as a CRDT update (see `sync::text`).
//!
//! A change is serialized to bytes here and encrypted by `sync::crypto`
//! before it leaves the device.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::TwFields;

/// Hybrid logical clock timestamp. Field order gives the total order:
/// wall time, then counter, then device id as the tie-break.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct Hlc {
    pub wall_ms: u64,
    pub counter: u32,
    pub device: Uuid,
}

/// The start of the year 10000. No honest clock is past it, and a clock that
/// follows a change near `u64::MAX` could not move on.
pub const MAX_WALL_MS: u64 = 253_402_300_800_000;

pub struct HlcClock {
    last: Hlc,
}

impl HlcClock {
    pub fn new(device: Uuid) -> Self {
        Self {
            last: Hlc {
                wall_ms: 0,
                counter: 0,
                device,
            },
        }
    }

    /// Continues from a timestamp saved earlier on this device.
    pub fn resume(last: Hlc) -> Self {
        Self { last }
    }

    pub fn last(&self) -> Hlc {
        self.last
    }

    /// Next timestamp for a local change. Never goes backwards, even if the
    /// wall clock does.
    pub fn now(&mut self, wall_ms: u64) -> Hlc {
        if wall_ms > self.last.wall_ms {
            self.last.wall_ms = wall_ms;
            self.last.counter = 0;
        } else {
            self.tick(self.last.counter);
        }
        self.last
    }

    /// Sets the counter after `counter`, or moves on a millisecond when it is full.
    fn tick(&mut self, counter: u32) {
        match counter.checked_add(1) {
            Some(next) => self.last.counter = next,
            None => {
                self.last.wall_ms = self.last.wall_ms.saturating_add(1);
                self.last.counter = 0;
            }
        }
    }

    /// Moves the clock past a remote timestamp, so later local changes order
    /// after it.
    pub fn observe(&mut self, remote: Hlc, wall_ms: u64) {
        let wall = wall_ms.max(self.last.wall_ms).max(remote.wall_ms);
        let counter = match (wall == self.last.wall_ms, wall == remote.wall_ms) {
            (true, true) => Some(self.last.counter.max(remote.counter)),
            (true, false) => Some(self.last.counter),
            (false, true) => Some(remote.counter),
            (false, false) => None,
        };
        self.last.wall_ms = wall;
        match counter {
            Some(counter) => self.tick(counter),
            None => self.last.counter = 0,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Change {
    pub title: String,
    pub hlc: Hlc,
    pub op: Op,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Op {
    Put {
        /// Field name to new value; `None` removes the field.
        fields: BTreeMap<String, Option<String>>,
        /// Loro update for the `text` field.
        #[serde(
            default,
            skip_serializing_if = "Option::is_none",
            with = "base64_bytes"
        )]
        text: Option<Vec<u8>>,
        /// A binary `text` value moved to asset storage. Set only on the
        /// wire: a pulled change gets its `text` back before it is merged.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        asset: Option<AssetRef>,
        /// A whole JSON `text` (a drawing) too large for a change row, moved to
        /// asset storage as UTF-8. Older versions ignore it and keep their text.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        text_asset: Option<AssetRef>,
        /// The Trash entries that changed (`sync::trash`). Older versions ignore them and
        /// take the whole text.
        #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
        entries: BTreeMap<String, Option<String>>,
    },
    Delete,
}

/// Where a change's binary `text` was uploaded, encrypted.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AssetRef {
    /// Storage object, `<wiki id>/<64 hex>`.
    pub object: String,
    /// Size of the decoded file.
    pub bytes: u64,
}

mod base64_bytes {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use serde::{Deserialize, Deserializer, Serializer};

    pub fn serialize<S: Serializer>(bytes: &Option<Vec<u8>>, s: S) -> Result<S::Ok, S::Error> {
        match bytes {
            Some(bytes) => s.serialize_str(&STANDARD.encode(bytes)),
            None => s.serialize_none(),
        }
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Vec<u8>>, D::Error> {
        Option::<String>::deserialize(d)?
            .map(|text| STANDARD.decode(text).map_err(serde::de::Error::custom))
            .transpose()
    }
}

impl Change {
    pub fn to_bytes(&self) -> Vec<u8> {
        serde_json::to_vec(self).expect("Change always serializes")
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, String> {
        serde_json::from_slice(bytes).map_err(|e| format!("invalid sync change: {e}"))
    }
}

/// Fields kept on this device only: `title` is the identity, `revision` and
/// `bag` are syncadaptor bookkeeping, and `org-path` is where the file is here.
const LOCAL_FIELDS: [&str; 4] = ["title", "revision", "bag", "org-path"];

fn is_synced_field(name: &str) -> bool {
    !LOCAL_FIELDS.contains(&name)
}

/// Fields that differ between `old` and `new`, with removed fields as `None`.
pub fn diff_fields(old: Option<&TwFields>, new: &TwFields) -> BTreeMap<String, Option<String>> {
    let mut diff: BTreeMap<String, Option<String>> = new
        .iter()
        .filter(|(name, value)| {
            is_synced_field(name) && old.and_then(|o| o.get(*name)) != Some(*value)
        })
        .map(|(name, value)| (name.clone(), Some(value.clone())))
        .collect();
    if let Some(old) = old {
        for name in old
            .keys()
            .filter(|name| is_synced_field(name) && !new.contains_key(*name))
        {
            diff.insert(name.clone(), None);
        }
    }
    diff
}

/// Whether TiddlyWiki stores the tiddler's `text` as base64. Such text is
/// synced last-writer-wins as a whole: merging two base64 strings as text
/// would corrupt the file.
pub fn has_binary_text(fields: &TwFields) -> bool {
    let Some(content_type) = fields.get("type") else {
        return false;
    };
    let content_type = content_type.trim().to_ascii_lowercase();
    let binary_prefix = ["image/", "audio/", "video/", "font/"]
        .iter()
        .any(|prefix| content_type.starts_with(prefix));
    (binary_prefix && content_type != "image/svg+xml")
        || matches!(
            content_type.as_str(),
            "application/pdf"
                | "application/zip"
                | "application/x-zip-compressed"
                | "application/octet-stream"
                | "application/font-woff"
                | "application/font-woff2"
                | "application/x-font-ttf"
        )
}

/// Whether the tiddler's `text` syncs as one value, last writer wins, instead of merging
/// as a CRDT: binary text (base64), and JSON documents such as drawings, which a character
/// merge can turn into invalid JSON.
pub fn has_whole_value_text(fields: &TwFields) -> bool {
    let is_json = fields.get("type").is_some_and(|content_type| {
        let content_type = content_type.trim().to_ascii_lowercase();
        content_type == "application/json" || content_type.ends_with("+json")
    });
    is_json || has_binary_text(fields)
}

/// Per-device UI state and in-progress drafts stay local.
pub fn is_synced(title: &str, fields: &TwFields) -> bool {
    const LOCAL_TITLES: [&str; 2] = ["$:/StoryList", "$:/HistoryList"];
    const LOCAL_PREFIXES: [&str; 3] = ["$:/state/", "$:/temp/", "$:/status/"];
    !LOCAL_TITLES.contains(&title)
        && !LOCAL_PREFIXES
            .iter()
            .any(|prefix| title.starts_with(prefix))
        && !fields.contains_key("draft.of")
}
