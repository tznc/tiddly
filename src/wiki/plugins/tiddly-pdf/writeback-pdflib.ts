/**
 * Annotation write-back with pdf-lib, for wikis without the app (published or in a browser).
 * Mirrors `src-tauri/src/pdf_writeback.rs`: this app's annotations (`/NM (tiddly:…)`) are
 * replaced, every other annotation is kept, and each new one gets an appearance stream.
 */
import type * as PdfLib from "pdf-lib";
import type { AnnotSpec } from "./writeback-core";

const NAME_PREFIX = "tiddly:";

/** pdf-lib, bundled as a `library` module the viewer requires on first write-back. */
export const PDFLIB_MODULE_TITLE = "$:/plugins/tiddly-app-pdf/pdf-lib.js";

export const writeAnnotations = async (
  lib: typeof PdfLib,
  bytes: Uint8Array,
  specs: AnnotSpec[],
): Promise<Uint8Array> => {
  const { PDFDocument, PDFName, PDFDict, PDFArray, PDFHexString, PDFString } = lib;
  const doc = await PDFDocument.load(bytes);
  const pages = doc.getPages();
  const missing = specs.find((spec) => spec.page >= pages.length);
  if (missing) throw new Error(`The PDF has no page ${missing.page + 1}`);

  const isOurs = (ref: PdfLib.PDFObject) => {
    const name = doc.context.lookupMaybe(ref, PDFDict)?.get(PDFName.of("NM"));
    return (name instanceof PDFString || name instanceof PDFHexString) && name.decodeText().startsWith(NAME_PREFIX);
  };
  const text = (value: string) => (/^[\x20-\x7e]*$/.test(value) ? PDFString.of(value) : PDFHexString.fromText(value));

  pages.forEach((page, index) => {
    const existing = page.node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? [];
    const kept = existing.filter((ref) => !isOurs(ref));
    for (const spec of specs.filter((s) => s.page === index)) {
      const highlight = spec.subtype === "Highlight";
      const [r, g, b] = spec.color;
      const [x1, y1, x2, y2] = spec.rect;
      const drawing = highlight
        ? `/GS0 gs ${r} ${g} ${b} rg\n${spec.quadPoints
            .filter((q) => q.length === 8)
            .map((q) => `${q[0]} ${q[1]} m ${q[2]} ${q[3]} l ${q[6]} ${q[7]} l ${q[4]} ${q[5]} l h f\n`)
            .join("")}`
        : `2 w ${r} ${g} ${b} RG ${x1 + 1} ${y1 + 1} ${x2 - x1 - 2} ${y2 - y1 - 2} re S\n`;
      const appearance = doc.context.register(
        doc.context.flateStream(drawing, {
          Type: "XObject",
          Subtype: "Form",
          BBox: spec.rect,
          ...(highlight ? { Resources: { ExtGState: { GS0: { BM: "Multiply", ca: 0.4 } } } } : {}),
        }),
      );
      const annot = doc.context.obj({
        Type: "Annot",
        Subtype: spec.subtype,
        Rect: spec.rect,
        C: spec.color,
        Contents: text(spec.contents),
        NM: PDFString.of(spec.name),
        T: text(spec.author),
        F: 4,
        P: page.ref,
        AP: { N: appearance },
        ...(highlight ? { QuadPoints: spec.quadPoints.flat() } : {}),
      });
      kept.push(doc.context.register(annot));
    }
    if (kept.length) page.node.set(PDFName.of("Annots"), doc.context.obj(kept));
    else page.node.delete(PDFName.of("Annots"));
  });
  return doc.save({ useObjectStreams: false });
};
