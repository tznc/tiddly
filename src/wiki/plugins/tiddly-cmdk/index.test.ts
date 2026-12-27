import { describe, expect, it } from "vitest";
import cases from "./search-match.cases.json";

describe("tiddly-cmdk search entries", () => {
  it("searches drawings by their labels, not their scene JSON", async () => {
    const { buildSearchEntries } = await import("./search-entries");
    const scene = JSON.stringify({
      elements: [
        { id: "t", type: "rectangle" },
        { id: "l", type: "text", text: "Hippocampus" },
      ],
    });
    const tiddlers: Record<string, Record<string, unknown>> = {
      Arch: { type: "application/vnd.excalidraw+json", text: scene },
      Note: { text: "a rectangle in prose" },
    };
    const wiki = {
      filterTiddlers: () => Object.keys(tiddlers),
      getTiddler: (title: string) => ({ fields: tiddlers[title] }),
    };
    expect(buildSearchEntries(wiki)).toEqual([
      { title: "Arch", tags: [], text: "Hippocampus" },
      { title: "Note", tags: [], text: "a rectangle in prose" },
    ]);
  });
});

describe("tiddly-cmdk word match", () => {
  it.each(cases)("ranks $query against $title $tags as $rank", async ({ query, rank, ...note }) => {
    const { matchRank } = await import("./search-entries");
    expect(matchRank(query, note)).toBe(rank);
  });

  it("keeps a note's own tags, not system tags", async () => {
    const { buildSearchEntries } = await import("./search-entries");
    const wiki = {
      filterTiddlers: () => ["Hello"],
      getTiddler: () => ({ fields: { tags: ["spice", "$:/tags/Macro"] } }),
    };
    expect(buildSearchEntries(wiki)[0].tags).toEqual(["spice"]);
  });
});
