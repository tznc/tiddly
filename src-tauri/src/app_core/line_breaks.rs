//! `.tid` headers, `.meta` sidecars, Logseq page properties and Org drawers hold one field per
//! line. A field with a line break in its name or value goes into one more field as JSON, which
//! fits on a line. The file keeps its name and format, and an app that does not know the field
//! still carries it along.

use std::borrow::Cow;

use crate::TwFields;

pub(super) const FOLDED_FIELD: &str = "tiddly-json-fields";

/// Fields that say what a tiddler is. They are never folded or decoded: a line break in one is
/// written as a space.
const STRUCTURAL: &[&str] = &["title", "type", "plugin-type", "module-type"];

fn to_json(fields: &TwFields) -> String {
    serde_json::to_string(fields).expect("a map of strings is JSON")
}

fn has_break(text: &str) -> bool {
    text.contains(['\n', '\r'])
}

/// The fields in a `tiddly-json-fields` value that `fold` can have written, byte for byte. Any
/// other value is a field like any other.
pub(super) fn decode(value: &str) -> Option<TwFields> {
    let folded: TwFields = serde_json::from_str(value).ok()?;
    let broken = |(name, value): (&String, &String)| has_break(name) || has_break(value);
    let ours = to_json(&folded) == value
        && folded.iter().any(broken)
        && folded.iter().all(|entry| {
            let name = entry.0.as_str();
            // A user's own field of this name goes in as it is.
            name == FOLDED_FIELD
                || (broken(entry)
                    && !["text", "bag"].contains(&name)
                    && !STRUCTURAL.contains(&name))
        });
    ours.then_some(folded)
}

/// The fields as a writer puts them on lines. `skip` names those the writer handles itself.
pub(super) fn fold<'a>(fields: &'a TwFields, skip: &[&str]) -> Cow<'a, TwFields> {
    let broken: Vec<&String> = fields
        .iter()
        .filter(|(name, value)| {
            !["text", "bag"].contains(&name.as_str())
                && !skip.contains(&name.as_str())
                && (has_break(name) || has_break(value))
        })
        .map(|(name, _)| name)
        .collect();
    if broken.is_empty() {
        return Cow::Borrowed(fields);
    }
    let mut out = fields.clone();
    // A value of that name that is not ours goes in under its own name.
    let mut folded = match out.remove(FOLDED_FIELD) {
        Some(value) => {
            decode(&value).unwrap_or_else(|| TwFields::from([(FOLDED_FIELD.to_string(), value)]))
        }
        None => TwFields::new(),
    };
    for name in broken {
        if STRUCTURAL.contains(&name.as_str()) {
            out.insert(name.clone(), fields[name].replace(['\n', '\r'], " "));
        } else if let Some(value) = out.remove(name) {
            folded.insert(name.clone(), value);
        }
    }
    if !folded.is_empty() {
        out.insert(FOLDED_FIELD.to_string(), to_json(&folded));
    }
    Cow::Owned(out)
}

/// Undoes `fold`. A field that also has its own line, added by hand or by another app, keeps
/// that value, and the folded one becomes `<name>-kept`, so deleting the field does not bring
/// it back.
pub(super) fn unfold(fields: &mut TwFields) {
    let Some(folded) = fields.get(FOLDED_FIELD).and_then(|value| decode(value)) else {
        return;
    };
    fields.remove(FOLDED_FIELD);
    for (mut name, value) in folded {
        while fields.get(&name).is_some_and(|other| *other != value) {
            name.push_str("-kept");
        }
        fields.insert(name, value);
    }
}
