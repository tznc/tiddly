import { createRequire } from "node:module";
import path from "node:path";
import { buildSync } from "esbuild";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseTwList } from "../shared-tags";
import { readTiles } from "../tiddly-dashboard/dashboard-core";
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

  it("include an embed with spaces around its title, and a very long one costs little", () => {
    expect(markdown("{{ Old }} {{Old!!caption}} {{Older}}")).toBe("{{ New }} {{New!!caption}} {{Older}}");
    const long = `{{a${" ".repeat(100_000)}b}}`;
    const start = performance.now();
    expect(markdown(long)).toBe(long);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("leave code, longer titles and web links as they are", () => {
    const text = "`[[Old]]` [[Older]] [[Old|https://example.com]] Old\n\n```\n[[Old]]\n```\n";
    expect(wikitext(text)).toBe(text);
    const source = "`[a](#Old)` [b](#Older) Old\n\n```\n[c](#Old)\n```\n";
    expect(markdown(source)).toBe(source);
  });

  it("point at the new title in Markdown and keep their labels", () => {
    expect(markdown("[a](#Old) [Old](<#Old>)\n\n- [[Old]] [[c|Old]]\n", "New note")).toBe(
      "[a](#New%20note) [New note](<#New note>)\n\n- [[New note]] [[c|New note]]\n",
    );
  });

  it("find an encoded title in Markdown", () => {
    expect(relinkText(tw.wiki, { text: "[a](#Old%20plan)", type: "text/x-markdown" }, "Old plan", "New")).toBe(
      "[a](#New)",
    );
  });

  it("in the plain Markdown forms follow the note, which has its new title by then", () => {
    tw.wiki.addTiddler({ title: "New note.png", text: "" });
    expect(
      relinkText(
        tw.wiki,
        {
          text: "[a](Old%20note.png) ![b](<Old note.png>) [c](<Old note.png>) `[d](Old%20note.png)`",
          type: "text/markdown",
        },
        "Old note.png",
        "New note.png",
      ),
    ).toBe("[a](New%20note.png) ![b](<New note.png>) [c](<New note.png>) `[d](Old%20note.png)`");
  });

  it("change in a note that has only plain forms, which TiddlyWiki no longer reads as links", () => {
    tw.wiki.addTiddler({ title: "Links", text: "![](Old) [a](Old)", type: "text/x-markdown" });
    tw.wiki.addTiddler({ title: "New", text: "" });
    relink(tw.wiki, "Old", "New");
    expect(tw.wiki.getTiddlerText("Links")).toBe("![](New) [a](New)");
  });

  it.each([
    ["![p](Old%20\\(2\\).png)", "![p](New.png)"],
    ["![m](Old%20(2).png)", "![m](New.png)"],
    ["[![i](Old%20(2).png)](<#Old (2).png>)", "[![i](New.png)](<#New.png>)"],
    ["[o](<#Old (2).png>) [m](Old%20(2).png)", "[o](<#New.png>) [m](New.png)"],
  ])("follow a name with parentheses: %s", (text, expected) => {
    tw.wiki.addTiddler({ title: "New.png", text: "" });
    expect(relinkText(tw.wiki, { text, type: "text/x-markdown" }, "Old (2).png", "New.png")).toBe(expected);
  });

  it.each([
    ["Plan (2).png", "![p](Plan%20\\(2\\).png)"],
    ["2) Plan.png", "![p](2\\)%20Plan.png)"],
    ["a)b", "![p](a\\)b)"],
    ["a\\b.png", "![p](a%5Cb.png)"],
  ])("write a picture that the next rename finds again: %s", (title, written) => {
    tw.wiki.addTiddler({ title, text: "" });
    expect(markdown("![p](Old)", title)).toBe(written);
    tw.wiki.addTiddler({ title: "Next", text: "" });
    expect(relinkText(tw.wiki, { text: written, type: "text/x-markdown" }, title, "Next")).toBe("![p](Next)");
  });

  it.each([
    ["[x](Old 'tip')", "[x](New 'tip')"],
    ["[x](Old (tip))", "[x](New (tip))"],
    ["[see [1]](Old)", "[see [1]](New)"],
    ["[x]( Old )", "[x](New)"],
    ["[x][r]\n\n[r]: Old", "[x][r]\n\n[r]: New"],
    ["[x][r]\n\n[r]: #Old 'tip'", "[x][r]\n\n[r]: #New 'tip'"],
    ["![x][r]\n\n[r]: Old", "![x][r]\n\n[r]: New"],
  ])("follow %s", (text, expected) => {
    tw.wiki.addTiddler({ title: "New", text: "" });
    expect(markdown(text)).toBe(expected);
  });

  it.each([
    "intro about Old[^1]\n\n[^1]: Old",
    "    [link](Old)\n    handlers[0](Old)",
    "    [[Old]] [a](#Old)",
    "<pre>\n[x](Old)\n</pre>",
    "<!-- [c](Old) -->",
    "> ~~~\n> arr[i](Old)\n> ~~~",
    "literal \\[a](Old) text",
    "some prose\n[TODO]: Old\nmore",
  ])("leave text that is not a link: %j", (text) => {
    tw.wiki.addTiddler({ title: "New", text: "" });
    expect(markdown(text)).toBe(text);
    expect(markdown(`${text}\n\n[a](Old)`)).toBe(`${text}\n\n[a](New)`);
  });

  it("follow where they can, past a plain link with a two-line title that stays", () => {
    tw.wiki.addTiddler({ title: "New", text: "" });
    expect(markdown('[a](Old "two\nlines") [o](<#Old>)')).toBe('[a](Old "two\nlines") [o](<#New>)');
  });

  it("keep a table cell whole when the new title has a pipe", () => {
    tw.wiki.addTiddler({ title: "a|b", text: "" });
    const table = (link: string) => `| k |\n| --- |\n| ${link} |`;
    expect(markdown(table("[x](Old) [Old](<#Old>)"), "a|b")).toBe(table("[x](a%7Cb) [a\\|b](<#a%7Cb>)"));
    expect(markdown("![p](Old)", "a|b")).toBe("![p](a%7Cb)");
  });

  const forms = (bare: string, angle: string) =>
    `[a](${bare}) [b](<${angle}>) [c](<#${angle}>) [d](#${bare})\n\n| k |\n| --- |\n| [t](${bare}) ![u](<${angle}>) |\n\n![e](${bare}) [f][r] [g][s]\n\n[r]: ${bare}\n[s]: <${angle}>`;
  const rename = (text: string, from: string, to: string) => {
    tw.wiki.addTiddler({ title: to, text: "" });
    return relinkText(tw.wiki, { text, type: "text/x-markdown" }, from, to);
  };

  it.each([
    ["New Note", "New%20Note", "New Note"],
    ["Café", "Café", "Café"],
    ["a|b (1) [x]", "a%7Cb%20\\(1\\)%20[x]", "a%7Cb (1) [x]"],
    ["100% #2", "100%25%20%232", "100%25 %232"],
    ["`t` &amp; <u>", "%60t%60%20%26amp;%20%3Cu%3E", "%60t%60 %26amp; %3Cu%3E"],
  ])("keep the form of each link to %s, and the next rename finds them", (title, bare, angle) => {
    const written = rename(forms("Old%20Note", "Old Note"), "Old Note", title);
    expect(written).toBe(forms(bare, angle));
    expect(rename(written, title, "Old Note")).toBe(forms("Old%20Note", "Old Note"));
  });

  it.each([
    ["Data: chart", "Data:%20chart"],
    ["https://a.co/x", "https://a.co/x"],
    ["$:/x", "$:/x"],
  ])('add "#" where a plain address would not name %s', (title, bare) => {
    const written = rename("[a](Old%20Note) ![b](<Old Note>)\n\n[x][r]\n\n[r]: Old%20Note", "Old Note", title);
    expect(written).toBe(`[a](#${bare}) ![b](<#${title}>)\n\n[x][r]\n\n[r]: #${bare}`);
    expect(rename(written, title, "Last")).toBe("[a](#Last) ![b](<#Last>)\n\n[x][r]\n\n[r]: #Last");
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

/** @vitest-environment node (boots real TiddlyWiki) */
describe("dashboard tiles that name a renamed note", () => {
  const board = (...tiles: string[]) => ["<$tiddly-dashboard>", ...tiles, "</$tiddly-dashboard>"].join("\n");
  const rename = (to: string, text: string, title = "Board", type = "text/vnd.tiddlywiki") => {
    tw.wiki.addTiddler({ title, text, type });
    relink(tw.wiki, "Old", to);
    return tw.wiki.getTiddlerText(title);
  };

  it("point at the new title", () => {
    const tiles = ['<$tile note="Old" title="Old"/>', "<$tile show='Old' size=\"wide\"/>"];
    const links = '<$tile links="[[Old]] Older [[Old news]] https://example.com/Old"/>';
    expect(rename("New", board(...tiles, links, '<$tile note="Older"/>'))).toBe(
      board(
        '<$tile note="New" title="Old"/>',
        '<$tile show="New" size="wide"/>',
        '<$tile links="New Older [[Old news]] https://example.com/Old"/>',
        '<$tile note="Older"/>',
      ),
    );
  });

  it.each(["My reading list", 'The "best" ones', "Tom's", `The "best" of Tom's lists`, "Plans [2026]"])(
    "keep the title %s whole",
    (to) => {
      const text = String(rename(to, board('<$tile note="Old"/>', '<$tile links="Old"/>')));
      const [note, links] = readTiles(tw.wiki.parseText("text/vnd.tiddlywiki", text).tree);
      expect(note?.note).toBe(to);
      expect(parseTwList(links?.links)).toEqual([to]);
    },
  );

  it("keep a title that their attribute cannot hold", () => {
    const quotes = board('<$tile note="Old"/>');
    expect(rename(`Tom's "best"`, quotes)).toBe(quotes);
    tw.wiki.addTiddler({ title: "Links", text: board('<$tile links="Old"/>') });
    relink(tw.wiki, "Old", "A [[b]] c");
    expect(tw.wiki.getTiddlerText("Links")).toBe(board('<$tile links="Old"/>'));
  });

  it("are rewritten on a customised Home, and in no other system tiddler or code sample", () => {
    const home = "$:/plugins/tiddly-home/ui/HomeView";
    expect(rename("New", board('<$tile note="Old"/>'), home)).toBe(board('<$tile note="New"/>'));
    const text = board('<$tile note="Old"/>');
    expect(rename("New", text, "$:/plugins/x/board")).toBe(text);
    const prose = '`<$tile note="Old"/>` Old <$tile note={{!!Old}}/>';
    expect(rename("New", prose, "Prose")).toBe(prose);
    const markdownNote = '```\n<$tile note="Old"/>\n```\n';
    expect(rename("New", markdownNote, "Md", "text/x-markdown")).toBe(markdownNote);
  });
});
