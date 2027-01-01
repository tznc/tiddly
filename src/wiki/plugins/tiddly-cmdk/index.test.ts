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

describe("tiddly-cmdk entries between openings", () => {
  it("reads a note again only after it changed", async () => {
    const { buildSearchEntries, matchingEntries } = await import("./search-entries");
    let reads = 0;
    const tiddler = (text: string) => ({
      fields: {
        get text() {
          reads++;
          return text;
        },
      },
    });
    let note = tiddler("Plum");
    const wiki = { filterTiddlers: () => ["Fruit"], getTiddler: () => note };
    const first = buildSearchEntries(wiki);
    expect(matchingEntries(first, "plum")).toEqual(first);
    expect(buildSearchEntries(wiki)[0]).toBe(first[0]);
    expect(reads).toBe(1);
    note = tiddler("Quince");
    expect(matchingEntries(buildSearchEntries(wiki), "quince")).toHaveLength(1);
    expect(reads).toBe(2);
  });

  it("lists the last changed notes as TiddlyWiki sorts them", async () => {
    const { recentTitles } = await import("./search-entries");
    const days = [1, 3, 2, 3, 1, 4, 2, 3];
    const wiki = {
      filterTiddlers: () => days.map((_, at) => `Note ${at}`),
      getTiddler: (title: string) => ({ fields: { modified: new Date(2026, 0, days[+title.slice(5)]) } }),
    };
    expect(recentTitles(wiki)).toEqual(["Note 5", "Note 1", "Note 3", "Note 7", "Note 2"]);
  });
});
