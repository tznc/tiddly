// @vitest-environment node
import { createRequire } from "node:module";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { TwWidgetClass } from "../lib/tw-widget";
import type { DocWiki } from "./assemble";
import { requestWithDrawings } from "./drawings";

type Tw = {
  boot: { boot(): void };
  wiki: DocWiki & { addTiddler(fields: Record<string, string>): void };
  rootWidget: { constructor: TwWidgetClass; widgetClasses: Record<string, unknown> };
};

const require = createRequire(import.meta.url);
const { bootprefix } = require("tiddlywiki/boot/bootprefix.js");
const { JSDOM } = require("jsdom");
const { document } = new JSDOM().window;

describe("widgets that a document cannot run", () => {
  let tw: Tw;
  let classes: Record<string, unknown>;

  const source = async (text: string) => {
    tw.wiki.addTiddler({ title: "Doc", text });
    return (await requestWithDrawings(tw.wiki, "Doc", null)).sections.map((section) => section.source).join("");
  };

  const define = (name: string, render: (parent: Element, nextSibling: Element | null) => void) => {
    classes[name] = class extends tw.rootWidget.constructor {
      render(parent: Element, nextSibling: Element | null): void {
        this.parentDomNode = parent;
        render(parent, nextSibling);
      }
    };
  };

  beforeEach(() => {
    tw = require("tiddlywiki").TiddlyWiki(bootprefix({ browser: null, boot: { argv: ["--version"] } })) as Tw;
    tw.boot.boot();
    (globalThis as { $tw?: Tw }).$tw = tw;
    classes = tw.rootWidget.widgetClasses;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    define("tiddly-calendar-page", (parent, nextSibling) => {
      parent.insertBefore(document.createElement("div"), nextSibling);
    });
    define("tiddly-pdf-viewer", () => {
      throw new Error("no window");
    });
  });

  const CALENDAR = "(Calendar page widget: not included in this export)";

  it("names a widget that inserts a real node and keeps the text around it", async () => {
    expect(await source("Before.\n\n<$tiddly-calendar-page/>\n\nAfter.")).toBe(
      `<p>Before.</p><p><em>${CALENDAR}</em></p><p>After.</p>`,
    );
  });

  it("names a widget that throws, in the line it stands in", async () => {
    expect(await source("See <$tiddly-pdf-viewer/> here.")).toBe(
      "<p>See <em>(PDF viewer widget: not included in this export)</em> here.</p>",
    );
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("tiddly-pdf-viewer"), expect.any(Error));
  });

  it("works inside a list item and a transclusion with a template", async () => {
    tw.wiki.addTiddler({ title: "Card", text: "In card: <$tiddly-calendar-page/>" });
    tw.wiki.addTiddler({ title: "Frame", text: "<$transclude tiddler='Card' mode='inline'/> Framed." });
    const html = await source("* one <$tiddly-calendar-page/> two\n\n{{Card||Frame}}");
    expect(html).toContain(`<li>one <em>${CALENDAR}</em> two</li>`);
    expect(html).toContain(`In card: <em>${CALENDAR}</em> Framed.`);
  });

  it("leaves nothing of a widget that breaks halfway", async () => {
    define("tiddly-half", (parent, nextSibling) => {
      const written = parent.ownerDocument ?? (tw as unknown as { fakeDocument: Document }).fakeDocument;
      parent.insertBefore(written.createTextNode("HALF"), nextSibling);
      parent.insertBefore(document.createElement("div"), nextSibling);
    });
    const html = await source("A <$tiddly-half/> B");
    expect(html).toBe("<p>A <em>(Half widget: not included in this export)</em> B</p>");
  });

  it("writes nothing for a control, and keeps the text in a widget's body", async () => {
    define("tiddly-history-button", () => {
      throw new Error("no");
    });
    expect(await source("A<$tiddly-history-button/>B")).toBe("<p>AB</p>");
    expect(await source("<$tiddly-pdf-viewer>My ''words''.</$tiddly-pdf-viewer>")).toContain(
      "My <strong>words</strong>.",
    );
  });

  it("writes nothing for a user's plugin that cannot be exported", async () => {
    define("user-books", () => {
      throw new Error("no browser");
    });
    expect(await source("Before.\n\n<$user-books/>\n\nAfter.")).toBe("<p>Before.</p><p>After.</p>");
  });

  it("does not say widget twice, and keeps an abbreviation in capitals", async () => {
    for (const name of ["tiddly-inbox-home-widget", "tiddly-ai-actions"]) {
      define(name, () => {
        throw new Error("no");
      });
    }
    const html = await source("<$tiddly-inbox-home-widget/> <$tiddly-ai-actions/>");
    expect(html).toContain("(Inbox home widget: not included");
    expect(html).toContain("(AI actions widget: not included");
  });

  it("names an entry that is a helper and not a widget", async () => {
    classes["tiddly-graph-page-react"] = () => null;
    expect(await source("<$tiddly-graph-page-react/>")).toContain("(Graph page react widget: not included");
  });

  it("restores the widget classes, also when the build throws", async () => {
    const before = { ...classes };
    await source("<$tiddly-calendar-page/>");
    expect(classes).toEqual(before);
    tw.wiki.addTiddler({ title: "Loop", text: "{{Loop}}" });
    await expect(source("<$tiddly-calendar-page/>\n\n{{Loop}}")).rejects.toThrow("Circular transclusion");
    expect(classes).toEqual(before);
  });

  it("still reports real errors", async () => {
    await expect(source("<$tiddly-calendar-page/>\n\n{{Nowhere}}")).rejects.toThrow(
      "Transcluded tiddler not found: Nowhere",
    );
    tw.wiki.addTiddler({ title: "Deep", text: "<$tiddly-wrap><$transclude tiddler='Deep'/></$tiddly-wrap>" });
    classes["tiddly-wrap"] = class extends tw.rootWidget.constructor {};
    const html = await source("Inline {{Deep}} text.");
    expect(html).toContain("Recursive transclusion error");
    expect(html).not.toContain("not included");
  });
});
