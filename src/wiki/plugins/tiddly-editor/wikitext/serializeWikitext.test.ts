import { describe, expect, it } from "vitest";

import { parseWikitextToDoc } from "./parseWikitext";
import { serializeDocToWikitext } from "./serializeWikitext";
import type { WikiNodeJSON } from "./types";

function roundTrip(text: string): string {
  return serializeDocToWikitext(parseWikitextToDoc(text));
}

describe("serializeDocToWikitext", () => {
  it("round-trips a paragraph with inline marks", () => {
    expect(roundTrip("Hello ''world'' and //friends//.")).toBe("Hello ''world'' and //friends//.");
  });

  it("round-trips headings", () => {
    expect(roundTrip("!! Section Title")).toBe("!! Section Title");
  });

  it("round-trips a horizontal rule", () => {
    expect(roundTrip("---")).toBe("---");
  });

  it("round-trips a code block with language", () => {
    expect(roundTrip("```js\nconst a = 1;\n```")).toBe("```js\nconst a = 1;\n```");
  });

  it("round-trips a flat bullet list", () => {
    expect(roundTrip("* one\n* two")).toBe("* one\n* two");
  });

  it("round-trips nested lists across mixed marker types", () => {
    expect(roundTrip("* parent\n*# child")).toBe("* parent\n*# child");
  });

  it("round-trips definition lists", () => {
    expect(roundTrip("; Term\n: Description")).toBe("; Term\n: Description");
  });

  it("round-trips list-style blockquotes", () => {
    expect(roundTrip("> quoted line")).toBe("> quoted line");
  });

  it("round-trips a fenced quoteblock", () => {
    expect(roundTrip("<<<\n! Nested heading\n<<<")).toBe("<<<\n! Nested heading\n<<<");
  });

  it("round-trips a table with a header row", () => {
    expect(roundTrip("|!Name|!Age|\n|Alice|30|")).toBe("|!Name|!Age|\n|Alice|30|");
  });

  it("round-trips a raw HTML block verbatim", () => {
    const html = '<div class="callout">\n<p>Hi</p>\n</div>';
    expect(roundTrip(html)).toBe(html);
  });

  it("round-trips a widget block with nested content", () => {
    const wikitext = '<$list filter="[tag[done]]">\n* nested item\n</$list>';
    expect(roundTrip(wikitext)).toBe(wikitext);
  });

  it("expands a self-closing widget block to an explicit open/close pair", () => {
    expect(roundTrip('<$macrocall $name="my-macro"/>')).toBe('<$macrocall $name="my-macro">\n</$macrocall>');
  });

  it("round-trips a macro call block", () => {
    expect(roundTrip('<<now "YYYY">>')).toBe('<<now "YYYY">>');
  });

  it("round-trips a transclusion block", () => {
    expect(roundTrip("{{MyTiddler||MyTemplate}}")).toBe("{{MyTiddler||MyTemplate}}");
  });

  it("round-trips an outline block as its own node type, not a generic widget block", () => {
    expect(roundTrip("<$tiddly-bullets-outline/>")).toBe("<$tiddly-bullets-outline/>");
  });

  it("round-trips a leading pragma prefix", () => {
    const wikitext = "\\define my-macro(a)\n$a$\n\\end\n\n! Body";
    expect(roundTrip(wikitext)).toBe(wikitext);
  });

  it("round-trips an inline image", () => {
    expect(roundTrip("[img[Alt text|images/logo.png]]")).toBe("[img[Alt text|images/logo.png]]");
  });

  it("round-trips a link", () => {
    expect(roundTrip("[[Some Page]]")).toBe("[[Some Page]]");
    expect(roundTrip("[[Label|Some Page]]")).toBe("[[Label|Some Page]]");
  });

  it("round-trips a task list and its nested tasks", () => {
    const wikitext = "* [ ] open\n** [x] done\n* [x] ''bold''";
    expect(parseWikitextToDoc(wikitext).content[0].type).toBe("taskList");
    expect(roundTrip(wikitext)).toBe(wikitext);
  });

  it("splits a list where its items change between task and bullet", () => {
    const { content } = parseWikitextToDoc("* [ ] open\n* plain");
    expect(content.map((node) => node.type)).toEqual(["taskList", "bulletList"]);
    expect(roundTrip("* [ ] open\n* plain")).toBe("* [ ] open\n* plain");
  });

  it("round-trips a line break inside a paragraph", () => {
    expect(roundTrip("one<br>two")).toBe("one<br>two");
  });
});

const text = (value: string): WikiNodeJSON => ({ type: "text", text: value });
const lead: WikiNodeJSON = { type: "paragraph", content: [text("lead")] };

const BLOCKS: WikiNodeJSON[] = [
  { type: "paragraph", content: [text("KEEP")] },
  { type: "heading", attrs: { level: 2 }, content: [text("KEEP")] },
  { type: "codeBlock", content: [text("first\nKEEP")] },
  { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [text("KEEP")] }] }] },
  { type: "taskList", content: [{ type: "taskItem", content: [{ type: "paragraph", content: [text("KEEP")] }] }] },
  { type: "blockquote", content: [{ type: "paragraph", content: [text("KEEP")] }] },
  { type: "quoteblock", content: [{ type: "paragraph", content: [text("KEEP")] }] },
  {
    type: "table",
    content: [
      { type: "tableRow", content: [{ type: "tableCell", content: [{ type: "paragraph", content: [text("KEEP")] }] }] },
    ],
  },
  { type: "paragraph", content: [{ type: "image", attrs: { src: "KEEP" } }] },
  { type: "transcludeBlock", attrs: { title: "KEEP" } },
  { type: "htmlBlock", attrs: { source: "<div>KEEP</div>" } },
];

const CONTAINERS: Record<string, (block: WikiNodeJSON) => WikiNodeJSON> = {
  "the note": (block) => block,
  "a bullet": (block) => ({ type: "bulletList", content: [{ type: "listItem", content: [lead, block] }] }),
  "a task": (block) => ({ type: "taskList", content: [{ type: "taskItem", content: [lead, block] }] }),
  "a quote": (block) => ({ type: "blockquote", content: [lead, block] }),
  "a quote in a bullet": (block) => ({
    type: "bulletList",
    content: [{ type: "listItem", content: [lead, { type: "blockquote", content: [block] }] }],
  }),
  "a fenced quote": (block) => ({ type: "quoteblock", content: [block] }),
  "a table cell": (block) => ({
    type: "table",
    content: [{ type: "tableRow", content: [{ type: "tableCell", content: [lead, block] }] }],
  }),
  "a widget": (block) => ({ type: "widgetBlock", attrs: { tag: "list", attrsSource: "" }, content: [block] }),
};

describe.each(Object.entries(CONTAINERS))("saving a block inside %s", (_name, wrap) => {
  it.each(BLOCKS.map((block) => [block.type, block] as const))("keeps the text of a %s", (_type, block) => {
    const saved = serializeDocToWikitext({ type: "doc", content: [wrap(block)] });
    expect(saved).toContain("KEEP");
    expect(JSON.stringify(parseWikitextToDoc(saved))).toContain("KEEP");
  });
});

it("keeps a heading in a quote a heading", () => {
  const heading = { type: "heading", attrs: { level: 1 }, content: [text("Title")] };
  const saved = serializeDocToWikitext({ type: "doc", content: [{ type: "blockquote", content: [heading] }] });
  expect(saved).toBe("<<<\n! Title\n<<<");
});

type Styled = [text: string, ...marks: string[]];

const HOME = { type: "link", attrs: { href: "Home" } };
const styled = ([value, ...marks]: Styled): WikiNodeJSON => ({
  type: "text",
  text: value,
  marks: marks.map((mark) => (mark === "link" ? HOME : { type: mark })),
});
const save = (...spans: Styled[]): string =>
  serializeDocToWikitext({ content: [{ type: "paragraph", content: spans.map(styled) }] });

describe("saving marks", () => {
  it.each([
    "//''x''//",
    "''don't'' stop",
    "''a //b __c__ d// e'' f",
    "''a //b//''//c//",
    "https://a.b and https://c.d",
    "''see https://a.b now''",
    "``a ` b`` and ''a `b` c''",
    "''[[Home]]'' and //[[the ''page''|Home]]//",
    "''a<br>b'' and ''[img[x]]''",
    "''a // b''",
    "@@.cls a ''b''@@",
  ])("gives %s back unchanged", (source) => {
    expect(parseWikitextToDoc(source).content[0].type).toBe("paragraph");
    expect(roundTrip(source)).toBe(source);
  });

  it.each([
    ["''a ''//''b''//'' c''", "''a //b// c''"],
    ["//''Note''//// the rest//", "//''Note'' the rest//"],
    ["''//a//''", "//''a''//"],
    ["``a``", "`a`"],
  ])("opens %s as text and saves the same marks", (source, saved) => {
    expect(parseWikitextToDoc(source).content[0].type).toBe("paragraph");
    expect(roundTrip(source)).toBe(saved);
    expect(roundTrip(saved)).toBe(saved);
  });

  it("keeps a paragraph whole when nesting its marks another way would move them", () => {
    const source = "''a/''//''b''//";
    expect(parseWikitextToDoc(source).content).toEqual([{ type: "htmlBlock", attrs: { source } }]);
  });

  it("nests marks around the longest stretch, whatever order the editor lists them in", () => {
    expect(save(["a ", "italic"], ["b", "bold", "italic"], [" c", "italic"])).toBe("//a ''b'' c//");
    expect(save(["a", "bold", "italic"], [" b", "italic"])).toBe("//''a'' b//");
  });

  it("puts marks around a link, because TiddlyWiki shows them as text inside one", () => {
    expect(save(["x", "link", "bold"])).toBe("''[[x|Home]]''");
    expect(save(["a ", "link"], ["b", "link", "italic"])).toBe("[[a |Home]]//[[b|Home]]//");
  });

  it("saves code that holds a backtick", () => {
    expect(save(["a ` b", "code"])).toBe("``a ` b``");
  });

  it("saves an address so that it does not swallow the end of a mark", () => {
    const saved = save(["see https://a.b", "italic"], [" now"]);
    expect(saved).toBe("//see [[https://a.b]]// now");
    expect(roundTrip(saved)).toBe(saved);
    expect(save(["$:/SiteTitle", "italic"])).toBe("//[[$:/SiteTitle]]//");
    expect(save(["https://a.b", "bold"])).toBe("''https://a.b''");
  });
});
