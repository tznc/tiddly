import { describe, expect, it } from "vitest";

import { computeHomeSections, HOME_TITLE, MAX_HOME_RECENTS } from "../src/wiki/template-src/shell-home";

describe("computeHomeSections", () => {
  it("returns up to 10 most recently modified user tiddlers in the recent section", () => {
    const candidates = Array.from({ length: 12 }, (_, index) => ({
      title: `Note${index + 1}`,
      modified: `2026010100000${String(index).padStart(2, "0")}`,
    }));
    const { pinned, recent } = computeHomeSections(candidates, new Set());
    expect(pinned).toEqual([]);
    expect(recent).toHaveLength(MAX_HOME_RECENTS);
    expect(recent[0]).toBe("Note12");
    expect(recent[9]).toBe("Note3");
  });

  it("excludes system, drafts, trash artifacts, trashed titles, and Home itself", () => {
    const candidates = [
      { title: HOME_TITLE, modified: "20260102000000000" },
      { title: "$:/SiteTitle", modified: "20260102000000000" },
      { title: "$:/plugins/tiddly-trash/ui/TrashView", modified: "20260102000000000" },
      { title: "$:/TiddlyTrash", modified: "20260102000000000" },
      { title: "Draft A", modified: "20260102000000000", draftOf: "Real A" },
      { title: "Trashed Note", modified: "20260102000000000" },
      { title: "Keep Me", modified: "20260103000000000" },
    ];

    const { pinned, recent } = computeHomeSections(candidates, new Set(["Trashed Note"]));
    expect(pinned).toEqual([]);
    expect(recent).toEqual(["Keep Me"]);
  });

  it("falls back to created timestamp and then title for stable ordering", () => {
    const candidates = [
      { title: "Zulu", modified: "", created: "20260102000000000" },
      { title: "Alpha", modified: "", created: "20260102000000000" },
      { title: "Beta", modified: "", created: "20260103000000000" },
    ];

    const { recent } = computeHomeSections(candidates, new Set());
    expect(recent).toEqual(["Beta", "Alpha", "Zulu"]);
  });

  it("puts pinned notes in the pinned section, most-recent first, separate from recent", () => {
    const candidates = [
      { title: "Unpinned New", modified: "20260105000000000" },
      { title: "Pinned Old", modified: "20260101000000000", pinned: "yes" },
      { title: "Pinned New", modified: "20260104000000000", pinned: "yes" },
      { title: "Unpinned Old", modified: "20260102000000000" },
    ];

    const { pinned, recent } = computeHomeSections(candidates, new Set());
    expect(pinned).toEqual(["Pinned New", "Pinned Old"]);
    expect(recent).toEqual(["Unpinned New", "Unpinned Old"]);
  });

  it("does not count pinned notes against the recent section's cap", () => {
    const pinnedCandidates = Array.from({ length: 3 }, (_, index) => ({
      title: `Pinned${index + 1}`,
      modified: `2026010100000${index}`,
      pinned: "yes",
    }));
    const recentCandidates = Array.from({ length: 12 }, (_, index) => ({
      title: `Note${index + 1}`,
      modified: `2026020100000${String(index).padStart(2, "0")}`,
    }));

    const { pinned, recent } = computeHomeSections([...pinnedCandidates, ...recentCandidates], new Set());
    expect(pinned).toHaveLength(3);
    expect(recent).toHaveLength(MAX_HOME_RECENTS);
  });
});
