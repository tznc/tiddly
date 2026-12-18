//! Writes annotation tiddlers into a PDF as standard annotations (Highlight / Square), for
//! other readers. The specs come from the webview (`writeback-core.ts`), already in PDF user
//! space. Annotations this app wrote carry `/NM (tiddly:<id>)`, so each write replaces them;
//! every other annotation in the file is kept.

use lopdf::{dictionary, Dictionary, Document, Object, ObjectId, Stream};
use serde::Deserialize;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnnotSpec {
    pub page: usize,
    pub subtype: String,
    pub rect: [f64; 4],
    pub quad_points: Vec<Vec<f64>>,
    pub color: [f64; 3],
    pub contents: String,
    pub name: String,
    pub author: String,
}

/// `/NM` prefix of the annotations this app writes.
const NAME_PREFIX: &[u8] = b"tiddly:";

/// Returns `pdf` with this app's earlier annotations removed and `specs` added.
pub fn write_annotations(pdf: &[u8], specs: &[AnnotSpec]) -> Result<Vec<u8>, String> {
    let mut doc =
        Document::load_mem(pdf).map_err(|error| format!("Could not read the PDF: {error}"))?;
    if doc.is_encrypted() {
        return Err("Encrypted PDFs cannot take annotations".into());
    }
    let pages: Vec<ObjectId> = doc.get_pages().into_values().collect();
    if let Some(spec) = specs.iter().find(|spec| spec.page >= pages.len()) {
        return Err(format!("The PDF has no page {}", spec.page + 1));
    }
    for (index, &page_id) in pages.iter().enumerate() {
        let mut kept = existing_annots(&doc, page_id)
            .into_iter()
            .filter(|item| !is_ours(&doc, item))
            .collect::<Vec<Object>>();
        for spec in specs.iter().filter(|spec| spec.page == index) {
            let annot = annotation(&mut doc, page_id, spec);
            kept.push(Object::Reference(doc.add_object(annot)));
        }
        let page = doc
            .get_dictionary_mut(page_id)
            .map_err(|error| error.to_string())?;
        if kept.is_empty() {
            page.remove(b"Annots");
        } else {
            page.set("Annots", kept);
        }
    }
    doc.prune_objects();
    let mut out = Vec::new();
    doc.save_to(&mut out).map_err(|error| error.to_string())?;
    Ok(out)
}

/// Field on the PDF tiddler naming its last write-back (`WRITTEN_FIELD` in `writeback-core.ts`).
pub const WRITTEN_FIELD: &str = "tiddly-pdf-written";

/// The PDF tiddler's fields with `specs` written into its base64 `text`, stamped with `stamp`.
pub fn annotated_fields(
    mut fields: crate::TwFields,
    specs: &[AnnotSpec],
    stamp: &str,
) -> Result<crate::TwFields, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let text = fields.get("text").map(String::as_str).unwrap_or_default();
    let pdf = STANDARD
        .decode(text.split_whitespace().collect::<String>())
        .map_err(|_| "This tiddler holds no PDF data".to_string())?;
    let written = write_annotations(&pdf, specs)?;
    fields.insert("text".into(), STANDARD.encode(written));
    fields.insert(WRITTEN_FIELD.into(), stamp.into());
    Ok(fields)
}

/// The page's `/Annots` entries, whether the array is inline or an indirect object.
fn existing_annots(doc: &Document, page_id: ObjectId) -> Vec<Object> {
    let Ok(page) = doc.get_dictionary(page_id) else {
        return Vec::new();
    };
    let Ok(list) = page.get(b"Annots") else {
        return Vec::new();
    };
    doc.dereference(list)
        .ok()
        .and_then(|(_, list)| list.as_array().ok().cloned())
        .unwrap_or_default()
}

fn is_ours(doc: &Document, item: &Object) -> bool {
    doc.dereference(item)
        .ok()
        .and_then(|(_, annot)| annot.as_dict().ok())
        .and_then(|dict| dict.get(b"NM").ok())
        .and_then(|name| name.as_str().ok())
        .is_some_and(|name| name.starts_with(NAME_PREFIX))
}

/// A PDF text string: plain bytes for ASCII, UTF-16BE with a byte-order mark otherwise.
fn text_string(text: &str) -> Object {
    if text.is_ascii() {
        return Object::string_literal(text);
    }
    let mut bytes = vec![0xFE, 0xFF];
    bytes.extend(text.encode_utf16().flat_map(u16::to_be_bytes));
    Object::string_literal(bytes)
}

fn reals(values: &[f64]) -> Object {
    Object::Array(values.iter().map(|&value| Object::Real(value)).collect())
}

/// The annotation dictionary, with an appearance stream so readers that do not generate one still draw it.
fn annotation(doc: &mut Document, page_id: ObjectId, spec: &AnnotSpec) -> Dictionary {
    let [r, g, b] = spec.color;
    let [x1, y1, x2, y2] = spec.rect;
    let highlight = spec.subtype == "Highlight";
    let drawing = if highlight {
        let quads: String = spec
            .quad_points
            .iter()
            .filter(|quad| quad.len() == 8)
            .map(|q| {
                format!(
                    "{} {} m {} {} l {} {} l {} {} l h f\n",
                    q[0], q[1], q[2], q[3], q[6], q[7], q[4], q[5]
                )
            })
            .collect();
        format!("/GS0 gs {r} {g} {b} rg\n{quads}")
    } else {
        format!(
            "2 w {r} {g} {b} RG {} {} {} {} re S\n",
            x1 + 1.0,
            y1 + 1.0,
            x2 - x1 - 2.0,
            y2 - y1 - 2.0
        )
    };
    let mut form = dictionary! {
        "Type" => "XObject",
        "Subtype" => "Form",
        "BBox" => reals(&spec.rect),
    };
    if highlight {
        form.set("Resources", dictionary! {
            "ExtGState" => dictionary! { "GS0" => dictionary! { "BM" => "Multiply", "ca" => Object::Real(0.4) } },
        });
    }
    let appearance = doc.add_object(Stream::new(form, drawing.into_bytes()));
    let mut annot = dictionary! {
        "Type" => "Annot",
        "Subtype" => Object::Name(spec.subtype.as_bytes().to_vec()),
        "Rect" => reals(&spec.rect),
        "C" => reals(&spec.color),
        "Contents" => text_string(&spec.contents),
        "NM" => Object::string_literal(spec.name.as_str()),
        "T" => text_string(&spec.author),
        "F" => 4,
        "P" => page_id,
        "AP" => dictionary! { "N" => appearance },
    };
    if highlight {
        annot.set("QuadPoints", reals(&spec.quad_points.concat()));
    }
    annot
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::{dictionary, Document, Object, Stream};

    /// A two-page PDF; page 1 already holds a reader's own Text annotation.
    fn sample_pdf() -> Vec<u8> {
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let content = doc.add_object(Stream::new(dictionary! {}, b"BT ET".to_vec()));
        let foreign = doc.add_object(dictionary! {
            "Type" => "Annot", "Subtype" => "Text", "Rect" => vec![10.into(), 10.into(), 20.into(), 20.into()],
            "NM" => Object::string_literal("reader-note"),
        });
        let mut kids = Vec::new();
        for annots in [vec![Object::Reference(foreign)], vec![]] {
            let mut page = dictionary! {
                "Type" => "Page", "Parent" => pages_id, "Contents" => content,
                "MediaBox" => vec![0.into(), 0.into(), 600.into(), 800.into()],
            };
            if !annots.is_empty() {
                page.set("Annots", annots);
            }
            kids.push(Object::Reference(doc.add_object(page)));
        }
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! { "Type" => "Pages", "Kids" => kids, "Count" => 2 }),
        );
        let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", catalog);
        let mut out = Vec::new();
        doc.save_to(&mut out).unwrap();
        out
    }

    fn highlight(id: &str, page: usize) -> AnnotSpec {
        AnnotSpec {
            page,
            subtype: "Highlight".into(),
            rect: [60.0, 680.0, 360.0, 720.0],
            quad_points: vec![vec![60.0, 720.0, 360.0, 720.0, 60.0, 704.0, 360.0, 704.0]],
            color: [0.29, 0.87, 0.5],
            contents: "My note".into(),
            name: format!("tiddly:{id}"),
            author: "Tiddly".into(),
        }
    }

    /// (`/Subtype`, `/NM`, `/Contents` bytes) of each annotation on a 0-based page.
    fn annots(pdf: &[u8], page: usize) -> Vec<(String, String, Vec<u8>)> {
        let doc = Document::load_mem(pdf).unwrap();
        let page_id = *doc.get_pages().values().nth(page).unwrap();
        let Ok(list) = doc.get_dictionary(page_id).unwrap().get(b"Annots") else {
            return vec![];
        };
        let (_, list) = doc.dereference(list).unwrap();
        list.as_array()
            .unwrap()
            .iter()
            .map(|item| {
                let dict = doc.dereference(item).unwrap().1.as_dict().unwrap();
                let text = |key: &[u8]| {
                    dict.get(key)
                        .and_then(Object::as_str)
                        .map(<[u8]>::to_vec)
                        .unwrap_or_default()
                };
                (
                    String::from_utf8_lossy(dict.get(b"Subtype").unwrap().as_name().unwrap())
                        .into_owned(),
                    String::from_utf8_lossy(&text(b"NM")).into_owned(),
                    text(b"Contents"),
                )
            })
            .collect()
    }

    #[test]
    fn adds_a_highlight_with_an_appearance_next_to_existing_annotations() {
        let out = write_annotations(&sample_pdf(), &[highlight("1", 0)]).unwrap();
        let found = annots(&out, 0);
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].1, "reader-note");
        assert_eq!(
            found[1],
            ("Highlight".into(), "tiddly:1".into(), b"My note".to_vec())
        );

        let doc = Document::load_mem(&out).unwrap();
        let page_id = *doc.get_pages().values().next().unwrap();
        let list = doc
            .get_dictionary(page_id)
            .unwrap()
            .get(b"Annots")
            .unwrap()
            .as_array()
            .unwrap()
            .clone();
        let dict = doc.dereference(&list[1]).unwrap().1.as_dict().unwrap();
        assert_eq!(dict.get(b"T").unwrap().as_str().unwrap(), b"Tiddly");
        assert_eq!(
            dict.get(b"QuadPoints").unwrap().as_array().unwrap().len(),
            8
        );
        assert!(dict.get(b"AP").unwrap().as_dict().unwrap().has(b"N"));
    }

    #[test]
    fn writing_again_replaces_this_apps_annotations_only() {
        let once =
            write_annotations(&sample_pdf(), &[highlight("1", 0), highlight("2", 1)]).unwrap();
        let twice = write_annotations(&once, &[highlight("3", 0)]).unwrap();
        let names: Vec<String> = annots(&twice, 0).into_iter().map(|a| a.1).collect();
        assert_eq!(
            names,
            vec!["reader-note".to_string(), "tiddly:3".to_string()]
        );
        assert!(annots(&twice, 1).is_empty());
    }

    #[test]
    fn regions_become_squares_and_non_ascii_text_is_utf16() {
        let mut square = highlight("r", 1);
        square.subtype = "Square".into();
        square.quad_points.clear();
        square.contents = "Figure 1 — résumé".into();
        let out = write_annotations(&sample_pdf(), &[square]).unwrap();
        let found = annots(&out, 1);
        assert_eq!(found[0].0, "Square");
        let mut expected = vec![0xFE, 0xFF];
        expected.extend(
            "Figure 1 — résumé"
                .encode_utf16()
                .flat_map(u16::to_be_bytes),
        );
        assert_eq!(found[0].2, expected);
    }

    #[test]
    fn annotated_fields_rewrite_the_pdf_tiddler_and_stamp_it() {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let mut fields = crate::TwFields::new();
        fields.insert("title".into(), "Paper.pdf".into());
        fields.insert("type".into(), "application/pdf".into());
        fields.insert("text".into(), STANDARD.encode(sample_pdf()));

        let out = annotated_fields(fields, &[highlight("1", 0)], "abc123").unwrap();

        assert_eq!(out.get(WRITTEN_FIELD).map(String::as_str), Some("abc123"));
        assert_eq!(out.get("title").map(String::as_str), Some("Paper.pdf"));
        let bytes = STANDARD.decode(out.get("text").unwrap()).unwrap();
        assert_eq!(annots(&bytes, 0).len(), 2);
    }

    #[test]
    fn annotated_fields_refuse_a_tiddler_without_pdf_data() {
        let mut fields = crate::TwFields::new();
        fields.insert("text".into(), "not base64 !".into());
        assert!(annotated_fields(fields, &[], "x").is_err());
    }

    #[test]
    fn rejects_pages_that_do_not_exist() {
        assert!(write_annotations(&sample_pdf(), &[highlight("x", 5)])
            .unwrap_err()
            .contains("page 6"));
    }
}
