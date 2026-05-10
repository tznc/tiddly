import { describe, expect, it } from "vitest";

import { computeHomeRiver, HOME_TITLE } from "../src/wiki/template-src/shell-home";

describe("computeHomeRiver", () => {
  it("returns Home first and up to 10 most recently modified user tiddlers", () => {
    const candidates = Array.from({ length: 12 }, (_, index) => ({
      title: `Note${index + 1}`,
      modified: `2026010100000${String(index).padStart(2, "0")}`,
    }));
    const river = computeHomeRiver(candidates, new Set());
    expect(river[0]).toBe(HOME_TITLE);
    expect(river).toHaveLength(11);
    expect(river[1]).toBe("Note12");
    expect(river[10]).toBe("Note3");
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

    const river = computeHomeRiver(candidates, new Set(["Trashed Note"]));
    expect(river).toEqual([HOME_TITLE, "Keep Me"]);
  });

  it("falls back to created timestamp and then title for stable ordering", () => {
    const candidates = [
      { title: "Zulu", modified: "", created: "20260102000000000" },
      { title: "Alpha", modified: "", created: "20260102000000000" },
      { title: "Beta", modified: "", created: "20260103000000000" },
    ];

    const river = computeHomeRiver(candidates, new Set());
    expect(river).toEqual([HOME_TITLE, "Beta", "Alpha", "Zulu"]);
  });
});
