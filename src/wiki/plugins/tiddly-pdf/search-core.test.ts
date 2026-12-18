import { describe, expect, it } from "vitest";
import { findMatches, matchesSpan, pageText } from "./search-core";

describe("pageText", () => {
  it("joins pdf.js text items, breaking lines at hasEOL", () => {
    expect(
      pageText([
        { str: "Attention is", hasEOL: false },
        { str: "all you need", hasEOL: true },
        { str: "Next line", hasEOL: false },
        { type: "beginMarkedContent" },
      ]),
    ).toBe("Attention is all you need\nNext line");
  });
});

describe("findMatches", () => {
  const texts = ["Attention, attention!", "nothing here", "ATTENTION spans\nlines"];

  it("lists every case-insensitive hit in page order", () => {
    expect(findMatches(texts, "attention")).toEqual([
      { page: 1, index: 0 },
      { page: 1, index: 11 },
      { page: 3, index: 0 },
    ]);
  });

  it("matches across a line break as a space", () => {
    expect(findMatches(texts, "spans lines")).toEqual([{ page: 3, index: 10 }]);
  });

  it("is empty for a blank query", () => {
    expect(findMatches(texts, "  ")).toEqual([]);
  });
});

describe("matchesSpan", () => {
  it("marks spans that contain the query or a part of a query split across spans", () => {
    expect(matchesSpan("Attention is", "attention is all")).toBe(true);
    expect(matchesSpan("all you need", "attention is all")).toBe(true);
    expect(matchesSpan("unrelated", "attention")).toBe(false);
    expect(matchesSpan("a", "attention is all")).toBe(false);
  });
});
