import * as PDFLib from "pdf-lib";
import { describe, expect, it } from "vitest";
import { textPdf } from "../../../../e2e/pdf-fixture";
import { writeAnnotations } from "./writeback-pdflib";
import type { AnnotSpec } from "./writeback-core";

const spec = (id: string, over: Partial<AnnotSpec> = {}): AnnotSpec => ({
  page: 0,
  subtype: "Highlight",
  rect: [72, 700, 300, 712],
  quadPoints: [[72, 712, 300, 712, 72, 700, 300, 700]],
  color: [0.29, 0.87, 0.5],
  contents: "My note",
  name: `tiddly:${id}`,
  author: "Tiddly",
  ...over,
});

/** [Subtype, NM, Contents] of each annotation on a 0-based page. */
const annots = async (bytes: Uint8Array, page: number) => {
  const doc = await PDFLib.PDFDocument.load(bytes);
  const list = doc.getPage(page).node.Annots();
  if (!list) return [];
  return list.asArray().map((ref) => {
    const dict = doc.context.lookup(ref, PDFLib.PDFDict);
    const text = (key: string) => {
      const value = dict.get(PDFLib.PDFName.of(key));
      return value instanceof PDFLib.PDFString || value instanceof PDFLib.PDFHexString ? value.decodeText() : "";
    };
    return [
      String(dict.get(PDFLib.PDFName.of("Subtype"))),
      text("NM"),
      text("Contents"),
      Boolean(dict.get(PDFLib.PDFName.of("AP"))),
    ];
  });
};

describe("writeAnnotations (pdf-lib)", () => {
  it("adds a Highlight with an appearance", async () => {
    const out = await writeAnnotations(PDFLib, new Uint8Array(textPdf(2)), [spec("1")]);
    expect(await annots(out, 0)).toEqual([["/Highlight", "tiddly:1", "My note", true]]);
  });

  it("replaces this app's earlier annotations and keeps a reader's own", async () => {
    const doc = await PDFLib.PDFDocument.load(new Uint8Array(textPdf(2)));
    const foreign = doc.context.register(
      doc.context.obj({
        Type: "Annot",
        Subtype: "Text",
        Rect: [10, 10, 20, 20],
        NM: PDFLib.PDFString.of("reader-note"),
      }),
    );
    doc.getPage(0).node.set(PDFLib.PDFName.of("Annots"), doc.context.obj([foreign]));
    const once = await writeAnnotations(PDFLib, await doc.save(), [spec("1"), spec("2", { page: 1 })]);
    const twice = await writeAnnotations(PDFLib, once, [
      spec("3", { subtype: "Square", quadPoints: [], contents: "Figure — résumé" }),
    ]);
    expect((await annots(twice, 0)).map((a) => a.slice(0, 3))).toEqual([
      ["/Text", "reader-note", ""],
      ["/Square", "tiddly:3", "Figure — résumé"],
    ]);
    expect(await annots(twice, 1)).toEqual([]);
  });

  it("rejects pages that do not exist", async () => {
    await expect(writeAnnotations(PDFLib, new Uint8Array(textPdf(1)), [spec("x", { page: 4 })])).rejects.toThrow(
      "page 5",
    );
  });
});
