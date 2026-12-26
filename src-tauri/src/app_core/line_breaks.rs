//! `.tid` headers, `.meta` sidecars, Logseq page properties and Org drawers hold one field per
//! line. A field with a line break in its name or value goes into one more field as JSON, which
//! fits on a line. The file keeps its name and format, and an app that does not know the field
//! still carries it along.

use std::{borrow::Cow, collections::btree_map::Entry};

use crate::TwFields;

pub(super) const FOLDED_FIELD: &str = "tiddly-json-fields";

fn to_json(fields: &TwFields) -> String {
    serde_json::to_string(fields).expect("a map of strings is JSON")
}

/// The fields as a writer puts them on lines. `skip` names those the writer handles itself.
pub(super) fn fold<'a>(fields: &'a TwFields, skip: &[&str]) -> Cow<'a, TwFields> {
    let broken: Vec<&String> = fields
        .iter()
        .filter(|(name, value)| {
            !["text", "bag"].contains(&name.as_str())
                && !skip.contains(&name.as_str())
                && (name.contains(['\n', '\r']) || value.contains(['\n', '\r']))
        })
        .map(|(name, _)| name)
        .collect();
    if broken.is_empty() {
        return Cow::Borrowed(fields);
    }
    let mut out = fields.clone();
    // Entries that `unfold` left stay. A value that is not ours goes in under its own name.
    let mut folded = match out.remove(FOLDED_FIELD) {
        Some(value) => serde_json::from_str(&value)
            .unwrap_or_else(|_| TwFields::from([(FOLDED_FIELD.to_string(), value)])),
        None => TwFields::new(),
    };
    for name in broken {
        if let Some(value) = out.remove(name) {
            folded.insert(name.clone(), value);
        }
    }
    out.insert(FOLDED_FIELD.to_string(), to_json(&folded));
    Cow::Owned(out)
}

/// Undoes `fold`. A field that also has its own line, added by hand or by another app, keeps
/// that value, and the folded one stays visible in `tiddly-json-fields`.
pub(super) fn unfold(fields: &mut TwFields) {
    let Some(Ok(folded)) = fields
        .get(FOLDED_FIELD)
        .map(|value| serde_json::from_str::<TwFields>(value))
    else {
        return;
    };
    fields.remove(FOLDED_FIELD);
    let mut left = TwFields::new();
    for (name, value) in folded {
        match fields.entry(name) {
            Entry::Vacant(entry) => drop(entry.insert(value)),
            Entry::Occupied(entry) => drop(left.insert(entry.key().clone(), value)),
        }
    }
    if !left.is_empty() {
        fields.insert(FOLDED_FIELD.to_string(), to_json(&left));
    }
}
