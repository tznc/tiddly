import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";
import { clipMarkup, findRefs, imageMarkup, linkMarkup, quoteMarkup } from "./note-markup";

type Tw = {
  boot: { argv: string[]; boot(done: () => void): void };
  wiki: {
    addTiddler(fields: Record<string, string>): void;
    renderText(output: string, input: string, text: string): string;
  };
};
const nodeRequire = createRequire(import.meta.url);
const { JSDOM } = nodeRequire("jsdom") as { JSDOM: new (html: string) => { window: Window } };
let tw: Tw;

beforeAll(async () => {
  tw = nodeRequire("tiddlywiki").TiddlyWiki() as Tw;
  tw.boot.argv = ["+plugins/tiddlywiki/markdown", "--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  const title = "$:/config/markdown/renderWikiTextPragma";
  const file = readFileSync(`src/wiki/template/tiddlers/${title.replace(/[:/]/g, "_")}.tid`, "utf8");
  tw.wiki.addTiddler({ title, text: file.slice(file.indexOf("\n\n") + 2).trim() });
});

const REF = "https://example.com/a#:~:text=a%20b";
const render = (text: string, type: string) =>
  new JSDOM(tw.wiki.renderText("text/html", type, text)).window.document.body;

const HOSTILE = [
  "<$button actions='x'>go</$button> <script>alert(1)</script> &amp; <<macro>> <!-- hidden -->",
  "{{Secret}} {{{ [all[]] }}} [[Note]] [img[x]] [ext[a|b]] $$$text",
  "* not a list",
  "# not a list, ! or > either",
  "! heading | table |",
  "1. first - second -- third --- fourth",
  "__a__ //b// ''c'' ^^d^^ ~~e~~ ,,f,, @@g@@ `h` ```i``` *j* _k_ **l**",
  "JavaScript and \\define x() y",
  "$:/config/x <https://a.test> &lt;b&gt;",
];

describe.each(["text/vnd.tiddlywiki", "text/x-markdown"])("in a %s note", (type) => {
  it.each(HOSTILE)("shows page text as it was, and runs none of it: %s", (text) => {
    const box = render(quoteMarkup(type, text, "Page", REF), type);
    const quote = box.querySelector("blockquote")!;
    const link = quote.querySelector("a")!;
    expect(link.getAttribute("href")).toBe(REF);
    expect(link.textContent).toBe("Page");
    link.remove();
    expect(quote.textContent?.trim().replace(/\s+/g, " ")).toBe(text);
    expect(quote.querySelector("button,script,img,ul,ol,h1,table,code,strong,em,a")).toBeNull();
  });

  it("keeps lines apart", () => {
    const box = render(quoteMarkup(type, "one\ntwo", "Page", REF), type);
    expect([...box.querySelectorAll("blockquote p")].map((p) => p.textContent?.trim()).slice(0, 2)).toEqual([
      "one",
      "two",
    ]);
  });

  it("links with a page title that holds markup", () => {
    const box = render(linkMarkup(type, "A | b]] [x](y) <i>", REF), type);
    expect(box.querySelectorAll("a")).toHaveLength(1);
    expect(box.querySelector("a")?.getAttribute("href")).toBe(REF);
  });

  it("keeps the parts of a page title apart", () => {
    const box = render(linkMarkup(type, "Home | Tze Yiing", REF), type);
    expect(box.querySelector("a")?.textContent).toBe("Home - Tze Yiing");
  });

  it("shows a picture from the page with a link to it", () => {
    const box = render(imageMarkup(type, "https://e.com/i(1).png", "Cat", "Page", REF), type);
    expect(box.querySelector("img")?.getAttribute("src")).toBe("https://e.com/i%281%29.png");
    expect(box.querySelector("a")?.getAttribute("href")).toBe(REF);
  });

  it("finds its references again", () => {
    const text = `${quoteMarkup(type, "a", "P", REF)}\n${linkMarkup(type, "Q", "https://other.test/#:~:text=c")}`;
    expect(findRefs(text)).toEqual([REF, "https://other.test/#:~:text=c"]);
  });
});

/** @vitest-environment node (boots real TiddlyWiki with its Markdown plugin) */
describe("in other formats", () => {
  it("writes Org quotes and links", () => {
    expect(quoteMarkup("text/x-org", "* a\n[[b]]", "Page", REF)).toBe(
      `#+begin_quote\n\u200b* a\n\n[\u200b[b]]\n\n[[${REF}][Page]]\n#+end_quote`,
    );
    expect(findRefs(`[[${REF}][Page]]`)).toEqual([REF]);
  });

  it("embeds a clip by its title", () => {
    expect(clipMarkup("text/vnd.tiddlywiki", "Clip 1.png", "Page", REF)).toContain("[img[Clip 1.png]]");
    expect(clipMarkup("text/x-markdown", "Clip 1.png", "Page", REF)).toContain("{{Clip 1.png}}");
    expect(clipMarkup("text/x-org", "Clip 1.png", "Page", REF)).toContain("[[Clip 1.png]]");
  });
});
