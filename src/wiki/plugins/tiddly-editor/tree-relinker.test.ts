import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { parseStore, serializeStore, TRASH_STORE_TITLE, upsertItem } from "../tiddly-trash/trash-core";

interface Tw {
  boot: { argv: string[]; boot(done: () => void): void };
  fakeDocument: { createElement(tag: string): unknown };
  wiki: {
    addTiddler(fields: Record<string, unknown>): void;
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerText(title: string): string;
    parseText(type: string, text: string): unknown;
    makeWidget(
      tree: unknown,
      options: Record<string, unknown>,
    ): {
      render(parent: unknown, next: null): void;
      children: Widget[];
    };
  };
}

interface Widget {
  handleSaveTiddlerEvent?(event: { param: string; event: { view: object } }): void;
  children: Widget[];
}

let tw: Tw;
let relink: (wiki: Tw["wiki"], from: string, to: string) => void;

beforeAll(async () => {
  tw = createRequire(import.meta.url)("tiddlywiki").TiddlyWiki() as Tw;
  tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  vi.stubGlobal("$tw", tw);
  ({ relink } = (await import("./tree-relinker")) as unknown as { relink: typeof relink });
});
afterAll(() => vi.unstubAllGlobals());

const tree = (root: string) => {
  tw.wiki.addTiddler({ title: root, tags: "$:/tags/Tree" });
  tw.wiki.addTiddler({ title: `${root}/1`, "tree-root": root, "tree-parent": root });
  tw.wiki.addTiddler({ title: `${root}/1.1`, "tree-root": root, "tree-parent": `${root}/1` });
};
const pointers = (title: string) => {
  const fields = tw.wiki.getTiddler(title)?.fields;
  return [fields?.["tree-root"], fields?.["tree-parent"]];
};

/** @vitest-environment node (boots real TiddlyWiki) */
describe("tree cards of a renamed note", () => {
  it("keeps a tree's cards when Edit saves it under a new title, without 'relink tags and lists'", () => {
    tree("Thesis");
    tw.wiki.addTiddler({ title: "Draft", "draft.of": "Thesis", "draft.title": "Dissertation" });
    const navigator = tw.wiki.makeWidget(tw.wiki.parseText("text/vnd.tiddlywiki", "<$navigator></$navigator>"), {
      document: tw.fakeDocument,
    });
    navigator.render(tw.fakeDocument.createElement("div"), null);
    let widget = navigator.children[0];
    while (!widget.handleSaveTiddlerEvent) widget = widget.children[0];
    const windowWithDialog = {};
    widget.handleSaveTiddlerEvent({ param: "Draft", event: { view: windowWithDialog } });

    expect(tw.wiki.getTiddler("Thesis")).toBeUndefined();
    expect(pointers("Thesis/1")).toEqual(["Dissertation", "Dissertation"]);
    expect(pointers("Thesis/1.1")).toEqual(["Dissertation", "Thesis/1"]);
  });

  it("moves the children of a renamed card and cards in the Trash, and leaves other trees alone", () => {
    tree("Book");
    tw.wiki.addTiddler({ title: "Elsewhere", "tree-root": "Other", "tree-parent": "Book/1" });
    const card = { title: "Gone", "tree-root": "Book", "tree-parent": "Book/1" };
    const store = upsertItem(parseStore(""), "Gone", card, "2026-01-01T00:00:00.000Z", []);
    tw.wiki.addTiddler({ title: TRASH_STORE_TITLE, text: serializeStore(store) });
    tw.wiki.addTiddler({ title: "Point", "tree-root": "Book", "tree-parent": "Book" });
    relink(tw.wiki, "Book/1", "Point");

    expect(pointers("Book/1.1")).toEqual(["Book", "Point"]);
    expect(pointers("Elsewhere")).toEqual(["Other", "Book/1"]);
    expect(parseStore(tw.wiki.getTiddlerText(TRASH_STORE_TITLE)).items.Gone.fields["tree-parent"]).toBe("Point");
  });

  it("writes each card once when a rename from the title box or an outline line also runs the relinker", async () => {
    const { followRename } = await import("../lib/follow-rename");
    tree("Plan");
    const writes = vi.spyOn(tw.wiki, "addTiddler");
    followRename("Plan", "Roadmap");
    relink(tw.wiki, "Plan", "Roadmap");

    expect(writes.mock.calls.map(([card]) => (card as unknown as { fields: { title: string } }).fields.title)).toEqual([
      "Plan/1",
      "Plan/1.1",
    ]);
    writes.mockRestore();
  });
});
