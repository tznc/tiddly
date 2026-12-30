import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

import { docsRender } from "../../../lib/api";
import { TREE_ROOT_TAG } from "../tiddly-tree/tree-core";
import { buildDocRequest, docChanged, docTitles, type DocWiki } from "./assemble";

const require = createRequire(import.meta.url);

type Tw = {
  browser?: boolean;
  boot: { argv: string[]; boot(done: () => void): void };
  modules: {
    define(title: string, moduleType: string, text: string): void;
    execute(title: string): { widget: { prototype: { widgetClasses?: object } } };
  };
  wiki: DocWiki & { addTiddler(fields: object): void };
};

const bootWiki = async (): Promise<Tw> => {
  vi.stubGlobal("window", undefined);
  const tw = require("tiddlywiki").TiddlyWiki() as Tw;
  tw.boot.argv = ["+plugins/tiddlywiki/markdown", "--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  vi.unstubAllGlobals();
  tw.browser = true;
  const { widgetClasses } = tw.modules.execute("$:/core/modules/widgets/widget.js").widget.prototype;
  for (const plugin of ["tiddly-tree", "tiddly-board"]) {
    const text = execFileSync(
      "node_modules/.bin/esbuild",
      [
        `src/wiki/plugins/${plugin}/index.tsx`,
        "--bundle",
        "--format=cjs",
        "--jsx=automatic",
        "--external:$:/core/modules/widgets/widget.js",
        "--log-level=error",
      ],
      { maxBuffer: 1e8 },
    ).toString();
    const title = `$:/test/${plugin}.js`;
    tw.wiki.addTiddler({ title });
    tw.modules.define(title, "library", text);
    Object.assign(widgetClasses!, tw.modules.execute(title));
  }
  return tw;
};

const card = (title: string, parent: string, order: number, text: string, type = "text/vnd.tiddlywiki") => ({
  title,
  text,
  type,
  "tree-root": "Thesis",
  "tree-parent": parent,
  "tree-order": String(order),
});

const LINEAR = [
  "Intro",
  "Opening argument",
  "First line second line",
  "- one - two",
  "Deepest card",
  "# Own heading",
  "**bold**",
  "Lost card",
  "$x^2$",
];

const exportedBlocks = async (wiki: DocWiki, title: string): Promise<string[]> => {
  const markdown = await docsRender(buildDocRequest(wiki, title), "markdown");
  return markdown
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .trim()
    .split(/\n{2,}/)
    .map((block) => block.replace(/\s+/g, " "));
};

/** Real TiddlyWiki, the real exporter and the built Trees widgets (esbuild's command: its JavaScript API does not load in jsdom). */
describe("exporting a tree", () => {
  const seed = async () => {
    const tw = await bootWiki();
    for (const tiddler of [
      { title: "Thesis", tags: [TREE_ROOT_TAG], type: "text/x-markdown", text: "Intro" },
      card("Thesis/Card 4", "Thesis", 3000, "$x^2$", "text/x-latex"),
      card("Thesis/Card 1", "Thesis", 1000, "Opening argument"),
      card('Thesis/"3"', "Thesis/Card 1", 2000, "# Own heading\n\n**bold**", "text/x-markdown"),
      card("Thesis/Card 2", "Thesis/Card 1", 1000, "First line\nsecond line\n\n* one\n* two"),
      card("Thesis/Card 6", "Thesis/Card 2", 1000, "Deepest card"),
      card("Thesis/Card 7", "Thesis/Card 2", 2000, ""),
      card("Thesis/Card 5", "Trashed card", 2000, "Lost card"),
      { ...card("Draft of 'Thesis/Card 1'", "Thesis", 1000, "Unsaved"), "draft.of": "Thesis/Card 1" },
      { ...card("Other/Card 1", "Other", 1000, "Another tree"), "tree-root": "Other" },
      { title: "Plan", text: 'Before\n\n<$tiddly-tree-board tiddler="Thesis"/>\n\nAfter' },
    ])
      tw.wiki.addTiddler(tiddler);
    return tw;
  };

  it("writes one linear document: each card, then its children, with no list, title or indentation", async () => {
    const { wiki } = await seed();
    expect(await exportedBlocks(wiki, "Thesis")).toEqual(LINEAR);
    const text = 'Intro\n\n<$tiddly-tree-board tiddler="Thesis"/>\n\nThe end';
    wiki.addTiddler({ title: "Thesis", tags: [TREE_ROOT_TAG], text });
    expect(await exportedBlocks(wiki, "Thesis")).toEqual([...LINEAR, "The end"]);
  });

  it("passes each card on in its own format", async () => {
    const { wiki } = await seed();
    const { sections } = buildDocRequest(wiki, "Thesis");
    expect(sections.map(({ title, format }) => [title, format])).toEqual(
      ["markdown", "html", "html", "html", "markdown", "html", "latex"].map((format) => [null, format]),
    );
  });

  it("writes the same document for a board on its own line in a note, in wikitext or Markdown", async () => {
    const { wiki } = await seed();
    const expected = ["Before", ...LINEAR.slice(1), "After"];
    expect(await exportedBlocks(wiki, "Plan")).toEqual(expected);
    wiki.addTiddler({
      title: "Plan",
      type: "text/x-markdown",
      text: "Before\n<$tiddly-tree-board tiddler='Thesis' />\nAfter",
    });
    expect(await exportedBlocks(wiki, "Plan")).toEqual(expected);
  });

  it("writes the cards in order for a board inside other markup", async () => {
    const { wiki } = await seed();
    wiki.addTiddler({ title: "Plan", text: '<div>\n\n<$tiddly-tree-board tiddler="Thesis"/>\n\n</div>' });
    wiki.addTiddler({
      title: "Boxed",
      text: "\\define tree() Thesis\n<div><$tiddly-tree-board tiddler=<<tree>>/></div>",
    });
    for (const title of ["Plan", "Boxed"]) {
      const text = (await exportedBlocks(wiki, title)).join(" ");
      expect(text).toMatch(/Opening argument.*First line.*Deepest card.*Own heading.*bold.*Lost card/);
    }
  });

  it.each([
    "<$tiddly-tree-board tiddler=<<currentTiddler>>/>",
    '<$tiddly-tree-board tiddler="Thesis" class="big"/>',
    '<div><$tiddly-tree-board tiddler="Thesis"/></div>',
  ])("writes the cards once when the tree's own text shows its board as %s", async (board) => {
    const { wiki } = await seed();
    wiki.addTiddler({ title: "Thesis", tags: [TREE_ROOT_TAG], text: `Intro\n\n${board}` });
    expect((await exportedBlocks(wiki, "Thesis")).filter((block) => LINEAR.includes(block))).toEqual(LINEAR);
  });

  it("writes the cards of each board whose line holds more than one quoted title", async () => {
    const { wiki } = await seed();
    const board = '<$tiddly-tree-board tiddler="Thesis"/>';
    for (const text of ['<$tiddly-tree-board tiddler="Thesis" class="big"/>', `${board} ${board}`]) {
      wiki.addTiddler({ title: "Plan", text });
      expect((await exportedBlocks(wiki, "Plan")).join(" ")).toMatch(/Opening argument.*Lost card/);
    }
  });

  it("writes each card once when cards show their own tree inside a sentence", async () => {
    const { wiki } = await seed();
    for (const order of [8000, 8001, 8002, 8003])
      wiki.addTiddler(card(`Thesis/${order}`, "Thesis", order, 'See <$tiddly-tree-board tiddler="Thesis"/>'));
    wiki.addTiddler({ title: "Plan", text: '<div><$tiddly-tree-board tiddler="Thesis"/></div>' });
    for (const title of ["Thesis", "Plan"])
      expect((await exportedBlocks(wiki, title)).join(" ").match(/Opening argument/g)).toHaveLength(1);
  });

  it("writes a kanban board that the tree's own text or one of its cards shows, both in Markdown", async () => {
    const { wiki } = await seed();
    const type = "text/x-markdown";
    const text = 'Plan:\n\n<$tiddly-board tiddler="Sprint"/>';
    wiki.addTiddler({ title: "Sprint", type, text: "# To do\n\n- [Order wood](<#Order wood>)\n\n# Done" });
    wiki.addTiddler({ title: "Thesis", tags: [TREE_ROOT_TAG], type, text });
    wiki.addTiddler({ title: "Later", type, text: "# Paint\n\n- [Buy brushes](<#Buy brushes>)" });
    wiki.addTiddler(card("Thesis/Card 1", "Thesis", 1000, text.replace("Sprint", "Later"), type));
    const plan = ["Plan:", "### To do", "- Order wood", "### Done", "Plan:", "### Paint", "- Buy brushes"];
    const cards = LINEAR.slice(2);
    expect(await exportedBlocks(wiki, "Thesis")).toEqual([...plan, ...cards]);
    wiki.addTiddler({ title: "Plan", type, text: `${text}\n\n<$tiddly-tree-board tiddler="Thesis"/>\n\nAfter` });
    expect(await exportedBlocks(wiki, "Plan")).toEqual([...plan, ...cards, "After"]);
  });

  it("names the loop when a card shows its own tree", async () => {
    const { wiki } = await seed();
    wiki.addTiddler(card("Thesis/Card 1", "Thesis", 1000, '<$tiddly-tree-board tiddler="Thesis"/>'));
    expect(() => buildDocRequest(wiki, "Thesis")).toThrow("Circular transclusion: Thesis → Thesis/Card 1 → Thesis");
  });

  it("redraws a preview when a card, or a note that a card shows, changes or is added", async () => {
    const { wiki } = await seed();
    wiki.addTiddler({ title: "Quote", text: "Quoted" });
    wiki.addTiddler(card("Thesis/Card 8", "Thesis", 8000, "{{Quote}}"));
    for (const note of ["Thesis", "Plan"]) {
      const deps = docTitles(wiki, note);
      wiki.addTiddler(card("Thesis/Card 9", "Thesis", 9000, "New"));
      for (const changed of ["Thesis/Card 2", "Thesis/Card 9", "Quote"])
        expect(docChanged(wiki, deps, { [changed]: {} })).toBe(true);
      expect(docChanged(wiki, deps, { Elsewhere: {} })).toBe(false);
    }
  });
});

describe("the note view of a tree", () => {
  type View = { render(parent: unknown, next: null): void; refresh(changes: Record<string, object>): boolean };
  type ViewWiki = DocWiki & {
    addTiddler(fields: object): void;
    makeTranscludeWidget(title: string, options: object): View;
  };

  const show = async (text: string, template?: string) => {
    const tw = await bootWiki();
    const wiki = tw.wiki as ViewWiki;
    const file = readFileSync("src/wiki/template/tiddlers/$__plugins_tiddly-tree_ui_ViewTemplateBody.tid", "utf8");
    wiki.addTiddler({ title: "Template", text: template ?? file.slice(file.indexOf("\n\n")) });
    wiki.addTiddler({ title: "$:/plugins/tiddly-editor/ViewTemplateBody", text: "EDITOR" });
    wiki.addTiddler({ title: "Thesis", tags: [TREE_ROOT_TAG], text });
    wiki.addTiddler(card("Thesis/Card 1", "Thesis", 1000, "Opening argument"));
    const { fakeDocument } = tw as unknown as { fakeDocument: { createElement(tag: string): { textContent: string } } };
    const page = fakeDocument.createElement("div");
    const view = wiki.makeTranscludeWidget("Template", {
      document: fakeDocument,
      variables: { currentTiddler: "Thesis" },
    });
    view.render(page, null);
    const write = (next: string) => {
      wiki.addTiddler({ title: "Thesis", tags: [TREE_ROOT_TAG], text: next });
      view.refresh({ Thesis: { modified: true } });
    };
    return { page, write, hasEditor: () => page.textContent.includes("EDITOR") };
  };

  it("keeps the editor of the tree's text when the text is cleared", async () => {
    const { write, hasEditor } = await show("My plan");
    expect(hasEditor()).toBe(true);
    write("");
    expect(hasEditor()).toBe(true);
  });

  it("shows no editor for a tree without text, until it gets some", async () => {
    const { write, hasEditor } = await show(" ");
    expect(hasEditor()).toBe(false);
    write("Typed elsewhere");
    expect(hasEditor()).toBe(true);
  });

  it("shows the board of the current note when the board names no tree", async () => {
    const { page } = await show("", "<$tiddly-tree-board/>");
    expect(page.textContent).toContain("Opening argument");
  });
});
