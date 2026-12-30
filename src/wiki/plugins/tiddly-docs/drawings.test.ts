// @vitest-environment node
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DocWiki } from "./assemble";
import { drawPicture, redrawForLatex, requestWithDrawings, type DrawPicture } from "./drawings";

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
    ["placed as an image", "[img[D]]", "text/vnd.tiddlywiki"],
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

  const upright: DrawPicture = async () => ({ src: "data:image/jpeg;base64,UPRIGHT", width: 560 });

  it.each(["![](Phone)", "![a](data:image/webp;base64,QUJD)"])(
    "redraws the picture of %s in a Markdown note, which PDF and Word would show sideways or not at all",
    async (text) => {
      note("Phone", "QUJD", "image/jpeg");
      note("Doc", `${text}\n\n\`![](Phone)\``, "text/x-markdown");
      const markdown = await source("Doc", upright);
      expect(markdown.match(/data:image\/jpeg;base64,UPRIGHT/g)).toHaveLength(1);
      expect(markdown).toContain("`![](Phone)`");
    },
  );

  it("redraws the picture of an Org clip", async () => {
    note("Phone", "QUJD", "image/jpeg");
    note("Doc", "[[Phone]]", "text/x-org");
    const [section] = (await requestWithDrawings(tw.wiki, "Doc", upright)).sections;
    expect(section.images).toEqual({ Phone: "data:image/jpeg;base64,UPRIGHT" });
  });

  it("leaves a PNG in a Markdown note as it is, and a picture that cannot be redrawn", async () => {
    note("Flat", "QUJD", "image/png");
    note("Phone", "QUJD", "image/jpeg");
    note("Doc", "![](Flat) ![](Phone)", "text/x-markdown");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const spy = vi.fn<DrawPicture>(async () => {
      throw new Error("no");
    });
    expect(await source("Doc", spy)).toBe("![](data:image/png;base64,QUJD) ![](data:image/jpeg;base64,QUJD)");
    expect(spy.mock.calls).toEqual([["data:image/jpeg;base64,QUJD"]]);
    vi.restoreAllMocks();
  });

  it("keeps the pictures of a Markdown table that TiddlyWiki draws", async () => {
    const argv = ["+plugins/tiddlywiki/markdown", "--version"];
    tw = require("tiddlywiki").TiddlyWiki(bootprefix({ browser: null, boot: { argv } })) as Tw;
    tw.boot.boot();
    (globalThis as { $tw?: Tw }).$tw = tw;
    note("Phone", "QUJD", "image/jpeg");
    note("Doc", "| a | b |\n|---|---|\n| ![x](Phone) | <ul><li>c</li></ul> |", "text/x-markdown");
    expect(await source("Doc", upright)).toContain(
      '<td><img alt="x" src="data:image/jpeg;base64,UPRIGHT" width="240"></td>',
    );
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
    expect(tw.rootWidget.widgetClasses.image).toBe(before.image);
    expect(tw.rootWidget.widgetClasses.transclude).toBe(before.transclude);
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

  const PHOTO = `data:image/jpeg;base64,${DATA}`;
  const fitted: DrawPicture = async () => ({ src: "data:image/png;base64,NEW", width: 320, height: 160 });
  const attrs = (html: string) => (/<img[^>]*>/.exec(html)?.[0] ?? "").match(/(width|height)="[^"]*"/g);

  it.each([
    ["[img[Photo]]", ['width="320"']],
    ["[img[A tip|Photo]]", ['width="320"']],
    ['[img class="x" [Photo]]', ['width="320"']],
    ["[img width=100 [Photo]]", ['width="100"']],
    ['[img width="200px" [Photo]]', ['width="200px"']],
    ['[img width="50%" [Photo]]', ['width="50%"']],
    ["[img width=900 [Photo]]", ['width="320"']],
    ['[img width="150%" [Photo]]', ['width="320"']],
    ["[img height=100 [Photo]]", ['width="200"']],
    ["[img width=100 height=300 [Photo]]", ['height="300"', 'width="100"']],
    ["[img width=100 height=900 [Photo]]", ['width="100"']],
    ['<$image source="Photo"/>', ['width="320"']],
    ["text {{Photo}} text", ['width="320"']],
    ["* {{Photo}}", ['width="320"']],
    ['<$transclude $tiddler="Photo" $mode="inline"/>', ['width="320"']],
    [`[img[${PHOTO}]]`, ['width="320"']],
  ])("fits the picture of %s", async (text, expected) => {
    note("Photo", "image/jpeg", DATA);
    note("Doc", "text/vnd.tiddlywiki", text);
    const html = await request("Doc", fitted);
    expect(html).toContain('src="data:image/png;base64,NEW"');
    expect(html).not.toContain("QUJD");
    expect(attrs(html)).toEqual(expected);
  });

  it.each([
    ["|cell|[img[Photo]]|", ['width="240"']],
    ["|cell|[img width=300 [Photo]]|", ['width="240"']],
    ["|cell|[img width=90 [Photo]]|", ['width="90"']],
    ['|cell|[img width="80%" [Photo]]|', ['width="240"']],
    ["|cell|a {{Photo}}|", ['width="240"']],
  ])("fits the picture of %s to its cell", async (text, expected) => {
    note("Photo", "image/jpeg", DATA);
    note("Doc", "text/vnd.tiddlywiki", text);
    expect(attrs(await request("Doc", fitted))).toEqual(expected);
  });

  it.each(["[img[Photo]]", "text {{Photo}} text", `[img[${PHOTO}]]`])(
    "names the picture of %s where the document takes no pictures",
    async (text) => {
      note("Photo", "image/jpeg", DATA);
      note("Doc", "text/vnd.tiddlywiki", text);
      const html = await request("Doc", null);
      expect(html).toContain("Picture");
      expect(html).not.toContain("QUJD");
    },
  );

  it.each(["application/pdf", "application/zip", "audio/mpeg", "video/mp4"])(
    "writes only the name of a %s note inside a line, a list or a picture",
    async (type) => {
      note("F", type, DATA);
      for (const text of ["a {{F}} b", "* {{F}}", "|c|{{F}}|", "[img[F]]", '<$transclude $tiddler="F"/>']) {
        note("Doc", "text/vnd.tiddlywiki", text);
        const html = await request("Doc");
        expect(html).toContain("File: F");
        expect(html).not.toContain("QUJD");
      }
    },
  );

  it.each(["{{Away}}", "a {{Away}} b", "[img[Away]]", "See.\n\n{{Away}}"])(
    "links the address of a picture that %s only points to",
    async (text) => {
      note("Away", "image/png", "", { _canonical_uri: "https://example.com/a.png?x=1&y=2" });
      note("Doc", "text/vnd.tiddlywiki", text);
      for (const picture of [fitted, null]) {
        const html = await request("Doc", picture);
        expect(html).toContain('<a href="https://example.com/a.png?x=1&amp;y=2">Picture: Away</a>');
        expect(html).not.toContain("<img");
      }
    },
  );

  it.each(["javascript:alert(1)", "file:///etc/passwd", "images/a.png", "//example.com/a.png"])(
    "only names a picture at %s",
    async (address) => {
      note("Away", "image/png", "", { _canonical_uri: address });
      note("Doc", "text/vnd.tiddlywiki", "[img[Away]]");
      const html = await request("Doc");
      expect(html).toContain("Picture: Away");
      expect(html).not.toMatch(/<a |<img/);
    },
  );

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
    const height = Math.round((size.height * width) / size.width);
    expect(await drawPicture(src)).toEqual({ src, width, height });
    expect(drawn).toEqual([]);
  });

  it.each([
    ["image/jpeg", "image/jpeg"],
    ["image/webp", "image/png"],
  ])("redraws a %s picture as %s, which every document can show the right way up", async (from, to) => {
    natural = { width: 4000, height: 3000 };
    expect(await drawPicture(`data:${from};base64,QUJD`)).toEqual({
      src: `data:${to};base64,NEW`,
      width: 560,
      height: 420,
    });
    expect(drawn).toEqual([`${to} 1120x840`]);
  });
});

describe("the pictures of a LaTeX request", () => {
  it("are redrawn where pdflatex cannot read them as they are, and nothing else changes", async () => {
    const svg = "data:image/svg+xml,%3Csvg%20a%3D'rotate(9)'%3E";
    const section = (format: string, source: string) => ({ title: null, format, source });
    const own = section("latex", `\\includegraphics{${svg}}`);
    const request = (first: string, second: string) => ({
      title: "Doc",
      authors: [],
      sections: [section("html", first), section("markdown", second), own],
    });
    const kept = "data:image/png;base64,AA== https://a.co/x.gif data:image/gif;base64,BROKEN";
    const redraw = async (src: string) => {
      if (src.endsWith("BROKEN")) throw new Error("no");
      return "data:image/png;base64,NEW";
    };
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const before = request(`<img src="${svg}"> ${kept}`, `![](data:image/jpeg;base64,AA==) ${kept}`);
    expect(await redrawForLatex(before, redraw)).toEqual(
      request(`<img src="data:image/png;base64,NEW"> ${kept}`, `![](data:image/png;base64,NEW) ${kept}`),
    );
    vi.restoreAllMocks();
  });
});
