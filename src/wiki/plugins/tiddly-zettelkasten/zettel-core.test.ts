import { describe, expect, it } from "vitest";

import {
  DEFAULT_ZETTEL_TYPE,
  formatZettelTimestamp,
  generateZettelId,
  groupZettelsByType,
  isZettelFields,
  listZettelTitles,
  nextZettelType,
  normalizeZettelType,
  pickRandomZettelTitle,
  uniqueZettelTitle,
  withZettelTag,
  ZETTEL_TAG,
} from "./zettel-core";

describe("zettel-core", () => {
  it("normalizeZettelType accepts known types, case-insensitively", () => {
    expect(normalizeZettelType("Fleeting")).toBe("fleeting");
    expect(normalizeZettelType("literature")).toBe("literature");
    expect(normalizeZettelType("permanent")).toBe("permanent");
    expect(normalizeZettelType("draft")).toBeUndefined();
    expect(normalizeZettelType(undefined)).toBeUndefined();
  });

  it("nextZettelType cycles fleeting -> literature -> permanent -> fleeting", () => {
    expect(nextZettelType(undefined)).toBe("literature");
    expect(nextZettelType("fleeting")).toBe("literature");
    expect(nextZettelType("literature")).toBe("permanent");
    expect(nextZettelType("permanent")).toBe("fleeting");
    expect(nextZettelType("bogus")).toBe("literature");
  });

  it("isZettelFields detects the Zettel tag or a zettel-id field", () => {
    expect(isZettelFields({})).toBe(false);
    expect(isZettelFields({ tags: "Zettel" })).toBe(true);
    expect(isZettelFields({ tags: "foo [[Zettel]] bar" })).toBe(true);
    expect(isZettelFields({ "zettel-id": "20260101000000000" })).toBe(true);
    expect(isZettelFields({ tags: "other" })).toBe(false);
  });

  it("withZettelTag merges the Zettel tag without duplicating", () => {
    expect(withZettelTag(undefined)).toBe(ZETTEL_TAG);
    expect(withZettelTag("foo")).toBe(`foo ${ZETTEL_TAG}`);
    expect(withZettelTag("foo Zettel")).toBe(`foo ${ZETTEL_TAG}`);
  });

  it("formatZettelTimestamp is a compact 17-digit TW-style timestamp", () => {
    const stamp = formatZettelTimestamp(new Date(2026, 0, 2, 14, 30, 5, 7));
    expect(stamp).toBe("20260102143005007");
  });

  it("generateZettelId dedupes against existing ids", () => {
    const date = new Date(2026, 0, 2, 14, 30, 5, 7);
    const base = formatZettelTimestamp(date);
    expect(generateZettelId(date, new Set())).toBe(base);
    expect(generateZettelId(date, new Set([base]))).toBe(`${base}-2`);
    expect(generateZettelId(date, new Set([base, `${base}-2`]))).toBe(`${base}-3`);
  });

  it("uniqueZettelTitle avoids collisions with numeric suffixes", () => {
    const existing = new Set(["New Zettel", "New Zettel 2"]);
    expect(uniqueZettelTitle("New Zettel", new Set())).toBe("New Zettel");
    expect(uniqueZettelTitle("New Zettel", existing)).toBe("New Zettel 3");
  });

  it("listZettelTitles sorts by created/modified desc, falling back to title", () => {
    const wiki = {
      filterTiddlers: () => ["B", "A", "C"],
      getTiddler: (title: string) => {
        const fields: Record<string, Record<string, string>> = {
          A: { created: "20260101000000000" },
          B: { created: "20260103000000000" },
          C: { created: "20260101000000000" },
        };
        return { fields: fields[title] ?? {} };
      },
    };
    expect(listZettelTitles(wiki)).toEqual(["B", "A", "C"]);
  });

  it("groupZettelsByType buckets by normalized zettel-type", () => {
    const fields: Record<string, Record<string, unknown>> = {
      F1: { "zettel-type": "fleeting" },
      L1: { "zettel-type": "literature" },
      P1: { "zettel-type": "permanent" },
      U1: {},
    };
    const groups = groupZettelsByType(["F1", "L1", "P1", "U1"], (title) => fields[title]);
    expect(groups.fleeting).toEqual(["F1"]);
    expect(groups.literature).toEqual(["L1"]);
    expect(groups.permanent).toEqual(["P1"]);
    expect(groups.untyped).toEqual(["U1"]);
  });

  it("pickRandomZettelTitle avoids the excluded title when alternatives exist", () => {
    expect(pickRandomZettelTitle(["A", "B", "C"], "A", () => 0)).toBe("B");
    expect(pickRandomZettelTitle(["A"], "A", () => 0)).toBe("A");
    expect(pickRandomZettelTitle([], "A", () => 0)).toBeUndefined();
  });

  it("DEFAULT_ZETTEL_TYPE is fleeting", () => {
    expect(DEFAULT_ZETTEL_TYPE).toBe("fleeting");
  });
});
