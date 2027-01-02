// @vitest-environment node
import { createRequire } from "node:module";
import { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { beforeAll, describe, expect, it } from "vitest";

import { noteExtensions, readRichNote } from "../Editor";
import { parseWikitextToDoc } from "./parseWikitext";
import { readsTheSame, type ParseNode } from "./roundTrip";
import { keptIndents, serializeDocToWikitext } from "./serializeWikitext";
import { wikitextToMarkdown } from "./toMarkdown";
import type { WikiNodeJSON } from "./types";

declare const $tw: {
  wiki: {
    parseText(type: string, text: string): { tree: ParseNode[] };
    renderText(output: string, type: string, text: string): string;
  };
};
const require = createRequire(import.meta.url);

type Tw = {
  preloadTiddlers: Record<string, string>[];
  boot: { argv: string[]; boot(callback: () => void): void };
};

const bootTiddlyWikiInNodeThenAddTheDomThatMarkdownNeeds = async () => {
  const tw = require("tiddlywiki").TiddlyWiki() as Tw;
  tw.preloadTiddlers = [{ title: "$:/config/markdown/renderWikiText", text: "true" }];
  tw.boot.argv = ["+plugins/tiddlywiki/markdown", "+plugins/tiddlywiki/katex", "--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  const { window } = new (require("jsdom").JSDOM)("");
  Object.assign(globalThis, { $tw: tw, window, document: window.document, Node: window.Node });
};

beforeAll(bootTiddlyWikiInNodeThenAddTheDomThatMarkdownNeeds);

const keeps = (text: string, type = "text/vnd.tiddlywiki") => readRichNote("Note", { text, type }) !== undefined;

const readsAlike = (text: string, saved: string) =>
  readsTheSame(text, saved, (source) => $tw.wiki.parseText("text/vnd.tiddlywiki", source).tree);

describe("readsTheSame", () => {
  it.each([
    ["buttons and text on one line", "Start\n\n<$button>One</$button> KEEP\n\nLast", "Start\n\n<$button>One</$button>"],
    ["words after a list widget", "<$list filter='[tag[x]]'><$link/></$list> KEEP", "<$list filter='[tag[x]]'/>"],
    ["the author of a quote", "<<<\nQuoted\n<<< Author", "<<<\nQuoted\n<<<"],
    ["hard line breaks", '"""\nOne\nTwo\n"""', '""" One Two """'],
    ["the lines of a formula, with no maths plugin on", "$$\na\nb\n$$", "$$ a b $$"],
    ["a widget that shows its title when empty", "<$link/>", "<$link>\n</$link>"],
    ["text that shows only after a click", "<$reveal state='x'>A</$reveal>", "<$reveal state='x'/>"],
    ["bold words", "a ''b'' c", "a b c"],
    ["words in a comment", "Start <!-- one\ntwo --> end", "Start  end"],
    ["a table class", "|striped|k\n|a|b|", "|a|b|"],
    ["a list", "* a\n\n# one", "* a"],
  ])("sees the loss of %s", (_label, text, saved) => {
    expect(readsAlike(text, saved)).toBe(false);
    expect(readsAlike(text, `${text}\n`)).toBe(true);
  });

  it("ignores white space that never shows", () => {
    expect(readsAlike("One\ntwo  three\n\n\n* a\n*  b", "One two three\n\n* a\n* b")).toBe(true);
  });
});

describe("readRichNote", () => {
  it.each([
    ["a macro over two lines", "Total <<sum\n1 2>> today"],
    ["a macro as the attribute of a widget", "Go <$link to=<<x>>>there</$link>"],
    ["a transclusion in a list", "* {{Note!!status}}\n* other"],
    ["two transclusions on one line", "{{One}} and {{Two}}"],
    ["a filter", "{{{ [tag[x]] }}}"],
    ["a widget in a table", "|!Name|!Done|\n|a|<$checkbox tag='done'/>|"],
    ["HTML in a sentence", "Press <kbd>Enter</kbd> now"],
    ["an [ext[]] link", "Go to [ext[the site|https://example.com]]"],
    ["an image with a size", "[img width=32 [x.png]]"],
    ["a formula of the maths plugin", "Euler: $$e^{i\\pi}+1=0$$"],
    ["a condition", "<% if [tag[x]] %>yes<% endif %>"],
    ["a white space rule", "\\whitespace trim\n\nText"],
  ])("refuses %s, which would show as source", (_label, text) => {
    expect(keeps(text)).toBe(false);
  });

  it.each([
    ["a transclusion", "Status: {{Note!!status}}"],
    ["a formula of the maths plugin", "Euler: $$e^{i\\pi}$$"],
  ])("refuses %s in a Markdown sentence", (_label, text) => {
    expect(keeps(text, "text/x-markdown")).toBe(false);
  });

  it.each([
    ["a macro in a sentence", "Total <<sum 1 2>> today"],
    ["a macro in a heading", "! Notes for <<now YYYY>>"],
    ["a macro around marked words", "See <<ref \"''Dune'' p. 3\">> there"],
    ["two macros on one line", "<<tag one>> and <<tag two>>"],
    ["a macro inside bold words", "''it's <<x>>''"],
    ["a macro in a list and a table", "* <<x>>\n\n|a <<y>>|b|"],
    ["words that only look like syntax", "Use <name> -- 2 < 3 && 5 > 4 {x} [y] CamelCase ~NotALink $5 & co"],
    ["source in code", "Write `<<now>>` or:\n\n```\n{{Note}} <$list/>\n```"],
    ["other alphabets", "日本語のノート。 Привет, мир"],
    ["formatting inside formatting", "//''both''// and ''//both//''"],
  ])("keeps the rich editor for %s", (_label, text) => {
    expect(keeps(text)).toBe(true);
  });

  it.each([
    ["a widget that shows its title when empty", "<$link/>"],
    ["the lines of a formula", "$$\na\nb\n$$"],
  ])("refuses a note that would lose %s", (_label, text) => {
    expect(keeps(text)).toBe(false);
  });

  it.each([
    ["prose", "! Title\nOne line\nand the next with ''bold'' and //italic// words\n\n\nLast   words\n\n"],
    ["marks inside marks", "//''both''// and ''//both//'' and //a ''b'' c// `d`"],
    ["two kinds of list", "* a\n** b\n* c\n# one\n# two"],
    ["lists with blank lines between them", "* a\n\n* b\n\n# one\n\n; term\n: meaning"],
    ["an indented list", "Start\n\n * a\n  * b"],
    ["a table with aligned cells", "|!Name | Age|\n|Alice| 30 |"],
    ["code", "```js\nlet a = 1;\n\n  let b;\n```"],
    ["links, images and an address", "[[Note]] [[a|b]] [img[Alt|x.png]] https://example.com"],
    ["blocks that the editor has its own form for", "{{Note||Card}}\n\n<<toc>>\n\n<div>\n<b>x</b>\n</div>"],
    ["hard line breaks", '"""\nOne\nTwo\n"""'],
    ["definitions at the top", "\\define a(b) $b$\n\nText"],
    ["nothing", ""],
  ])("keeps the rich editor for %s", (_label, text) => {
    expect(keeps(text)).toBe(true);
  });

  it.each([
    ["a macro", "Total <<sum 1 2>> end"],
    ["HTML", "Press <kbd>x</kbd>"],
    ["a comment", "<!-- note to self -->\n\nText"],
    ["the address of a link around code", "See [`setup`](https://example.com)"],
    ["brackets that are not a link", "\\[\\[Other note\\]\\]"],
    ["an unused link definition", "Text\n\n[later]: https://example.com"],
    ["column alignment", "| a | b |\n| :-- | --: |\n| 1 | 2 |"],
  ])("refuses a Markdown note that would lose %s", (_label, text) => {
    expect(keeps(text, "text/x-markdown")).toBe(false);
  });

  it.each([
    ["wiki links", "See [[Other_note]], **[[a*b|c]]** and [[@smith_2024]]\n\n- [[In a list]]"],
    ["source in code", "Write `<<now>>` or:\n\n```\n{{Note}} <$list/>\n```"],
    ["prose", "Title\n===\n\nOne **bold** word\nand the next, with `code`\nand 2 < 3 [sic] a_b"],
    ["lists and tasks", "* a\n    * b\n\n1. one\n2. two\n\n- [ ] open\n- [x] done"],
    ["links and a table", "[Note](<#Some Note>) <https://example.com>\n\n|a|b|\n|-|-|\n|1|2|"],
  ])("keeps the rich editor for Markdown %s", (_label, text) => {
    expect(keeps(text, "text/x-markdown")).toBe(true);
  });
});

const text = (value: string, ...marks: string[]) => ({
  type: "text",
  text: value,
  ...(marks.length > 0 && { marks: marks.map((type) => ({ type })) }),
});
const p = (indent: number, ...content: (WikiNodeJSON | string)[]): WikiNodeJSON => ({
  type: "paragraph",
  attrs: { indent },
  content: content.map((part) => (typeof part === "string" ? text(part) : part)),
});
const h = (indent: number, value: string) => ({
  ...p(indent, value),
  type: "heading",
  attrs: { level: 2, indent },
});
const node = (type: string, indent: number, ...content: WikiNodeJSON[]) => ({
  type,
  attrs: { indent },
  content,
});
const quoted = (type: string, indent: number, value: string) => node(type, indent, p(0, value));
const codeBlock = (language: string) => ({
  ...node("codeBlock", 0, text("x")),
  attrs: { language },
});
const table = (indent: number) => node("table", indent, node("tableRow", 0, node("tableCell", 0, p(0, "cell"))));
const wrap = (level: number, body: string) => `@@margin-left:${level * 2}rem;\n${body}\n@@`;
const SIGNS = '` \'\' // __ ^^ ,, ~~ """ ``` ```c++ @@ <<< <div> {{ [[ user@@host @@.wide'
  .split(" ")
  .concat("5'' tall", "\\rules only bold");
const parse = (source: string) => $tw.wiki.parseText("text/vnd.tiddlywiki", source).tree;
const save = (content: WikiNodeJSON[]) => serializeDocToWikitext({ content }, parse);
const levelsOf = (doc: { content?: unknown }) =>
  (doc.content as WikiNodeJSON[]).map(({ attrs }) => Number(attrs?.indent ?? 0)).filter(Boolean);

function shownByTiddlyWiki(source: string) {
  const root = document.createElement("div");
  root.innerHTML = $tw.wiki.renderText("text/html", "text/vnd.tiddlywiki", source);
  const margins = [...root.querySelectorAll<HTMLElement>("[style*=margin-left]")].map(
    (el) => `${el.localName} ${el.style.marginLeft} ${el.textContent!.trim()}`,
  );
  const words = [...root.childNodes].map((child) => child.textContent).join(" ");
  return { margins, words: words.split(/\s+/).filter(Boolean).join(" ") };
}

describe("indented blocks", () => {
  it.each([
    [
      "every type, at one level and at others",
      [
        p(1, "a"),
        h(1, "b"),
        quoted("blockquote", 2, "c"),
        quoted("quoteblock", 2, "d"),
        p(0, "e"),
        table(2),
        node("horizontalRule", 6),
      ],
      `${wrap(1, "a\n\n!! b")}\n\n${wrap(2, "> c\n\n<<<\nd\n<<<")}\n\ne\n\n${wrap(2, "|cell|")}\n\n${wrap(6, "---")}`,
      ["p 2rem a", "h2 2rem b", "blockquote 4rem c", "blockquote 4rem d", "table 4rem cell", "hr 12rem "],
      "a b c d e cell",
    ],
    [
      "a paragraph that starts with a highlight",
      [p(1, text("hi", "highlight"), " there")],
      wrap(1, "<!---->@@hi@@ there"),
      ["p 2rem hi there"],
      "hi there",
    ],
  ])("saves %s, and opens it again", (_label, content, saved, margins, words) => {
    expect(save(content)).toBe(saved);
    expect(shownByTiddlyWiki(saved)).toEqual({ margins, words });
    expect(readRichNote("Note", { text: saved })?.text).toBe(saved);
  });

  const PLACES: [string, (sign: WikiNodeJSON) => WikiNodeJSON[]][] = [
    ["before", (sign) => [sign, p(1, "body"), p(2, "end")]],
    ["inside", (sign) => [p(1, "start"), { ...sign, attrs: { indent: 1 } }, p(2, "end")]],
    ["after", (sign) => [p(1, "start"), p(2, "body"), sign]],
  ];

  it.each(
    PLACES.flatMap(([place, around]) =>
      SIGNS.map((sign) => [sign, place, around(p(0, sign))] as const).concat([
        ["a c++ code block", place, around(codeBlock("c++"))],
      ]),
    ),
  )("shows the same words and TiddlyWiki's indents with %j %s an indented block", (_sign, _place, content) => {
    const saved = save(content);
    const shown = shownByTiddlyWiki(saved);
    const plain = save(
      content.map((block) => ({
        ...block,
        attrs: { ...block.attrs, indent: 0 },
      })),
    );
    expect(shown.words).toBe(shownByTiddlyWiki(plain).words);
    expect(shown.words).not.toContain("margin-left");
    const levels = levelsOf(parseWikitextToDoc(saved));
    expect(levels).toEqual(keptIndents(content, parse).filter(Boolean));
    expect(shown.margins.map((margin) => parseInt(margin.split(" ")[1]) / 2)).toEqual(levels);
    const rich = readRichNote("Note", { text: saved });
    if (rich) expect(levelsOf(rich.content)).toEqual(levels);
  });

  it("keeps the indent of the blocks around one that it cannot wrap", () => {
    const content = [p(1, "a"), p(1, "#b"), p(1, "\u00a0"), p(1, "c"), p(1, "5'' tall"), p(1, "<br>")];
    expect(keptIndents(content, parse)).toEqual([1, 0, 0, 1, 0, 0]);
    const saved = save(content);
    expect(saved).toBe(`${wrap(1, "a")}\n\n#b\n\n\u00a0\n\n${wrap(1, "c")}\n\n5'' tall\n\n<br>`);
    expect(levelsOf(parseWikitextToDoc(saved))).toEqual([1, 1]);
    expect(levelsOf(parseWikitextToDoc(`${wrap(1, "a")}\n\n${wrap(1, "b")}`))).toEqual([1]);
  });

  it.each([p(1, text(" ")), p(1, { type: "hardBreak" })])("keeps one wrapper around the blank %j", (blank) => {
    expect(save([p(1, "a"), blank, p(1, "b")])).toBe(wrap(1, "a\n\nb"));
  });

  it("keeps every empty paragraph of a note without indents", () => {
    expect(save([p(0), p(0, "a"), p(1), p(0), p(0, "b"), p(0)])).toBe("\n\na\n\n\n\n\n\nb");
  });

  it("gives a divider no indent when it moves next to an indented block", () => {
    const editor = new Editor({
      element: document.createElement("div"),
      extensions: noteExtensions("Note", false),
    });
    editor.commands.setContent({
      type: "doc",
      content: [p(2, "a"), node("horizontalRule", 0)],
    });
    const { doc, tr } = editor.state;
    const from = doc.child(0).nodeSize;
    editor.view.dispatch(tr.delete(from, from + 1).insert(0, doc.child(1)));
    expect(
      editor
        .getJSON()
        .content!.slice(0, 2)
        .map(({ attrs }) => attrs?.indent),
    ).toEqual([0, 2]);
    editor.destroy();
  });

  it("keeps the level of a block that changes type, but not in a list or code block", () => {
    const editor = new Editor({ element: document.createElement("div"), extensions: noteExtensions("Note", false) });
    const after = (value: string, command: () => void) => {
      editor.commands.setContent({ type: "doc", content: [value ? p(2, value) : p(2)] });
      command();
      return save(editor.getJSON().content as WikiNodeJSON[]);
    };
    expect(after("a", () => editor.commands.toggleBlockquote())).toBe(wrap(2, "> a"));
    expect(after("a", () => editor.commands.setHeading({ level: 2 }))).toBe(wrap(2, "!! a"));
    expect(after("a", () => editor.commands.toggleBulletList())).toBe("* a");
    expect(after("a", () => editor.commands.setCodeBlock())).toBe("```\na\n```");
    editor.destroy();
  });

  it("shows the level as a margin, and keeps it through HTML, only in the wikitext editor", () => {
    const open = (markdown: boolean) =>
      new Editor({
        element: document.createElement("div"),
        extensions: noteExtensions("Note", markdown),
      });
    const wikitext = open(false);
    wikitext.commands.setContent('<p style="margin-left: 4rem">a</p>');
    expect(wikitext.getHTML()).toBe('<p style="margin-left: 4rem;">a</p>');
    const markdown = open(true);
    expect(markdown.schema.nodes.paragraph.spec.attrs?.indent).toBeUndefined();
    wikitext.destroy();
    markdown.destroy();
  });

  it.each(["@@", "5'' tall"])("opens a wrapper after %j with no indent", (sign) => {
    const note = readRichNote("Note", { text: `${sign}\n\n${wrap(1, "body")}` });
    expect(levelsOf(note?.content ?? { content: [] })).toEqual([]);
    expect(note?.text ?? wrap(1, "body")).toContain(wrap(1, "body"));
  });

  it.each(["@@margin-left:3rem;\na\n@@", "@@margin-left:2rem;\n  a \n@@", "<<<\n@@margin-left:2rem;\na\n@@\n<<<"])(
    "reads no level in %j, which the editor never writes",
    (source) => expect(levelsOf(parseWikitextToDoc(source))).toEqual([]),
  );

  it("is not converted to Markdown", () => {
    expect(wikitextToMarkdown(wrap(1, "one"))).toBeNull();
  });
});

describe("a character that a note holds as a code", () => {
  const open = (text: string) =>
    new Editor({
      element: document.createElement("div"),
      extensions: noteExtensions("Note", false),
      content: parseWikitextToDoc(text),
    });

  it.each([
    ["! &lt;later>", "<later>"],
    ["a &lt;b&gt; &amp;lt; ''&lt;i>''", "a <b> &lt; <i>"],
    ["&#123;&#123;Secret&#125;&#125;", "{{Secret}}"],
    ["&nbsp;", "\u00a0"],
    ["! a&nbsp;&nbsp;b&#160;c", "a\u00a0\u00a0b\u00a0c"],
    ["&copy; 2026 &mdash; ''&eacute;''&#x1F600;&quot;", '© 2026 — é😀"'],
    ["&hearts;&hearts;&copy;&lt;", "♥♥©<"],
  ])("shows as the character and is saved as it was: %s", (text, shown) => {
    expect(keeps(text)).toBe(true);
    const editor = open(text);
    expect(editor.getText()).toBe(shown);
    expect(serializeDocToWikitext(editor.getJSON())).toBe(text);
    editor.destroy();
  });

  it.each(["AT&T; &nosuch; &#1;", "a&shy;b&zwnj;c&#8203;d", "a&#10;b &#xD800; &#99999999;"])(
    "stays as typed when TiddlyWiki has no such character or it cannot be seen: %s",
    (text) => {
      const editor = open(text);
      expect(editor.getText()).toBe(text);
      expect(serializeDocToWikitext(editor.getJSON())).toBe(text);
      editor.destroy();
    },
  );

  it("keeps its code through a copy, and gives it to nothing typed inside a run of them", () => {
    const editor = open("a&nbsp;&nbsp;b");
    const copied = new Editor({
      element: document.createElement("div"),
      extensions: noteExtensions("Note", false),
      content: editor.getHTML(),
    });
    expect(serializeDocToWikitext(copied.getJSON())).toBe("a&nbsp;&nbsp;b");
    editor.view.dispatch(editor.state.tr.insertText("x\u00a0", 3));
    expect(editor.getText()).toBe("a\u00a0x\u00a0\u00a0b");
    expect(serializeDocToWikitext(editor.getJSON()).startsWith("a&nbsp;x")).toBe(true);
    editor.destroy();
    copied.destroy();
  });

  it("leaves what is typed next to it as typed", () => {
    const editor = open("a &lt;");
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.atEnd(editor.state.doc)));
    editor.view.dispatch(editor.state.tr.insertText("<$list/> &"));
    expect(serializeDocToWikitext(editor.getJSON())).toBe("a &lt;<$list/> &");
    editor.destroy();
  });

  it("stays a code in Markdown storage", () => {
    expect(wikitextToMarkdown("a &lt;b")).toBe("a &lt;b");
    expect(wikitextToMarkdown("a&nbsp;b &copy;")).toBe("a&nbsp;b &copy;");
  });

  it("stays as written in code and links, where TiddlyWiki shows the code", () => {
    const editor = open("`&lt;` [[&lt;]]");
    expect(editor.getText()).toBe("&lt; &lt;");
    editor.destroy();
  });
});
