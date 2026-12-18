import { describe, expect, it } from "vitest";
import { buildAnnotationFields, parseAnnotation } from "./pdf-core";
import { cropBox, rectFromPoints, snapshotFields, snapshotTitle, textInRect } from "./region-core";

describe("rectFromPoints", () => {
  it("orders the corners and clamps to the page", () => {
    expect(rectFromPoints({ x: 0.6, y: 0.5 }, { x: 0.2, y: 0.1 })).toEqual({ x: 0.2, y: 0.1, w: 0.4, h: 0.4 });
    expect(rectFromPoints({ x: -0.2, y: 0.9 }, { x: 0.3, y: 1.4 })).toEqual({ x: 0, y: 0.9, w: 0.3, h: 0.1 });
  });

  it("rejects a click-sized drag", () => {
    expect(rectFromPoints({ x: 0.5, y: 0.5 }, { x: 0.505, y: 0.502 })).toBeNull();
  });
});

describe("textInRect", () => {
  const span = (text: string, x: number, y: number, w = 0.1, h = 0.02) => ({ text, x, y, w, h });

  it("keeps runs whose centre is inside, in reading order, one line per row", () => {
    const spans = [
      span("world", 0.32, 0.2),
      span("Hello", 0.2, 0.2),
      span("second line", 0.2, 0.25, 0.2),
      span("outside", 0.8, 0.2),
      span("", 0.25, 0.22),
    ];
    expect(textInRect(spans, { x: 0.15, y: 0.15, w: 0.4, h: 0.2 })).toBe("Hello world\nsecond line");
  });

  it("is empty for a figure with no text", () => {
    expect(textInRect([span("caption", 0.2, 0.9)], { x: 0.1, y: 0.1, w: 0.5, h: 0.5 })).toBe("");
  });
});

describe("cropBox", () => {
  it("maps a page-space rect onto canvas pixels, rounded outward", () => {
    expect(cropBox({ x: 0.1, y: 0.2, w: 0.333, h: 0.25 }, 1000, 2000)).toEqual({ sx: 100, sy: 400, sw: 334, sh: 500 });
  });
});

describe("snapshot tiddler", () => {
  it("is a PNG tiddler under the annotation", () => {
    expect(snapshotTitle("Paper.pdf/annotation/1")).toBe("Paper.pdf/annotation/1/snapshot.png");
    expect(snapshotFields("Paper.pdf/annotation/1", "data:image/png;base64,iVBORw0", "20261218")).toEqual({
      title: "Paper.pdf/annotation/1/snapshot.png",
      type: "image/png",
      text: "iVBORw0",
      "pdf-annotation-of": "Paper.pdf/annotation/1",
      created: "20261218",
      modified: "20261218",
    });
  });
});

describe("region annotations", () => {
  const base = {
    pdfTitle: "Paper.pdf",
    id: "1",
    page: 2,
    rects: [{ x: 0.1, y: 0.1, w: 0.5, h: 0.3 }],
    quote: "Figure 1",
    color: "blue",
    comment: "",
    now: "20261218",
  };

  it("records the kind and snapshot, and parses them back", () => {
    const fields = buildAnnotationFields({ ...base, kind: "region", snapshot: "Paper.pdf/annotation/1/snapshot.png" });
    expect(fields["pdf-kind"]).toBe("region");
    expect(fields["pdf-snapshot"]).toBe("Paper.pdf/annotation/1/snapshot.png");
    expect(parseAnnotation(fields)).toMatchObject({ kind: "region", snapshot: "Paper.pdf/annotation/1/snapshot.png" });
  });

  it("defaults to a text highlight without the extra fields", () => {
    const fields = buildAnnotationFields(base);
    expect(fields).not.toHaveProperty("pdf-kind");
    expect(fields).not.toHaveProperty("pdf-snapshot");
    expect(parseAnnotation(fields)).toMatchObject({ kind: "text", snapshot: "" });
  });
});
