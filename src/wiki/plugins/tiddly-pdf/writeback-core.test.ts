import { describe, expect, it } from "vitest";
import type { Annotation } from "./pdf-core";
import {
  isTiddlyWritten,
  TIDDLY_AUTHOR,
  toAnnotSpec,
  writeBackMode,
  WRITE_BACK_TITLE,
  writtenStamp,
} from "./writeback-core";

const annotation = (over: Partial<Annotation> = {}): Annotation => ({
  title: "Paper.pdf/annotation/20261218093000123",
  pdfTitle: "Paper.pdf",
  page: 2,
  rects: [
    { x: 0.1, y: 0.1, w: 0.5, h: 0.02 },
    { x: 0.1, y: 0.13, w: 0.3, h: 0.02 },
  ],
  quote: "the quoted text",
  color: "green",
  comment: "My note",
  kind: "text",
  snapshot: "",
  ...over,
});

// A 600×800 page with no rotation: display (0,0) is the top-left, PDF (0,0) the bottom-left.
const upright = (x: number, y: number): [number, number] => [x * 600, 800 - y * 800];

describe("toAnnotSpec", () => {
  it("turns a text highlight into a Highlight with one quad per line", () => {
    expect(toAnnotSpec(annotation(), upright)).toEqual({
      page: 1,
      subtype: "Highlight",
      rect: [60, 680, 360, 720],
      quadPoints: [
        [60, 720, 360, 720, 60, 704, 360, 704],
        [60, 696, 240, 696, 60, 680, 240, 680],
      ],
      color: [0.29, 0.87, 0.5],
      contents: "My note",
      name: "tiddly:20261218093000123",
      author: TIDDLY_AUTHOR,
    });
  });

  it("turns a region into a Square, quoting its text when there is no comment", () => {
    const spec = toAnnotSpec(
      annotation({ kind: "region", comment: "", quote: "Figure 1", rects: [{ x: 0.5, y: 0.5, w: 0.25, h: 0.25 }] }),
      upright,
    );
    expect(spec).toMatchObject({ subtype: "Square", rect: [300, 200, 450, 400], quadPoints: [], contents: "Figure 1" });
  });

  it("follows the converter on a rotated page", () => {
    // Rotated 90°: display x runs down the PDF's y axis, display y along its x axis.
    const rotated = (x: number, y: number): [number, number] => [y * 600, x * 800];
    const spec = toAnnotSpec(annotation({ rects: [{ x: 0.5, y: 0.25, w: 0.25, h: 0.5 }] }), rotated);
    expect(spec.rect).toEqual([150, 400, 450, 600]);
  });
});

describe("isTiddlyWritten", () => {
  it("recognises the annotations this app wrote by their author", () => {
    expect(isTiddlyWritten({ titleObj: { str: TIDDLY_AUTHOR } })).toBe(true);
    expect(isTiddlyWritten({ titleObj: { str: "Ty" } })).toBe(false);
    expect(isTiddlyWritten({})).toBe(false);
  });
});

describe("writeBackMode", () => {
  it("defaults to tiddlers only", () => {
    expect(WRITE_BACK_TITLE).toBe("$:/config/tiddly-pdf/write-back");
    expect(writeBackMode("sync")).toBe("sync");
    expect(writeBackMode("")).toBe("off");
    expect(writeBackMode("bogus")).toBe("off");
  });
});

describe("writtenStamp", () => {
  it("changes with the specs, so the viewer can tell its own write from an outside edit", () => {
    const a = toAnnotSpec(annotation(), upright);
    expect(writtenStamp([a])).toBe(writtenStamp([{ ...a }]));
    expect(writtenStamp([a])).not.toBe(writtenStamp([{ ...a, contents: "changed" }]));
  });
});
