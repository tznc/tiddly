import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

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
  const text = execFileSync(
    "node_modules/.bin/esbuild",
    [
      "src/wiki/plugins/tiddly-tree/index.tsx",
      "--bundle",
      "--format=cjs",
      "--jsx=automatic",
      "--external:$:/core/modules/widgets/widget.js",
      "--log-level=error",
    ],
    { maxBuffer: 1e8 },
  ).toString();
  const title = "$:/test/tree.js";
  tw.wiki.addTiddler({ title });
  tw.modules.define(title, "library", text);
  tw.browser = true;
  Object.assign(
    tw.modules.execute("$:/core/modules/widgets/widget.js").widget.prototype.widgetClasses!,
    tw.modules.execute(title),
  );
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

const outline = (list: Element): unknown[] =>
  [...list.children].map((item) => {
    const sub = item.querySelector(":scope > ul");
    const own = [...item.childNodes]
      .filter((node) => node !== sub)
      .map((node) => node.textContent?.trim().replace(/\s+/g, " "))
      .filter(Boolean)
      .join(" | ");
    return sub ? [own, outline(sub)] : own;
  });

const parse = (html: string): Document => new DOMParser().parseFromString(html, "text/html");

const EXPECTED = [["Opening argument", [["First line second line", ["one", "two"]], "bold"]], "Lost card", "$x^2$"];

/** Real TiddlyWiki and the built Trees widgets (esbuild's command: its JavaScript API does not load in jsdom). */
describe("exporting a tree", () => {
  const seed = async () => {
    const tw = await bootWiki();
    for (const tiddler of [
      { title: "Thesis", tags: [TREE_ROOT_TAG], type: "text/x-markdown", text: "Intro" },
      card("Thesis/Card 4", "Thesis", 3000, "$x^2$", "text/x-latex"),
      card("Thesis/Card 1", "Thesis", 1000, "Opening argument"),
      card('Thesis/"3"', "Thesis/Card 1", 2000, "**bold**", "text/x-markdown"),
      card("Thesis/Card 2", "Thesis/Card 1", 1000, "First line\nsecond line\n\n* one\n* two"),
      card("Thesis/Card 5", "Trashed card", 2000, "Lost card"),
    ])
      tw.wiki.addTiddler(tiddler);
    return tw;
  };

  it("writes the note's text, then its cards as one nested list, each read in its own format", async () => {
    const { wiki } = await seed();
    const { sections } = buildDocRequest(wiki, "Thesis");
    expect(sections).toHaveLength(2);
    expect(sections[0]).toMatchObject({ format: "markdown", source: "Intro" });
    const { body } = parse(sections[1].source);
    expect(outline(body.querySelector(":scope > ul")!)).toEqual(EXPECTED);
    expect(body.querySelector("strong")?.textContent).toBe("bold");
    expect(body.querySelector("div")).toBeNull();
    expect(docTitles(wiki, "Thesis")).toContain("Thesis/Card 2");
  });

  it("redraws a preview for a card added after it was opened", async () => {
    const { wiki } = await seed();
    const deps = docTitles(wiki, "Thesis");
    wiki.addTiddler(card("Thesis/Card 9", "Thesis", 9000, "New"));
    expect(docChanged(wiki, deps, { "Thesis/Card 9": {} })).toBe(true);
    expect(docChanged(wiki, deps, { Elsewhere: {} })).toBe(false);
  });

  it("writes the same list for a board embedded in another note", async () => {
    const { wiki } = await seed();
    wiki.addTiddler({ title: "Plan", text: 'Before\n\n<$tiddly-tree-board tiddler="Thesis"/>\n\nAfter' });
    const { body } = parse(buildDocRequest(wiki, "Plan").sections[0].source);
    expect(outline(body.querySelector("ul")!)).toEqual(EXPECTED);
    expect(body.textContent).toMatch(/Before[\s\S]*Opening argument[\s\S]*After/);
  });
});
