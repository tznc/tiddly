// @vitest-environment node
import { createRequire } from "node:module";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { DocWiki } from "./assemble";
import { requestWithDrawings, type DrawPicture } from "./drawings";

type Tw = {
  boot: { boot(): void };
  wiki: DocWiki & { addTiddler(fields: Record<string, string>): void };
  rootWidget: { widgetClasses: Record<string, unknown> };
  Wiki: { parsers: Record<string, unknown> };
};

const require = createRequire(import.meta.url);
const { bootprefix } = require("tiddlywiki/boot/bootprefix.js");

const TYPE = "application/vnd.excalidraw+json";
const SCENE = '{"type":"excalidraw","elements":[{"id":"a","type":"rectangle"}]}';

const draw: DrawPicture = async () => ({ src: "data:image/png;base64,AAAA", width: 240 });

describe("drawings in a document", () => {
  let tw: Tw;

  const note = (title: string, text: string, type = "text/vnd.tiddlywiki") => tw.wiki.addTiddler({ title, text, type });

  const source = async (title: string, picture: DrawPicture | null = draw) =>
    (await requestWithDrawings(tw.wiki, title, picture)).sections.map((section) => section.source).join("\n");

  beforeEach(() => {
    tw = require("tiddlywiki").TiddlyWiki(bootprefix({ browser: null, boot: { argv: ["--version"] } })) as Tw;
    tw.boot.boot();
    (globalThis as { $tw?: Tw }).$tw = tw;
    tw.Wiki.parsers[TYPE] = class AsParserTsDoes {
      tree: unknown[];
      constructor(_type: string, text: string) {
        this.tree = [{ type: "excalidraw", attributes: { text: { type: "string", value: text } } }];
      }
    };
    note("D", SCENE, TYPE);
  });

  const IMG = /<img[^>]*src="data:image\/png;base64,AAAA"[^>]*>/g;

  it.each([
    ["on a line of its own", "See.\n\n{{D}}\n\nEnd.", "text/vnd.tiddlywiki"],
    ["in a Markdown note", "See.\n\n{{D}}\n\nEnd.", "text/x-markdown"],
    ["in a list", "* one {{D}}", "text/vnd.tiddlywiki"],
    ["in a table", "|cell|{{D}}|", "text/vnd.tiddlywiki"],
    ["through the widget", '<$excalidraw tiddler="D"/>', "text/vnd.tiddlywiki"],
  ])("shows the picture of a drawing %s", async (_name, text, type) => {
    note("Doc", text, type);
    const html = await source("Doc");
    expect(html.match(IMG)).toHaveLength(1);
    expect(html).toContain('alt="Drawing: D"');
    expect(html).toContain('width="240"');
    expect(html).not.toContain("excalidraw");
  });

  it("shows the picture when the drawing itself is exported, and draws each scene once", async () => {
    const spy = vi.fn(draw);
    expect((await source("D", spy)).match(IMG)).toHaveLength(1);
    note("Twice", "{{D}}\n\n{{D}}");
    spy.mockClear();
    expect((await source("Twice", spy)).match(IMG)).toHaveLength(2);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("keeps a wide picture in a table cell to half a page, which Word would clip", async () => {
    const wide: DrawPicture = async () => ({ src: "data:image/png;base64,AAAA", width: 500 });
    note("Doc", "|cell|''{{D}}''|\n\n{{D}}");
    const html = await source("Doc", wide);
    expect([...html.matchAll(/width="(\d+)"/g)].map((match) => match[1])).toEqual(["240", "500"]);
  });

  it("names a drawing that cannot be drawn", async () => {
    note("Doc", '* {{D}}\n\n<$excalidraw tiddler="Nowhere"/>');
    const failing = async () => {
      throw new Error("no");
    };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const picture of [null, failing]) {
      const html = await source("Doc", picture);
      expect(html).toContain("Drawing: D");
      expect(html).toContain("Drawing: Nowhere");
      expect(html).not.toContain("<img");
      expect(html).not.toContain("rectangle");
    }
    vi.restoreAllMocks();
  });

  it("leaves the wiki's widgets as they were, also when the document cannot be built", async () => {
    const before = { ...tw.rootWidget.widgetClasses };
    note("Doc", "* {{D}}\n\n{{Gone}}");
    await expect(source("Doc")).rejects.toThrow(/Gone/);
    expect(tw.rootWidget.widgetClasses.excalidraw).toBe(before.excalidraw);
    expect("excalidraw" in tw.rootWidget.widgetClasses).toBe("excalidraw" in before);
  });
});
