import { describe, expect, it } from "vitest";

import { CANVAS_TAG, parseLayout, readCanvasLinks } from "./canvas-core";
import { importJsonCanvas } from "./json-canvas-import";

const canvasFile = (nodes: unknown[], edges: unknown[] = []): string => JSON.stringify({ nodes, edges });

const fileNode = (id: string, file: string, x = 0, y = 0) => ({ id, type: "file", file, x, y, width: 250, height: 60 });

const noWiki = {
  getText: async (): Promise<string | undefined> => undefined,
  getType: async (): Promise<string | undefined> => undefined,
};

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

  it.each([
    ["**Goals** for _Q1_", "Goals for Q1"],
    ["- [ ] Call the `printer`", "Call the printer"],
    ["> - [x] ==Send== it", "Send it"],
    ["> [!tip]- Read [the spec](https://example.com/spec)", "Read the spec"],
    ["> [!note]\n> Naps count", "Naps count"],
    ["![[Plan 2027|The plan]] and [[Budget]]", "The plan and Budget"],
    ["---\n\n#  \n## Later", "Later"],
    ["**\n> [!note]", "Untitled"],
    ["#idea if a==b and c==d", "#idea if a==b and c==d"],
    ["**$:/SiteTitle**", undefined],
    [`[Spec](https://example.com/${"q".repeat(600)})`, "Spec"],
    ["![[photo.png|300]]", "photo.png"],
    ["![photo|300x200](a.png)", "photo"],
    ["`Vec<String>` and `__init__.py`", "Vec<String> and __init__.py"],
    ["- [x]\nSent", "Sent"],
    [`${"x".repeat(59)}\u{1F600}tail`, `${"x".repeat(59)}\u{1F600}`],
    ["[x](<my file.md>)", "x"],
    ["%%private\nnote%%\nReal", "Real"],
    ["`%%time` vs `%%timeit`", "%%time vs %%timeit"],
  ])("titles a text card %j without its Markdown marks", async (text, title) => {
    const result = await importJsonCanvas(canvasFile([{ type: "text", text }]), "Map", noWiki);
    expect(result.tiddlers).toEqual(title ? [{ title, type: "text/x-markdown", text }] : []);
  });

  it("looks for a title only near the start of a text card, so a large card cannot block the window", async () => {
    const text = `${`${"{".repeat(10_000)}\n`.repeat(100)}Too late`;
    const result = await importJsonCanvas(canvasFile([{ type: "text", text }]), "Map", noWiki);
    expect(result.tiddlers.map((t) => t.title)).toEqual(["Untitled"]);
  });

  it.each(["[[Budget]]", "**Budget**", "Budget"])(
    "keeps a text card %j apart from the file card Budget",
    async (text) => {
      const nodes = [{ id: "t", type: "text", text }, fileNode("f", "Budget.md", 300)];
      const result = await importJsonCanvas(canvasFile(nodes, [{ fromNode: "t", toNode: "f" }]), "Money", noWiki);
      expect(Object.keys(parseLayout(result.canvas.text) ?? {})).toEqual(["Budget (2)", "Budget"]);
      expect(readCanvasLinks(result.tiddlers[0].text, "Money")).toEqual(["Budget"]);
    },
  );

  it("does not reuse the title of an existing tiddler for a text node", async () => {
    const wiki = { ...noWiki, getText: async (title: string) => (title === "Idea" ? "old" : undefined) };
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
    const wiki = { ...noWiki, getText: async (title: string) => (title === "A" ? "Body of A." : undefined) };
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

  it("writes the edges of a Markdown note as Markdown links", async () => {
    const wiki = {
      getText: async (title: string) => (title === "A" ? "Body of A." : undefined),
      getType: async (title: string) => (title === "A" ? "text/x-markdown" : undefined),
    };
    const result = await importJsonCanvas(
      canvasFile(
        [
          fileNode("a", "A.md"),
          fileNode("b", "B.md"),
          fileNode("c", "C.md"),
          { id: "t", type: "text", text: "T", x: 0, y: 0 },
        ],
        [
          { id: "e1", fromNode: "a", toNode: "b" },
          { id: "e2", fromNode: "a", toNode: "c" },
          { id: "e3", fromNode: "t", toNode: "b" },
        ],
      ),
      "Map",
      wiki,
    );
    const textOf = (title: string) => result.tiddlers.find((t) => t.title === title)?.text;
    expect(textOf("A")).toBe("Body of A.\n\nCanvas links (Map): [B](<#B>) [C](<#C>)");
    expect(textOf("T")).toBe("T\n\nCanvas links (Map): [B](<#B>)");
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

  it("skips cards that would become system tiddlers, also behind white space the editor trims", async () => {
    const result = await importJsonCanvas(
      canvasFile(
        [
          { id: "l", type: "link", url: "$:/core/ui/PageTemplate", x: 0, y: 0 },
          { id: "t", type: "text", text: "# $:/SiteTitle\nnot a note", x: 0, y: 0 },
          ...[" ", "\t", "\u00a0", "\ufeff", "\n"].map((space) => ({ type: "link", url: `${space}$:/SiteTitle` })),
          fileNode("a", "A.md"),
        ],
        [{ id: "e", fromNode: "a", toNode: "l" }],
      ),
      "Map",
      noWiki,
    );
    expect(result.tiddlers).toEqual([]);
    expect(Object.keys(parseLayout(result.canvas.text) ?? {})).toEqual(["A"]);
    expect(result.skipped).toEqual({ nodes: 7, groups: 0, edges: 1 });
  });

  it("cuts every title at its first line break and trims it", async () => {
    const result = await importJsonCanvas(
      canvasFile([
        { type: "link", url: " x \ntitle: $:/SiteTitle" },
        { type: "text", text: "Two\rtags: $:/tags/Stylesheet" },
        fileNode("a", "Notes/ A.md\r\ntags: x"),
      ]),
      "Map",
      noWiki,
    );
    expect(result.tiddlers.map((t) => t.title)).toEqual(["x", "Two"]);
    expect(result.tiddlers[0].text).toBe("x");
    expect(Object.keys(parseLayout(result.canvas.text) ?? {})).toEqual(["x", "Two", "A"]);
  });

  it("never gives a new card the canvas title", async () => {
    const result = await importJsonCanvas(
      canvasFile([
        { id: "t", type: "text", text: "# Plan\nfirst card", x: 0, y: 0 },
        { id: "l", type: "link", url: "Plan", x: 9, y: 9 },
        { type: "link", url: " Plan\u00a0" },
        fileNode("f", "Plan .md"),
      ]),
      "Plan",
      noWiki,
    );
    expect(result.tiddlers.map((t) => t.title)).toEqual(["Plan (2)", "Plan (3)", "Plan (4)"]);
    const cards = Object.keys(parseLayout(result.canvas.text) ?? {});
    expect(cards).toEqual(["Plan (2)", "Plan (3)", "Plan (4)", "Plan (5)"]);
  });

  it("skips edges from drawings, and edges to titles that a link cannot hold", async () => {
    const wiki = {
      getText: async (title: string) => ({ Sketch: "{}", A: "Body of A." })[title],
      getType: async (title: string) => (title === "Sketch" ? "application/vnd.excalidraw+json" : undefined),
    };
    const result = await importJsonCanvas(
      canvasFile(
        [
          fileNode("s", "Sketch"),
          fileNode("a", "A.md"),
          { id: "l", type: "link", url: "u]]<$button>x</$button>", x: 0, y: 0 },
        ],
        [
          { id: "e1", fromNode: "s", toNode: "a" },
          { id: "e2", fromNode: "a", toNode: "l" },
        ],
      ),
      "Map",
      wiki,
    );
    expect(result.tiddlers.map((t) => t.title)).toEqual(["u]]<$button>x</$button>"]);
    expect(result.skipped.edges).toBe(2);
  });

  it("rejects files that are not JSON Canvas", async () => {
    await expect(importJsonCanvas("nope", "Map", noWiki)).rejects.toThrow(/not a JSON Canvas/i);
    await expect(importJsonCanvas('{"edges":[]}', "Map", noWiki)).rejects.toThrow(/not a JSON Canvas/i);
  });
});
