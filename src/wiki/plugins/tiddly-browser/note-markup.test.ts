import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { parse } from "orga";
import { beforeAll, describe, expect, it } from "vitest";
import { clipMarkup, findRefs, imageMarkup, linkMarkup, quoteMarkup } from "./note-markup";
import { addClip } from "./notes";
import { buildRef } from "./page-ref";
import { CITATION_PATTERN } from "../tiddly-cite/citations";
import { FakeTiddler } from "../tiddly-canvas/test-wiki";
import { installWiki } from "./test-wiki";

type Tw = {
  preloadTiddlers: Record<string, string>[];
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
  tw.preloadTiddlers = [{ title: "$:/config/markdown/renderWikiText", text: "true" }];
  tw.boot.argv = ["+plugins/tiddlywiki/markdown", "--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  const title = "$:/config/markdown/renderWikiTextPragma";
  const file = readFileSync(`src/wiki/template/tiddlers/${title.replace(/[:/]/g, "_")}.tid`, "utf8");
  tw.wiki.addTiddler({ title, text: file.slice(file.indexOf("\n\n") + 2).trim() });
});

const REF = "https://example.com/a#:~:text=a%20b";
const render = (text: string, type: string) =>
  new JSDOM(tw.wiki.renderText("text/html", type, text)).window.document.body;

const withoutLinkBreakers = (text: string | null) =>
  text
    ?.replace(/\u200b/g, "")
    .trim()
    .replace(/\s+/g, " ");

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
  "a \\<b> \\&amp; \\& \\\\> R&D c",
];

describe.each(["text/vnd.tiddlywiki", "text/x-markdown"])("in a %s note", (type) => {
  it.each(HOSTILE)("shows page text as it was, and runs none of it: %s", (text) => {
    const box = render(quoteMarkup(type, text, "Page", REF), type);
    const quote = box.querySelector("blockquote")!;
    const link = quote.querySelector("a")!;
    expect(link.getAttribute("href")).toBe(REF);
    expect(link.textContent).toBe("Page");
    link.remove();
    expect(withoutLinkBreakers(quote.textContent)).toBe(text);
    expect(quote.querySelector("button,script,img,ul,ol,h1,table,code,strong,em,a")).toBeNull();
  });

  it("keeps lines apart", () => {
    const box = render(quoteMarkup(type, "one\ntwo", "Page", REF), type);
    expect([...box.querySelectorAll("blockquote p")].map((p) => p.textContent?.trim()).slice(0, 2)).toEqual([
      "one",
      "two",
    ]);
  });

  it("links to a page on an IPv6 host, and finds the reference again", () => {
    const ref = buildRef({ url: "http://[::1]:3000/a", quote: { start: "a b" } });
    const note = linkMarkup(type, "Page", ref);
    const rendererEncodesHostBrackets = type === "text/x-markdown";
    if (!rendererEncodesHostBrackets) expect(render(note, type).querySelector("a")?.getAttribute("href")).toBe(ref);
    expect(findRefs(note)).toEqual([ref]);
  });

  it("ends a quote of text with three double quotes", () => {
    const python = 'def f():\n    """Says hello."""';
    const box = render(`${quoteMarkup(type, python, "Page", REF)}\n\n${quoteMarkup(type, "next", "Page", REF)}`, type);
    expect(box.querySelectorAll("blockquote")).toHaveLength(2);
    expect(box.querySelector("blockquote")?.textContent).toContain('"""Says hello."""');
  });

  it("shows a clip from a page with '!!' and '##' in its title", () => {
    const store = installWiki();
    store.set("Note", new FakeTiddler({ title: "Note", type }));
    const note = addClip("Note", "Great!! Offer ## 1", "iVBORw0KGgo=", REF);
    for (const { fields } of store.values()) tw.wiki.addTiddler(fields as Record<string, string>);
    expect(render(String(store.get(note)?.fields.text), type).querySelectorAll("img")).toHaveLength(1);
  });

  it.each([
    "def f(x):\n    y = 1\n\n\treturn y",
    "<<<\n<$button>go</$button>\n</pre>\n[[Note]] &amp; {{x}}\n> a",
    'md = """\n````\n  ```\n"""',
  ])("quotes code as a code block that reads as written: %j", (code) => {
    const blocks = [
      { text: "Try:", isCode: false },
      { text: code, isCode: true },
    ];
    const quote = render(quoteMarkup(type, blocks, "Page", REF), type).querySelector("blockquote")!;
    expect(quote.querySelector("pre")?.textContent?.replace(/\n$/, "")).toBe(code);
    expect(quote.querySelector("button")).toBeNull();
    expect(quote.querySelector("a")?.getAttribute("href")).toBe(REF);
  });

  it("does not let a line of code end the code block", () => {
    const code = "a\n```\u2028<$button>go</$button>\r\n```\r\nb";
    const box = render(quoteMarkup(type, [{ text: code, isCode: true }], "Page", REF), type);
    expect(box.querySelector("button")).toBeNull();
    expect(box.querySelector("blockquote pre")?.textContent).toContain("b");
  });

  it("links with a page title that holds markup", () => {
    const box = render(linkMarkup(type, "A | b]] [x](y) <i>", REF), type);
    expect(box.querySelectorAll("a")).toHaveLength(1);
    expect(box.querySelector("a")?.getAttribute("href")).toBe(REF);
  });

  it("does not cut a long page title through the middle of an emoji", () => {
    const box = render(linkMarkup(type, `${"a".repeat(119)}😀 more`, REF), type);
    expect(box.querySelector("a")?.textContent).toBe("a".repeat(119));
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

describe("page words in a wikitext note", () => {
  const TYPE = "text/vnd.tiddlywiki";
  const stored = (text: string) => quoteMarkup(TYPE, text, "Page", REF).split("\n")[1];
  const sharedPage = new JSDOM("").window.document.body;
  const shown = (text: string) => {
    const note = quoteMarkup(TYPE, text, "Page", REF);
    sharedPage.innerHTML = tw.wiki.renderText("text/html", TYPE, note);
    const quote = sharedPage.querySelector("blockquote")!;
    quote.lastElementChild!.remove();
    expect(
      [...quote.querySelectorAll("*")].map((el) => el.outerHTML).filter((html) => !html.startsWith("<p>")),
    ).toEqual([]);
    expect(stored(text)).not.toMatch(new RegExp(CITATION_PATTERN.source, "u"));
    return quote.textContent?.trim().replace(/\s+/g, " ");
  };
  const plain = (text: string) => text.trim().replace(/\s+/g, " ");

  it.each([
    "at 10:30 sharp",
    "JavaScript",
    "use JavaScript/TypeScript at 10:30",
    "Note:text and a::b",
    "ÉcoleNationale",
  ])("keeps the words searchable: %s", (text) => {
    expect(stored(text).replace(/~/g, "")).toBe(text);
    expect(shown(text)).toBe(text);
  });

  const CASES = [
    "~JavaScript ~~JavaScript ~~~JavaScript a~JavaScript é~JavaScript",
    "~~JavaScript~~ ~10:30 ~http://a.test ~$:/x",
    "1JavaScript _JavaScript -JavaScript éJavaScript /JavaScript .JavaScript 'JavaScript'",
    "JavaScript at the line start, ABcD, straßeHalle, Ünit ÜnitTest",
    "http://a.test https:x HTTPS://A.TEST HtTp:x mailto:a@b.test data:text/plain,x javascript:alert(1)",
    "file:/x ftp:x irc:x news:x skype:x metadata:x data:<b> http:[x] news:&amp;",
    ": not a definition",
    "  * not a list",
    "  ! not a heading",
    "$:/config/x ~$:/x $:x",
    "((version)) (((a))) ((a||,))",
    "ask @alice or @@bob, mail a@b.test at @10:30",
    "@JavaScript and [@key]",
  ];
  it.each(CASES)("shows page text as it was, with no link or widget: %s", (text) => {
    expect(shown(text)).toBe(plain(text));
  });

  it("shows the same words with CamelCase links off", () => {
    tw.wiki.addTiddler({ title: "$:/config/WikiParserRules/Inline/wikilink", text: "disable" });
    const text = "JavaScript ~JavaScript ~~JavaScript";
    expect(shown(text)).toBe(text);
    tw.wiki.addTiddler({ title: "$:/config/WikiParserRules/Inline/wikilink", text: "enable" });
  });

  it("shows random page text as it was", () => {
    const parts = [
      ..."~/_-$@!*#;:.'\"=,^+?%&<>(){}[]`|\\ aZ1é".split(""),
      "JavaScript",
      "ÉcoleNationale",
      "ABcD",
      "http:",
      "HTTPS:",
      "mailto:",
      "data:",
      "file:",
      "$:/",
      "10:30",
      "~~",
      "((",
      "  ",
      "::",
      "x@y.com",
    ];
    let seed = 7;
    const next = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
    for (let n = 0; n < 2000; n++) {
      const text = Array.from({ length: 1 + next(8) }, () => parts[next(parts.length)]).join("");
      if (text.trim()) expect(shown(text), JSON.stringify(text)).toBe(plain(text));
    }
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

  it("quotes code as an Org source block, with lines that would end it escaped", () => {
    const blocks = [{ text: "  x = 1\n* y\n  #+END_src", isCode: true }];
    expect(quoteMarkup("text/x-org", blocks, "Page", REF)).toBe(
      `#+begin_quote\n#+begin_src\n\u200b  x = 1\n\u200b* y\n\u200b  #+END_src\n#+end_src\n\n[[${REF}][Page]]\n#+end_quote`,
    );
  });

  const inOrgView = (code: string) => {
    type Node = { type: string; value: string; children: Node[] };
    const nodes = (text: string) =>
      (parse(text) as unknown as Node).children.filter(({ type }) => type !== "emptyLine");
    const [quote, ...outside] = nodes(quoteMarkup("text/x-org", [{ text: code, isCode: true }], "Page", REF));
    const [block, ...after] = nodes(quote.value);
    return { outside, after: after.map(({ type }) => type), code: block.value?.replace(/\u200b/g, "") };
  };

  it.each(["before\n*\tx\n{{{x}}}", "**\t[[https://a.test]]", "a\n*\t"])(
    "keeps code with a star and a tab inside the Org block: %j",
    (code) => {
      expect(inOrgView(code)).toEqual({ outside: [], after: ["paragraph"], code: code.trimEnd() });
    },
  );

  it.each(["        a\n    b\n        c", "    a\n\n\tb\nc", "    a\n        b\n    #+end_src\n      c", "\t\ta\n\tb"])(
    "keeps the nesting of code whose first line is the deepest in the Org view: %j",
    (code) => {
      expect(inOrgView(code)).toEqual({ outside: [], after: ["paragraph"], code });
    },
  );

  it("embeds a clip by its title", () => {
    expect(clipMarkup("text/vnd.tiddlywiki", "Clip 1.png", "Page", REF)).toContain("[img[Clip 1.png]]");
    expect(clipMarkup("text/x-markdown", "Clip 1.png", "Page", REF)).toContain("{{Clip 1.png}}");
    expect(clipMarkup("text/x-org", "Clip 1.png", "Page", REF)).toContain("[[Clip 1.png]]");
  });
});
