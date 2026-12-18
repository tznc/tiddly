import { describe, expect, it, vi } from "vitest";
import type { Annotation } from "./pdf-core";
import { buildSpecs, bytesToBase64, hideWrittenAnnotations } from "./writeback";
import { TIDDLY_AUTHOR } from "./writeback-core";

const annotation = (page: number): Annotation => ({
  title: `Paper.pdf/annotation/${page}`,
  pdfTitle: "Paper.pdf",
  page,
  rects: [{ x: 0.1, y: 0.1, w: 0.5, h: 0.02 }],
  quote: "q",
  color: "yellow",
  comment: "",
  kind: "text",
  snapshot: "",
});

const page = (n: number) => ({
  getViewport: () => ({ width: 600, height: 800, convertToPdfPoint: (x: number, y: number) => [x + n, 800 - y] }),
  getAnnotations: vi.fn(async () => [
    { id: `${n}0R`, titleObj: { str: TIDDLY_AUTHOR } },
    { id: `${n}1R`, titleObj: { str: "Ty" } },
  ]),
});

describe("buildSpecs", () => {
  it("converts each annotation with its own page's geometry, loading each page once", async () => {
    const getPage = vi.fn(async (n: number) => page(n));
    const specs = await buildSpecs({ getPage }, [annotation(2), annotation(2), annotation(3)]);
    expect(getPage).toHaveBeenCalledTimes(2);
    expect(specs.map((s) => [s.page, s.rect[0]])).toEqual([
      [1, 62],
      [1, 62],
      [2, 63],
    ]);
    expect(specs[0].rect).toEqual([62, 704, 362, 720]);
  });
});

describe("hideWrittenAnnotations", () => {
  it("marks only this app's written annotations as not viewed", async () => {
    const storage = { setValue: vi.fn() };
    await hideWrittenAnnotations(page(1), storage);
    expect(storage.setValue).toHaveBeenCalledTimes(1);
    expect(storage.setValue).toHaveBeenCalledWith("10R", { noView: true });
  });
});

describe("bytesToBase64", () => {
  it("encodes large arrays without overflowing the call stack", () => {
    const bytes = new Uint8Array(300_000).map((_, i) => i % 256);
    const decoded = Uint8Array.from(atob(bytesToBase64(bytes)), (c) => c.charCodeAt(0));
    expect(decoded).toEqual(bytes);
  });
});
