import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

import { markdownStorageFields, normalizeRenderedHtml, wikitextToMarkdown, type RenderText } from "./toMarkdown";

const require = createRequire(import.meta.url);

type Tw = {
  preloadTiddlers: Record<string, string>[];
  boot: { argv: string[]; boot(callback: () => void): void };
  wiki: { renderText(outputType: string, textType: string, text: string): string };
};

let render: RenderText;

const appTemplateTiddler = (fileName: string): Record<string, string> => {
  const source = readFileSync(path.join(__dirname, "../../../template/tiddlers", fileName), "utf8");
  const [header, text] = source.split("\n\n");
  const fields = Object.fromEntries(header.split("\n").map((line) => line.split(/:\s?(.*)/s).slice(0, 2)));
  return { ...fields, text: text.trim() };
};

beforeAll(async () => {
  const tw = require("tiddlywiki").TiddlyWiki() as Tw;
  tw.preloadTiddlers = [appTemplateTiddler("$__config_markdown_renderWikiText.tid")];
  tw.boot.argv = ["+plugins/tiddlywiki/markdown", "--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  render = (text, type) => tw.wiki.renderText("text/html", type, text);
});

const convert = (text: string) => markdownStorageFields("Note", { text, type: "text/vnd.tiddlywiki" }, render);

/** @vitest-environment node (boots real TiddlyWiki with its Markdown plugin to compare rendering) */
describe("wikitextToMarkdown", () => {
  it.each([
    ["''bold'' //italic// ~~strike~~ `code`", "**bold** *italic* ~~strike~~ `code`"],
    ["! Title\n\n!! Sub", "# Title\n\n## Sub"],
    ["* a\n** b\n* c", "- a\n  - b\n- c"],
    ["# one\n## nested\n# two", "1. one\n   1. nested\n1. two"],
    ["[[Some Note]] and [[label|Other Note]]", "[Some Note](<#Some Note>) and [label](<#Other Note>)"],
    ["[[site|https://x.com]]", "[site](https://x.com)"],
    ["see https://x.com/a_b now", "see <https://x.com/a_b> now"],
    ["```js\nlet x = 1;\n```", "```js\nlet x = 1;\n```"],
    ["---", "---"],
    ["|!A|!B|\n|1|2|", "| A | B |\n| --- | --- |\n| 1 | 2 |"],
    ["2*3 and a_b [x]", "2\\*3 and a\\_b \\[x\\]"],
  ])("converts %j", (wikitext, markdown) => {
    expect(wikitextToMarkdown(wikitext)).toBe(markdown);
  });

  it.each([
    ["transclusion", "Intro {{Other}}"],
    ["filtered transclusion", "{{{ [tag[x]] }}}"],
    ["macro call", "<<toc-selective-expandable>>"],
    ["widget", '<$list filter="[tag[x]]"/>'],
    ["html", "<div>x</div>"],
    ["pragma", "\\define m() x\n\n<<m>>"],
    ["underline", "__u__"],
    ["superscript", "x^^2^^"],
    ["subscript", "H,,2,,O"],
    ["highlight", "@@hi@@"],
    ["quoteblock", "<<<\nquoted\n<<<"],
    ["definition list", "; term\n: def"],
  ])("refuses %s", (_label, wikitext) => {
    expect(wikitextToMarkdown(wikitext)).toBeNull();
  });
});

describe("normalizeRenderedHtml", () => {
  it("ignores the markdown wrapper, classes, whitespace and table sections", () => {
    expect(normalizeRenderedHtml('<div class="markdown">\n<p><code class="_codified_">c</code>\n</p>\n</div>')).toBe(
      "<p><code>c</code></p>",
    );
    expect(normalizeRenderedHtml('<table><thead><tr class="evenRow"><th>A</th></tr></thead></table>')).toBe(
      "<table><tr><th>A</th></tr></table>",
    );
  });
});

describe("markdownStorageFields (round-trip with real TiddlyWiki rendering)", () => {
  it.each([
    "''bold'' //italic// ~~strike~~ `code`",
    "! Title\n\nSome text\nover two lines.\n\n!! Sub",
    "* a\n** b\n* c",
    "# one\n## nested\n# two",
    "[[Some Note]] and [[label|Other Note]] and [[site|https://x.com]]",
    "see https://x.com/a_b now",
    "```js\nlet x = 1;\n```",
    "above\n\n---\n\nbelow",
    "|!A|!B|\n|1|2|",
    "2*3 and a_b [x] # not a heading",
  ])("converts %j to Markdown that renders the same", (wikitext) => {
    const fields = convert(wikitext);
    expect(fields).not.toBeNull();
    expect(fields!.type).toBe("text/x-markdown");
    expect(normalizeRenderedHtml(render(fields!.text, "text/x-markdown"))).toBe(
      normalizeRenderedHtml(render(wikitext, "text/vnd.tiddlywiki")),
    );
  });

  it("saves a task list as Markdown tasks", () => {
    expect(wikitextToMarkdown("* [ ] open\n** [x] done")).toBe("- [ ] open\n  - [x] done");
    const saved = markdownStorageFields("Tasks", { title: "Tasks", text: "* [ ] open" }, render);
    expect(saved?.text).toBe("- [ ] open");
  });

  it("keeps wikitext whose Markdown would render differently", () => {
    expect(convert("> quoted line")).toBeNull();
    expect(convert("''bold //nested//''")).toBeNull();
  });

  it("keeps other fields and drops nothing", () => {
    const fields = markdownStorageFields("Note", { text: "''b''", tags: "x [[y z]]", color: "red" }, render);
    expect(fields).toEqual({ text: "**b**", tags: "x [[y z]]", color: "red", type: "text/x-markdown" });
  });

  it.each([
    ["system tiddler", "$:/my/note", { text: "plain" }],
    ["plugin", "Plug", { text: "{}", "plugin-type": "plugin" }],
    ["draft", "Draft of 'Note'", { text: "plain", "draft.of": "Note" }],
    ["JavaScript", "code.js", { text: "x", type: "application/javascript" }],
    ["CSS", "Style", { text: "p{}", type: "text/css" }],
    ["JSON", "Data", { text: "{}", type: "application/json" }],
    ["image", "Pic", { text: "AAAA", type: "image/png" }],
    ["already Markdown", "Md", { text: "# x", type: "text/x-markdown" }],
  ])("leaves a %s alone", (_label, title, fields) => {
    expect(markdownStorageFields(title, fields as Record<string, string>, render)).toBeNull();
  });

  it("converts an untyped tiddler, which TiddlyWiki treats as wikitext", () => {
    expect(markdownStorageFields("Note", { text: "''b''" }, render)?.text).toBe("**b**");
  });
});

describe("a link to a title that ends in a space", () => {
  it.each(["* [[trail ]]", "[[label|trail  ]]", "! Board\n\n* [[ both ]]\n* [[plain]]"])("is stored: %s", (text) => {
    const stored = markdownStorageFields("Plan", { text }, render);
    expect(stored).not.toBeNull();
    expect(stored!.text).toMatch(/%20>\)/);
  });
});
