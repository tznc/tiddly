import { describe, expect, it } from "vitest";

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
      { title: "Arch", text: "Hippocampus" },
      { title: "Note", text: "a rectangle in prose" },
    ]);
  });
});
