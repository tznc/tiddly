import { describe, expect, it } from "vitest";

import { CANVAS_TAG, parseLayout, readCanvasLinks } from "./canvas-core";
import { importJsonCanvas } from "./json-canvas-import";

const canvasFile = (nodes: unknown[], edges: unknown[] = []): string => JSON.stringify({ nodes, edges });

const fileNode = (id: string, file: string, x = 0, y = 0) => ({ id, type: "file", file, x, y, width: 250, height: 60 });

const noWiki = { getText: async (): Promise<string | undefined> => undefined };

describe("importJsonCanvas", () => {
  it("creates a canvas tiddler placing file nodes by note name", async () => {
    const result = await importJsonCanvas(
      canvasFile([fileNode("a", "Notes/Sleep spindles.md", 10, -20), fileNode("b", "Walker 2017.md", 300, 0)]),
      "Thesis map",
      noWiki,
    );
    expect(result.canvas).toMatchObject({ title: "Thesis map", tags: CANVAS_TAG, type: "application/json" });
    expect(parseLayout(result.canvas.text)).toEqual({
      "Sleep spindles": { x: 10, y: -20 },
      "Walker 2017": { x: 300, y: 0 },
    });
    expect(result.tiddlers).toEqual([]);
  });

  it("turns text nodes into new markdown tiddlers titled by their first line", async () => {
    const result = await importJsonCanvas(
      canvasFile([
        { id: "t1", type: "text", text: "# Do naps count?\nCheck Mednick 2003.", x: 5, y: 6, width: 200, height: 80 },
        { id: "t2", type: "text", text: "Do naps count?", x: 50, y: 60, width: 200, height: 80 },
      ]),
      "Map",
      noWiki,
    );
    expect(result.tiddlers).toEqual([
      { title: "Do naps count?", type: "text/x-markdown", text: "# Do naps count?\nCheck Mednick 2003." },
      { title: "Do naps count? (2)", type: "text/x-markdown", text: "Do naps count?" },
    ]);
    expect(Object.keys(parseLayout(result.canvas.text) ?? {})).toEqual(["Do naps count?", "Do naps count? (2)"]);
  });

  it("does not reuse the title of an existing tiddler for a text node", async () => {
    const wiki = { getText: async (title: string) => (title === "Idea" ? "old" : undefined) };
    const result = await importJsonCanvas(
      canvasFile([{ id: "t", type: "text", text: "Idea", x: 0, y: 0 }]),
      "Map",
      wiki,
    );
    expect(result.tiddlers.map((t) => t.title)).toEqual(["Idea (2)"]);
  });

  it("turns link nodes into tiddlers titled by their URL", async () => {
    const result = await importJsonCanvas(
      canvasFile([{ id: "l", type: "link", url: "https://example.com/paper", x: 0, y: 0 }]),
      "Map",
      noWiki,
    );
    expect(result.tiddlers).toEqual([{ title: "https://example.com/paper", text: "https://example.com/paper" }]);
  });

  it("writes edges as canvas links into the source tiddler", async () => {
    const wiki = { getText: async (title: string) => (title === "A" ? "Body of A." : undefined) };
    const result = await importJsonCanvas(
      canvasFile(
        [fileNode("a", "A.md"), fileNode("b", "B.md"), { id: "t", type: "text", text: "C", x: 0, y: 0 }],
        [
          { id: "e1", fromNode: "a", toNode: "b", label: "supports" },
          { id: "e2", fromNode: "t", toNode: "a" },
        ],
      ),
      "Map",
      wiki,
    );
    const a = result.tiddlers.find((t) => t.title === "A");
    expect(a?.text.startsWith("Body of A.")).toBe(true);
    expect(readCanvasLinks(a?.text ?? "", "Map")).toEqual(["B"]);
    const c = result.tiddlers.find((t) => t.title === "C");
    expect(readCanvasLinks(c?.text ?? "", "Map")).toEqual(["A"]);
  });

  it("skips groups, and edges from notes that are not in the wiki", async () => {
    const result = await importJsonCanvas(
      canvasFile(
        [fileNode("a", "A.md"), fileNode("b", "B.md"), { id: "g", type: "group", label: "Lit", x: 0, y: 0 }],
        [
          { id: "e1", fromNode: "a", toNode: "b" },
          { id: "e2", fromNode: "g", toNode: "a" },
        ],
      ),
      "Map",
      noWiki,
    );
    expect(result.tiddlers).toEqual([]);
    expect(result.skipped).toEqual({ nodes: 0, groups: 1, edges: 2 });
  });

  it("skips cards that would become system tiddlers or add header lines to a .tid file", async () => {
    const result = await importJsonCanvas(
      canvasFile(
        [
          { id: "l", type: "link", url: "$:/core/ui/PageTemplate", x: 0, y: 0 },
          { id: "t", type: "text", text: "# $:/SiteTitle\nnot a note", x: 0, y: 0 },
          { id: "n", type: "link", url: "x\ntitle: $:/core/ui/PageTemplate", x: 0, y: 0 },
          fileNode("a", "A.md"),
        ],
        [{ id: "e", fromNode: "a", toNode: "l" }],
      ),
      "Map",
      noWiki,
    );
    expect(result.tiddlers).toEqual([]);
    expect(Object.keys(parseLayout(result.canvas.text))).toEqual(["A"]);
    expect(result.skipped).toEqual({ nodes: 3, groups: 0, edges: 1 });
  });

  it("never gives a new card the canvas title", async () => {
    const result = await importJsonCanvas(
      canvasFile([
        { id: "t", type: "text", text: "# Plan\nfirst card", x: 0, y: 0 },
        { id: "l", type: "link", url: "Plan", x: 9, y: 9 },
      ]),
      "Plan",
      noWiki,
    );
    expect(result.tiddlers.map((t) => t.title)).toEqual(["Plan (2)", "Plan (3)"]);
    expect(Object.keys(parseLayout(result.canvas.text))).toEqual(["Plan (2)", "Plan (3)"]);
  });

  it("rejects files that are not JSON Canvas", async () => {
    await expect(importJsonCanvas("nope", "Map", noWiki)).rejects.toThrow(/not a JSON Canvas/i);
    await expect(importJsonCanvas('{"edges":[]}', "Map", noWiki)).rejects.toThrow(/not a JSON Canvas/i);
  });
});
