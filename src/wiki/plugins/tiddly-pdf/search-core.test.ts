import { describe, expect, it } from "vitest";
import { findMatches, hitRanges, pageText } from "./search-core";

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

describe("hitRanges", () => {
  it("marks only the matching characters, case-insensitively", () => {
    expect(hitRanges(["Attention is all you need", "and attention"], "attention")).toEqual([
      [{ span: 0, start: 0, end: 9 }],
      [{ span: 1, start: 4, end: 13 }],
    ]);
  });

  it("follows a hit across spans, matching the gap between them as a space", () => {
    expect(hitRanges(["recurrence with self-", "attention layers"], "self- attention")).toEqual([
      [
        { span: 0, start: 16, end: 21 },
        { span: 1, start: 0, end: 9 },
      ],
    ]);
  });

  it("treats runs of whitespace as one space", () => {
    expect(hitRanges(["all  you\tneed"], "all you need")).toEqual([[{ span: 0, start: 0, end: 13 }]]);
  });

  it("is empty for a blank query or no hit", () => {
    expect(hitRanges(["text"], " ")).toEqual([]);
    expect(hitRanges(["text"], "zzz")).toEqual([]);
  });
});
