// @vitest-environment node
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DocWiki } from "./assemble";
import { drawPicture, requestWithDrawings, type DrawPicture } from "./drawings";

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

describe("notes that hold a file in a document", () => {
  let tw: Tw;
  const DATA = "QUJDRA".repeat(20);
  const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4"/></svg>';
  const shown: DrawPicture = async (src) => ({ src, width: 320 });

  const request = async (title: string, picture: DrawPicture | null = shown) =>
    (await requestWithDrawings(tw.wiki, title, picture)).sections.map((section) => section.source).join("\n");

  const note = (title: string, type: string, text: string, extra: Record<string, string> = {}) =>
    tw.wiki.addTiddler({ title, type, text, ...extra });

  beforeEach(() => {
    tw = require("tiddlywiki").TiddlyWiki(bootprefix({ browser: null, boot: { argv: ["--version"] } })) as Tw;
    tw.boot.boot();
    (globalThis as { $tw?: Tw }).$tw = tw;
  });

  it.each(["image/png", "image/jpeg"])("shows the picture of a %s note, alone and transcluded", async (type) => {
    note("Photo", type, DATA);
    note("Doc", "text/vnd.tiddlywiki", "See.\n\n{{Photo}}");
    for (const title of ["Photo", "Doc"]) {
      const html = await request(title);
      expect(html).toContain(`src="data:${type};base64,${DATA}"`);
      expect(html).toContain('width="320"');
      expect(html).toContain('alt="Picture: Photo"');
      expect(html.replace(/<[^>]*>/g, "")).not.toContain("QUJD");
    }
  });

  it("names a picture where the document takes no pictures, or where it cannot be read", async () => {
    note("Photo.png", "image/png", DATA);
    const failing = async () => {
      throw new Error("no");
    };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const picture of [null, failing]) {
      const html = await request("Photo.png", picture);
      expect(html).toContain("Picture: Photo.png");
      expect(html).not.toContain("QUJD");
    }
    vi.restoreAllMocks();
  });

  it.each(["application/pdf", "application/zip", "audio/mpeg", "video/mp4"])(
    "writes only the name of a %s note, alone and transcluded",
    async (type) => {
      note("The <file>", type, DATA);
      note("Doc", "text/vnd.tiddlywiki", "{{The <file>}}");
      for (const title of ["The <file>", "Doc"]) {
        const html = await request(title);
        expect(html).toContain("File: The &lt;file");
        expect(html).not.toContain("QUJD");
        expect(html).not.toContain("<img");
      }
    },
  );

  it.each([
    ["text, as a wiki holds it", SVG, `data:image/svg+xml,${encodeURIComponent(SVG)}`],
    ["base64, as a vault holds it", DATA, `data:image/svg+xml;base64,${DATA}`],
  ])("shows an SVG note held as %s", async (_name, text, src) => {
    note("Logo", "image/svg+xml", text);
    expect(await request("Logo")).toContain(`src="${src}"`);
    expect(await request("Logo", null)).toMatch(/^<p><span>Picture: Logo<\/span><\/p>$/);
  });

  it("names a picture that is only an address", async () => {
    note("Away", "image/png", "", { _canonical_uri: "https://example.com/a.png" });
    const html = await request("Away");
    expect(html).toContain("Picture: Away");
    expect(html).not.toContain("<img");
  });
});

describe("the size of a picture note", () => {
  const drawn: string[] = [];
  let natural = { width: 0, height: 0 };

  beforeEach(() => {
    drawn.length = 0;
    vi.stubGlobal(
      "Image",
      class {
        src = "";
        naturalWidth = natural.width;
        naturalHeight = natural.height;
        decode = async () => {};
      },
    );
    vi.stubGlobal("document", {
      createElement: () => {
        const canvas = {
          width: 0,
          height: 0,
          getContext: () => ({ drawImage: () => {} }),
          toDataURL: (type: string) => {
            drawn.push(`${type} ${canvas.width}x${canvas.height}`);
            return `data:${type};base64,NEW`;
          },
        };
        return canvas;
      },
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it.each([
    [{ width: 2400, height: 1600 }, 560],
    [{ width: 1200, height: 2400 }, 400],
    [{ width: 200, height: 120 }, 200],
  ])("fits a %o picture to the page", async (size, width) => {
    natural = size;
    const src = "data:image/png;base64,QUJD";
    expect(await drawPicture(src)).toEqual({ src, width });
    expect(drawn).toEqual([]);
  });

  it.each([
    ["image/jpeg", "image/jpeg"],
    ["image/webp", "image/png"],
  ])("redraws a %s picture as %s, which every document can show the right way up", async (from, to) => {
    natural = { width: 4000, height: 3000 };
    expect(await drawPicture(`data:${from};base64,QUJD`)).toEqual({ src: `data:${to};base64,NEW`, width: 560 });
    expect(drawn).toEqual([`${to} 1120x840`]);
  });
});
