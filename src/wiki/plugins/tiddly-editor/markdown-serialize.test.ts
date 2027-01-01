import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { Editor, generateJSON, type JSONContent } from "@tiptap/core";

import { keepWikiLinks, noteExtensions, readRichNote, serializeEditorContent } from "./Editor";
import { keepCitations } from "./citation-picker";
import { keepEmptyItems } from "./markdown-serialize";

const require = createRequire(import.meta.url);

let render: (markdown: string) => string;

beforeAll(async () => {
  vi.stubGlobal("window", undefined);
  const tw = require("tiddlywiki").TiddlyWiki();
  tw.preloadTiddlers = ["renderWikiText", "renderWikiTextPragma"].map((name) => {
    const source = readFileSync(`src/wiki/template/tiddlers/$__config_markdown_${name}.tid`, "utf8");
    const [header, ...text] = source.split("\n\n");
    return { title: header.slice("title: ".length), text: text.join("\n\n").trim() };
  });
  tw.boot.argv = ["+plugins/tiddlywiki/markdown", "--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  vi.unstubAllGlobals();
  vi.stubGlobal("$tw", tw);
  render = (markdown) => tw.wiki.renderText("text/html", "text/x-markdown", markdown);
});

const open = (content: string | JSONContent, source = typeof content === "string" ? content : "") =>
  new Editor({ extensions: noteExtensions("Note", true, source), content });
const save = (editor: Editor) => keepCitations(keepWikiLinks(serializeEditorContent(editor)));

const shape = (node: JSONContent): unknown => ({
  type: node.type,
  ...(node.type === "heading" ? { level: node.attrs?.level } : {}),
  ...(node.type === "taskItem" ? { checked: node.attrs?.checked } : {}),
  ...(node.text === undefined ? {} : { text: node.text }),
  ...(node.marks ? { marks: node.marks.map((mark) => mark.type).sort() } : {}),
  ...(node.content ? { content: node.content.map(shape) } : {}),
});

const text = (value: string, ...marks: string[]): JSONContent => ({
  type: "text",
  text: value,
  ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}),
});
const node = (type: string, ...content: JSONContent[]): JSONContent => (content.length ? { type, content } : { type });
const p = (...content: (JSONContent | string)[]) =>
  node("paragraph", ...content.map((part) => (typeof part === "string" ? text(part) : part)));
const br = node("hardBreak");
const h = (level: number, ...content: JSONContent[]): JSONContent => ({
  ...node("heading", ...content),
  attrs: { level },
});
const li = (...content: JSONContent[]) => node("listItem", ...content);
const ul = (...items: JSONContent[]) => node("bulletList", ...items);
const ol = (...items: JSONContent[]) => node("orderedList", ...items);
const task = (...content: JSONContent[]) => ({ ...node("taskItem", ...content), attrs: { checked: false } });
const tasks = (...items: JSONContent[]) => node("taskList", ...items);
const quote = (...content: JSONContent[]) => node("blockquote", ...content);
const code = (value: string) => node("codeBlock", text(value));
const loose = (list: JSONContent): JSONContent => ({ ...list, attrs: { tight: false } });

const CASES: [string, JSONContent[], JSONContent[]?][] = [
  ["bold later in a quote", [quote(p("one"), p(text("B", "bold")))]],
  ["italic later in a quote", [quote(p("one"), p(text("I", "italic"), " after"))]],
  ["strike later in a quote", [quote(p("one"), p(text("S", "strike")))]],
  ["'- x' after a line break", [p("a", br, "- x")]],
  ["'-' after a line break", [p("a", br, "-")]],
  ["'---' after a line break", [p("a", br, "---")]],
  ["'===' after a line break", [p("a", br, "===")]],
  ["': x' after a line break", [p("a", br, ": x")]],
  ["': x' as a second paragraph", [p("a"), p(": x")]],
  ["'+ x' after a line break", [p("a", br, "+ x")]],
  ["'# x' after a line break", [p("a", br, "# x")]],
  ["'1. x' after a line break", [p("a", br, "1. x")]],
  ["'1) x' after a line break", [p("a", br, "1) x")]],
  ["'1) x'", [p("1) x")]],
  ["'1.' and '2)' alone", [p("1."), p("2)")]],
  ["typed codes as text", [p("&amp; &copy; &#65; &#x41;")]],
  ["four leading spaces", [p("\u00a0\u00a0\u00a0\u00a0not code")]],
  ["a no-break space at both ends of a mark-like run", [p("\u00a0<\u00a0x")]],
  ["'__' as text", [p("__u__ and x__u__")]],
  ["'__' alone", [p("__ and __")]],
  ["'__' as blanks", [p("blanks: __ , __")]],
  ["'__' around a bracket", [p("__]__")]],
  ["'~' as text", [p("~c~ and ~~d~~")]],
  ["bold marks one letter apart", [p(text("(a)", "italic"), "b", text("(c)", "bold"), "d")]],
  ["bold that ends in punctuation", [p(text("end.", "bold"), "next")]],
  ["bold that starts with punctuation", [p("a", text("(x)", "bold"), " z")]],
  ["italic next to a letter", [p(text("(a)", "italic"), "b")]],
  ["bold right after struck punctuation", [p(text("(y)", "strike"), text("x", "bold"), "a")]],
  ["strike next to a letter", [p("a", text("(x)", "strike"), "b")]],
  ["bold italic next to a letter", [p(text("end.", "bold", "italic"), "next")]],
  ["code with backticks", [p(text("a`b``c", "code"))]],
  ["a code block that holds a fence", [code("```\ninner\n```")]],
  ["a code block that holds a longer fence", [code("````md\n```\n````")]],
  ["a level 1 heading with a line break", [h(1, text("one"), br, text("two"))]],
  ["a level 2 heading with a line break", [h(2, text("- one"), br, text("- two"))]],
  ["an empty task", [tasks(task(p()))], [ul(li(p("[ ]")))]],
  ["an empty task with a list in it", [tasks(task(p(), ul(li(p("child")))))], [ul(li(p("[ ]"), ul(li(p("child")))))]],
  ["an empty item with a list in it", [ul(li(p(), ul(li(p("child")))))]],
  ["an empty first line above a second line", [loose(ul(li(p(), p("b")), li(p("d"))))]],
  ["an empty first line above a second line, numbered", [loose(ol(li(p("a")), li(p(), p("b"))))]],
  ["an empty first line above a second line, in a task", [tasks(task(p(), p("b")))], [ul(li(p("[ ]"), p("b")))]],
  ["an empty first line above a second line, nested", [loose(ul(li(p("a"), loose(ul(li(p(), p("b")))))))]],
  ["an empty first line above a second line, in a quote", [quote(loose(ul(li(p(), p("b")))))]],
  ["an empty first line above a code block", [ul(li(p(), code("x")))]],
  ["an empty first line above a list, loose", [loose(ul(li(p("a")), li(p(), ul(li(p("c"))))))]],
  ["an empty first line above a list, loose and numbered", [loose(ol(li(p(), ul(li(p("c")))), li(p("d"))))]],
  [
    "an empty first line above a list, loose tasks",
    [loose(tasks(task(p(), tasks(task(p("c")))), task(p("d"))))],
    [loose(ul(li(p("[ ]"), ul(li(p("[ ] c")))), li(p("[ ] d"))))],
  ],
  ["two bullet lists", [ul(li(p("a"))), ul(li(p("b"))), ul(li(p("c")))]],
  ["two numbered lists", [ol(li(p("a"))), ol(li(p("b")))]],
  ["two task lists", [tasks(task(p("a"))), tasks(task(p("b")))], [ul(li(p("[ ] a"))), ul(li(p("[ ] b")))]],
];

const UNCHANGED = [
  "\u00a0Indented with a pasted no-break space",
  "Intro\n\n\u00a0\u00a0pasted paragraph",
  "- \u00a0item",
  "&nbsp;&nbsp;typed before",
  "a - b = c: d",
  "x\\\n-5 and\\\n+1\\\n=2\\\n:smile:\\\n2) no",
  ": x",
  "- : x",
  "2^10 and 3^5, {x}, }} and {{",
  "A {{c1::cloze}} card",
  "AT&T &nosuchentity; & co",
  "see {{Other}} and {{Other!!text}} here",
  "x^2^ and ^^y^^",
  "Term\n\n: meaning",
  "**bold** and *(x)* y",
  "## Head",
  "```js\nconst a = `b`;\n```",
  "- [ ] a\n\n- b",
  "- a\n\n\n* b",
  "| h |\n| --- |\n| {{Other}} |\n",
];

function expectReadsBack(editor: Editor, shown?: JSONContent[]) {
  const saved = save(editor);
  const reopened = open(saved);
  expect(shape(reopened.getJSON()), saved).toEqual(shape(editor.getJSON()));
  expect(save(reopened)).toBe(saved);
  const html = render(saved).replace(/\n<\/code>/g, "</code>");
  const page = new DOMParser().parseFromString(html, "text/html").body;
  keepEmptyItems(page);
  const read = generateJSON(page.innerHTML, noteExtensions("Note", true));
  expect(shape(read), saved).toEqual(shape(shown ? open({ type: "doc", content: shown }).getJSON() : editor.getJSON()));
  expect(readRichNote("Note", { type: "text/x-markdown", text: saved }), saved).toBeDefined();
}

/** @vitest-environment jsdom */
describe("a Markdown note saved from the editor", () => {
  it("keeps the second line of an item whose first line holds only a line break", () => {
    const editor = open({ type: "doc", content: [ul(li(p(br), p("b")))] });
    expect(shape(open(save(editor)).getJSON())).toEqual(shape(node("doc", ul(li(p(), p("b"))))));
  });

  it("keeps a task whose only text is a space as a task", () => {
    const editor = open({ type: "doc", content: [tasks(task(p("a")), task(p(" ")))] });
    expect(shape(open(save(editor)).getJSON())).toEqual(shape(node("doc", tasks(task(p("a")), task(p())))));
  });

  it.each(CASES)("reads back the same: %s", (_name, content, shown) => {
    expectReadsBack(open({ type: "doc", content }), shown);
  });

  it("writes a level 3 heading with a line break on one line, as Markdown has no other form", () => {
    expect(save(open({ type: "doc", content: [h(3, text("one"), br, text("two"))] }))).toBe("### one two");
  });

  it.each([1, 2])("saves a level %i heading that holds only a line break as an empty heading", (level) => {
    const saved = save(open({ type: "doc", content: [h(level, br)] }));
    expect(shape(open(saved).getJSON())).toEqual(shape({ type: "doc", content: [h(level)] }));
  });

  it.each(UNCHANGED)("saves %j as it was", (source) => {
    expect(save(open(source))).toBe(source);
    const transcludes = source.includes("{{");
    if (!transcludes) expect(readRichNote("Note", { type: "text/x-markdown", text: source })).toBeDefined();
  });

  it("keeps a pasted no-break space beside four typed spaces, which it saves as entities", () => {
    const editor = open("\u00a0pasted");
    editor.commands.insertContentAt(editor.state.doc.content.size, p("\u00a0\u00a0\u00a0\u00a0typed"));
    const saved = save(editor);
    expect(saved).toBe("\u00a0pasted\n\n&nbsp;&nbsp;&nbsp;&nbsp;typed");
    expect(readRichNote("Note", { type: "text/x-markdown", text: saved })).toBeDefined();
  });

  it("keeps a held no-break space when the first word of its line is edited", () => {
    const editor = open("\u00a0\u00a0pasted paragraph");
    editor.commands.insertContentAt(3, "X");
    expect(save(editor)).toBe("\u00a0\u00a0Xpasted paragraph");
  });

  it.each(["https://a.io/?x=1&amp;y=2", "https://a.io/?q=&copy;"])("keeps the address of a link to %s", (href) => {
    const link = { ...text(href), marks: [{ type: "link", attrs: { href } }] };
    expect(save(open({ type: "doc", content: [p(link)] }))).toBe(`<${href}>`);
  });

  it("opens two lists that differ by their bullet in the rich editor", () => {
    expect(readRichNote("Note", { type: "text/x-markdown", text: "- a\n\n* b" })).toBeDefined();
  });

  it.each([
    [
      "italic that starts with a bold word",
      [text("Warning", "bold", "italic"), text(" do not delete", "italic")],
      "***Warning*** *do not delete*",
    ],
    [
      "strike that starts with a bold word",
      [text("important", "bold", "strike"), text(" note", "strike")],
      "**~~important~~** ~~note~~",
    ],
    ["bold that ends in a space", [text("p "), text("x", "bold"), text(" ", "bold", "italic")], "p **x** "],
    ["italic that ends in a space", [text("p "), text("x", "italic"), text(" ", "bold", "italic")], "p *x* "],
    ["strike that ends in a space", [text("p "), text("x", "strike"), text(" ", "bold", "strike")], "p ~~x~~ "],
    [
      "italic before italic code",
      [text("a "), text("bb ", "italic"), text("cc", "italic", "code"), text(" d")],
      "a *bb* `*cc*` d",
    ],
    [
      "strike before struck code",
      [text("a "), text("bb ", "strike"), text("cc", "strike", "code"), text(" d")],
      "a ~~bb~~ `~~cc~~` d",
    ],
  ])("keeps the spaces outside the marks: %s", (_name, content, markdown) => {
    const saved = save(open({ type: "doc", content: [p(...content)] }));
    expect(saved).toBe(markdown);
    expect(render(saved).replace(/<code[^>]*>.*?<\/code>/g, "")).not.toMatch(/[*~]/);
  });
});
