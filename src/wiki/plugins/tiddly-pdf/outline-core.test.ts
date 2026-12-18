import { describe, expect, it, vi } from "vitest";
import { destToPage, flattenOutline } from "./outline-core";

describe("flattenOutline", () => {
  it("lists entries depth-first with their depth", () => {
    expect(
      flattenOutline([
        {
          title: "1 Intro",
          dest: "intro",
          items: [{ title: "1.1 Scope", dest: [{ num: 4 }], items: [] }],
        },
        { title: " 2 Method ", dest: null, items: [] },
      ]),
    ).toEqual([
      { title: "1 Intro", depth: 0, dest: "intro" },
      { title: "1.1 Scope", depth: 1, dest: [{ num: 4 }] },
      { title: "2 Method", depth: 0, dest: null },
    ]);
  });

  it("handles a PDF without an outline", () => {
    expect(flattenOutline(null)).toEqual([]);
  });
});

describe("destToPage", () => {
  const ref = { num: 12, gen: 0 };
  const doc = {
    getDestination: vi.fn(async (name: string) =>
      name === "intro" ? [ref, { name: "XYZ" }] : null,
    ),
    getPageIndex: vi.fn(async () => 2),
  };

  it("resolves named and explicit destinations to 1-based pages", async () => {
    expect(await destToPage(doc, "intro")).toBe(3);
    expect(await destToPage(doc, [ref, { name: "Fit" }])).toBe(3);
  });

  it("accepts a page index in place of a reference", async () => {
    expect(await destToPage(doc, [4, { name: "Fit" }])).toBe(5);
  });

  it("is null for missing destinations", async () => {
    expect(await destToPage(doc, "missing")).toBeNull();
    expect(await destToPage(doc, null)).toBeNull();
  });
});
