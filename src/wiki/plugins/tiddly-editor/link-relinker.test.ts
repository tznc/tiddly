import { createRequire } from "node:module";
import path from "node:path";
import { buildSync } from "esbuild";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { relink, relinkText, type RelinkWiki } from "./link-relinker";

interface Tw {
  boot: { argv: string[]; boot(done: () => void): void };
  preloadTiddlers: object[];
  wiki: RelinkWiki & { getTiddlerText(title: string): string };
}

const orgParser = {
  title: "$:/plugins/tiddly-org/org-parser.js",
  type: "application/javascript",
  "module-type": "parser",
  text: buildSync({
    entryPoints: [path.join(__dirname, "../tiddly-org/org-parser.ts")],
    bundle: true,
    format: "cjs",
    write: false,
    external: ["$:/core/modules/widgets/widget.js"],
  }).outputFiles[0].text,
};

let tw: Tw;

beforeEach(async () => {
  tw = createRequire(import.meta.url)("tiddlywiki").TiddlyWiki() as Tw;
  tw.preloadTiddlers = [orgParser];
  tw.boot.argv = ["+plugins/tiddlywiki/markdown", "--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
});

const wikitext = (text: string, to = "New") => relinkText(tw.wiki, { text, type: "" }, "Old", to);
const markdown = (text: string, to = "New") => relinkText(tw.wiki, { text, type: "text/x-markdown" }, "Old", to);

/** @vitest-environment node (boots real TiddlyWiki) */
describe("links to a renamed note", () => {
  it("point at the new title in wikitext and keep their labels", () => {
    expect(wikitext('[[Old]], [[my label|Old]]\n\n* <$link to="Old">x</$link>\n\n|[[Old]]|')).toBe(
      '[[New]], [[my label|New]]\n\n* <$link to="New">x</$link>\n\n|[[New]]|',
    );
  });

  it("leave code, longer titles and web links as they are", () => {
    const text = "`[[Old]]` [[Older]] [[Old|https://example.com]] Old\n\n```\n[[Old]]\n```\n";
    expect(wikitext(text)).toBe(text);
    const source = "`[a](#Old)` [b](#Older) Old\n\n```\n[c](#Old)\n```\n";
    expect(markdown(source)).toBe(source);
  });

  it("point at the new title in Markdown and keep their labels", () => {
    expect(markdown("[a](#Old) [Old](<#Old>)\n\n- [[Old]] [[c|Old]]\n", "New note")).toBe(
      "[a](<#New note>) [New note](<#New note>)\n\n- [[New note]] [[c|New note]]\n",
    );
  });

  it("find an encoded title in Markdown", () => {
    expect(relinkText(tw.wiki, { text: "[a](#Old%20plan)", type: "text/x-markdown" }, "Old plan", "New")).toBe(
      "[a](<#New>)",
    );
  });

  it("stay as they are when the link syntax cannot hold the new title", () => {
    expect(wikitext("[[x|Old]]", "A]]B")).toBe("[[x|Old]]");
    expect(wikitext("[[Old]]", "a|b")).toBe('<$link to="a|b"/>');
  });

  it("point at the new title in an Org note and keep every other byte", () => {
    const org = (text: string) => `#+TITLE: Links
* TODO ${text} :tag:
${text} [[${text.slice(2, -2)}][my *label*]] [[Older]]
- item ${text}
| ${text} |
#+BEGIN_QUOTE
  quoted ${text}
#+END_QUOTE
`;
    const kept = `=[[Old]]= ~[[Old]]~ [[file:Old.org]]
# [[Old]]
: [[Old]]
#+BEGIN_SRC org
[[Old]]
#+END_SRC
#+begin_example
[[Old]]
#+end_example
`;
    tw.wiki.addTiddler({
      title: "Links",
      text: org("[[Old]]") + kept,
      type: "text/x-org",
    });
    tw.wiki.addTiddler({ title: "New note", text: "" });
    tw.wiki.addTiddler({ title: "$:/status/UserName", text: "local" });
    relink(tw.wiki, "Old", "New note");
    expect(tw.wiki.getTiddlerText("Links")).toBe(org("[[New note]]") + kept);
    expect(tw.wiki.getTiddler("Links")?.fields.modifier).toBeUndefined();
  });

  it("keep the CRLF line ends of an Org note", () => {
    expect(relinkText(tw.wiki, { text: "a [[Old]]\r\n", type: "text/x-org" }, "Old", "New")).toBe("a [[New]]\r\n");
  });

  it("change next to an Org macro used twice, and not in code", () => {
    const org = (title: string) =>
      `#+MACRO: plan [[${title}]]\n\n{{{plan}}} and {{{plan}}} and [[${title}]]\n\n#+BEGIN_SRC org\n[[Old]]\n#+END_SRC\n`;
    const next = relinkText(tw.wiki, { text: org("Old"), type: "text/x-org" }, "Old", "New");
    expect(next.slice(next.indexOf("{{{"))).toBe(org("New").slice(org("New").indexOf("{{{")));
  });

  it("change quickly in a long Org note", () => {
    const org = (title: string) => `- see [[${title}]]\n`.repeat(400) + "#+BEGIN_SRC org\n[[Old]]\n#+END_SRC\n";
    let parses = 0;
    const wiki: RelinkWiki = Object.create(tw.wiki, {
      parseText: { value: (type: string, text: string) => (parses++, tw.wiki.parseText(type, text)) },
    });
    expect(relinkText(wiki, { text: org("Old"), type: "text/x-org" }, "Old", "New")).toBe(org("New"));
    expect(parses).toBeLessThan(40);
  });

  it("stay as they are in an Org note when Org cannot hold the new title", () => {
    for (const to of ["A]]B", "Project: plan"]) {
      expect(relinkText(tw.wiki, { text: "[[Old]]", type: "text/x-org" }, "Old", to)).toBe("[[Old]]");
    }
  });

  it("change in every note that links there, and in no other", () => {
    tw.wiki.addTiddler({ title: "Links", text: "See [[Old]]", tags: "x" });
    tw.wiki.addTiddler({ title: "Data", text: '{"a":"[[Old]]"}', type: "application/json" });
    tw.wiki.addTiddler({ title: "Plain", text: "Old", modified: "20200101000000000" });
    relink(tw.wiki, "Old", "New");
    expect(tw.wiki.getTiddlerText("Links")).toBe("See [[New]]");
    expect(tw.wiki.getTiddler("Links")?.fields.tags).toEqual(["x"]);
    expect(tw.wiki.getTiddlerText("Data")).toBe('{"a":"[[Old]]"}');
    expect((tw.wiki.getTiddler("Plain")?.fields.modified as Date).getUTCFullYear()).toBe(2020);
  });
});

/** @vitest-environment node (boots real TiddlyWiki) */
describe("links in a drawing", () => {
  const DRAWING = "application/vnd.excalidraw+json";
  const titles = ["Target note", 'He said "x"', "A [b] {c} | d", "Заметка 日本語", "100% done"];
  const scene = (...elements: object[]) => JSON.stringify({ type: "excalidraw", version: 2, elements });
  const box = (id: string, link: string, more: object = {}) => ({ id, type: "rectangle", link, ...more });
  const draw = (text: string) => tw.wiki.addTiddler({ title: "L", type: DRAWING, text });

  beforeEach(() => {
    const entry = new URL("../tiddly-excalidraw/parser.ts", import.meta.url).pathname;
    const built = buildSync({ entryPoints: [entry], bundle: true, format: "cjs", write: false });
    new Function("exports", built.outputFiles[0].text)((tw as unknown as { Wiki: { parsers: object } }).Wiki.parsers);
  });

  it("are backlinks of the notes its elements point at, and of no other", () => {
    for (const title of [...titles, 'Say "hi"', "Gone"]) tw.wiki.addTiddler({ title, text: "" });
    draw(
      scene(
        box("a", "#Target note"),
        ...titles.slice(1).map((title, i) => box(`b${i}`, `#${encodeURIComponent(title)}`)),
        box("typedInEditor", "#Say &quot;hi&quot;"),
        box("c", "#Gone", { isDeleted: true }),
        box("d", "https://example.com/#Gone"),
      ),
    );
    for (const title of [...titles, 'Say "hi"']) expect(tw.wiki.getTiddlerBacklinks(title)).toEqual(["L"]);
    expect(tw.wiki.getTiddlerBacklinks("Gone")).toEqual([]);

    draw(scene(box("a", "#Gone")));
    expect(tw.wiki.getTiddlerBacklinks("Gone")).toEqual(["L"]);
    expect(tw.wiki.getTiddlerBacklinks("Target note")).toEqual([]);
    draw("<<<<<<< not a scene");
    expect(tw.wiki.getTiddlerBacklinks("Gone")).toEqual([]);
  });

  it("follow a renamed note, and the drawing keeps its fields", () => {
    tw.wiki.addTiddler({ title: "L", type: DRAWING, text: scene(box("a", "#Old"), box("b", "#Old")), tags: "x" });
    tw.wiki.addTiddler({ title: "Other", type: DRAWING, text: scene(box("a", "#Older")) });
    const add = vi.spyOn(tw.wiki, "addTiddler");
    relink(tw.wiki, "Old", "New");
    expect(add).toHaveBeenCalledTimes(1);
    expect(tw.wiki.getTiddlerText("L")).toBe(scene(box("a", "#New"), box("b", "#New")));
    expect(tw.wiki.getTiddler("L")?.fields.tags).toEqual(["x"]);
  });

  it("are read once for a text, and not at all to show it", () => {
    const text = scene(box("a", "#Once"));
    const parse = vi.spyOn(JSON, "parse");
    const reads = () => parse.mock.calls.filter(([value]) => value === text).length;
    const [widget] = tw.wiki.parseText(DRAWING, text).tree;
    expect(widget.type).toBe("excalidraw");
    expect(reads()).toBe(0);
    draw(text);
    tw.wiki.getTiddlerBacklinks("Once");
    tw.wiki.addTiddler({ title: "L", type: DRAWING, text, tags: "x" });
    expect(tw.wiki.getTiddlerBacklinks("Once")).toEqual(["L"]);
    expect(reads()).toBe(1);
    parse.mockRestore();
  });
});

describe("drawing links to a renamed note", () => {
  const TYPE = "application/vnd.excalidraw+json";
  const scene = (link: string | null) => ({
    type: "excalidraw",
    version: 2,
    later: { link: "#Old" },
    elements: [
      { id: "a", link, customData: { link: "#Old", label: "#Old" } },
      { id: "b", link: "https://example.com/#Old" },
      { id: "c", link: "#Older" },
    ],
    appState: { gridSize: null },
    files: {},
  });
  const json = (link: string | null) => JSON.stringify(scene(link), null, 2);
  const drawing = (text: string, from = "Old", to = "New") => relinkText(tw.wiki, { text, type: TYPE }, from, to);

  it("point at the new title, and nothing else in the scene changes", () => {
    expect(drawing(json("#Old"))).toBe(json("#New"));
    const compact = JSON.stringify(scene("#Old"));
    expect(drawing(`${compact}\n`)).toBe(`${JSON.stringify(scene("#New"))}\n`);
  });

  it.each([
    ["#Old%20plan", "Old plan", "New plan", "#New plan"],
    ["#&quot;Old&quot;", '"Old"', "New", "#New"],
    ["#Old", "Old", 'Say "hi"', "#Say %22hi%22"],
    ["#Old", "Old", "100%25", "#100%2525"],
    ["#Caf%C3%A9", "Café", "Thé", "#Thé"],
  ])("read and write the link %s", (link, from, to, written) => {
    expect(drawing(json(link), from, to)).toBe(json(written));
  });

  const { sanitizeUrl: asExcalidrawStores } = createRequire(import.meta.url)("@braintree/sanitize-url");

  it.each([
    "JavaScript: The Good Parts",
    "Database: schema",
    "Data: Q3",
    "vbscript: notes",
    "Data&colon;Q3",
    "a&#47;b",
    "a&Tab;b",
    "a&newline;b",
    "Family \u{1F468}\u200D\u{1F469}",
  ])("write a link to %j that Excalidraw keeps", (to) => {
    const written = JSON.parse(drawing(json("#Old"), "Old", to)).elements[0].link;
    expect(asExcalidrawStores(written)).toBe(written);
    expect(decodeURIComponent(written.slice(1))).toBe(to);
  });

  it("leave a drawing that cannot be parsed, or has no such link, as it is", () => {
    for (const text of ['{"elements":[{"link":"#Old"}', '{"link":"#Old"}', '{"elements":[null]}', json("#Other")]) {
      expect(drawing(text)).toBe(text);
    }
  });
});
