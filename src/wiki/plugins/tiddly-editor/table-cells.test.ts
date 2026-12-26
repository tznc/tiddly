// @vitest-environment node
import { createRequire } from "node:module";
import { Editor, type JSONContent } from "@tiptap/core";
import { beforeAll, describe, expect, it } from "vitest";

import { noteExtensions, readRichNote, serializeEditorContent } from "./Editor";
import { serializeDocToWikitext } from "./wikitext/serializeWikitext";
import type { WikiDocJSON } from "./wikitext/types";

declare const $tw: { wiki: { renderText(output: string, type: string, text: string): string } };
const require = createRequire(import.meta.url);

type Tw = { preloadTiddlers: Record<string, string>[]; boot: { argv: string[]; boot(callback: () => void): void } };

beforeAll(async () => {
  const tw = require("tiddlywiki").TiddlyWiki() as Tw;
  tw.preloadTiddlers = [{ title: "$:/config/markdown/renderWikiText", text: "true" }];
  tw.boot.argv = ["+plugins/tiddlywiki/markdown", "--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  const { window } = new (require("jsdom").JSDOM)("", { pretendToBeVisual: true });
  const names = ["MutationObserver", "getSelection", "requestAnimationFrame", "KeyboardEvent"];
  const bound = (name: string) => (/^[a-z]/.test(name) ? window[name].bind(window) : window[name]);
  for (const name of names) Object.assign(globalThis, { [name]: bound(name) });
  Object.assign(globalThis, { $tw: tw, window, document: window.document, Node: window.Node });
  Object.assign(globalThis, { ClipboardEvent: window.Event });
});

const WIKITEXT = "text/vnd.tiddlywiki";
const MARKDOWN = "text/x-markdown";

function editorCells(node: JSONContent): string[][] {
  if (node.type === "tableRow") return [(node.content ?? []).map((cell) => cellText(cell))];
  return (node.content ?? []).flatMap(editorCells);
}
const cellText = (node: JSONContent): string => {
  if (node.type === "hardBreak") return "\n";
  if (node.type === "image") return "*";
  return node.text ?? (node.content ?? []).map(cellText).join("");
};

function drawnCells(text: string, type: string): string[][] {
  const page = document.createElement("div");
  page.innerHTML = $tw.wiki.renderText("text/html", type, text);
  page.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
  page.querySelectorAll("img").forEach((img) => img.replaceWith("*"));
  return [...page.querySelectorAll("tr")].map((row) => [...row.children].map((cell) => cell.textContent!.trim()));
}

const trimmed = (rows: string[][]) => rows.map((row) => row.map((cell) => cell.trim()));

function open(text: string, type: string): Editor {
  const note = readRichNote("Note", { text, type });
  expect(note, "opens in the rich editor").toBeDefined();
  const markdown = type === MARKDOWN;
  return new Editor({
    element: document.createElement("div"),
    extensions: noteExtensions("Note", markdown),
    content: markdown ? text : note!.content,
  });
}

const saved = (editor: Editor, type: string): string =>
  type === MARKDOWN ? serializeEditorContent(editor) : serializeDocToWikitext(editor.getJSON() as WikiDocJSON);

function expectSameAfterReload(editor: Editor, type: string): string {
  const text = saved(editor, type);
  const again = open(text, type);
  expect(editorCells(again.getJSON())).toEqual(editorCells(editor.getJSON()));
  expect(saved(again, type)).toBe(text);
  expect(drawnCells(text, type)).toEqual(trimmed(editorCells(editor.getJSON())));
  return text;
}

const EMPTY = { [WIKITEXT]: "|!h1|!h2|\n|c1|c2|", [MARKDOWN]: "| h1 | h2 |\n| --- | --- |\n| c1 | c2 |" };

function intoCell(editor: Editor, atStart = false): Editor {
  let at = 0;
  editor.state.doc.descendants((node, pos) => {
    if (!at && node.type.name === "tableCell") at = pos + 2 + (atStart ? 0 : node.firstChild!.content.size);
  });
  editor.commands.setTextSelection(at);
  return editor;
}

const type = (editor: Editor, text: string) => editor.view.dispatch(editor.state.tr.insertText(text));
function press(editor: Editor, shortcut: string): void {
  const key = shortcut.replace("Shift-", "");
  const event = new KeyboardEvent("keydown", { key, shiftKey: key !== shortcut, bubbles: true });
  editor.view.dom.dispatchEvent(event);
}
const firstBodyCell = (editor: Editor) => editorCells(editor.getJSON())[1][0];

describe.each([WIKITEXT, MARKDOWN] as const)("table cells in %s", (format) => {
  const empty = EMPTY[format];

  it.each(["Enter", "Shift-Enter"])("keeps a line break made with %s", (key) => {
    const editor = intoCell(open(empty, format));
    press(editor, key);
    type(editor, "x");
    expect(firstBodyCell(editor)).toBe("c1\nx");
    expect(expectSameAfterReload(editor, format)).toContain("c1<br>x");
  });

  it("keeps an empty line, and breaks at the start and the end", () => {
    const editor = intoCell(open(empty, format), true);
    press(editor, "Enter");
    editor.commands.setTextSelection(editor.state.selection.from + 2);
    press(editor, "Enter");
    press(editor, "Enter");
    type(editor, "x");
    press(editor, "Enter");
    expect(firstBodyCell(editor)).toBe("\nc1\n\nx\n");
    expect(saved(editor, format)).toContain("<br>c1<br><br>x<br>");
    const again = open(saved(editor, format), format);
    expect(firstBodyCell(again)).toBe("\nc1\n\nx\n");
  });

  it("opens again in the rich editor after a space typed next to a break", () => {
    const editor = intoCell(open(empty, format));
    type(editor, " ");
    press(editor, "Enter");
    type(editor, " x");
    expect(readRichNote("Note", { text: saved(editor, format), type: format })).toBeDefined();
  });

  it("moves between cells with Tab and Shift+Tab", () => {
    const editor = intoCell(open(empty, format));
    press(editor, "Tab");
    type(editor, "two");
    press(editor, "Shift-Tab");
    type(editor, "one");
    expect(editorCells(editor.getJSON())[1]).toEqual(["one", "two"]);
  });

  it.each([
    ["plain lines", "one\ntwo\n\nthree\n", undefined, "c1one\ntwo\n\nthree"],
    ["paragraphs of HTML", "", "<p>one</p><p>two</p>", "c1one\ntwo"],
  ])("pastes %s as lines of the cell", (_label, text, html, cell) => {
    const editor = intoCell(open(empty, format));
    if (html) editor.view.pasteHTML(html);
    else editor.view.pasteText(text);
    expect(firstBodyCell(editor)).toBe(cell);
    expectSameAfterReload(editor, format);
  });

  it.each(["a|b", "|", "[[a", "x | y || z", "!x", "!", "~", ">", "<", "~x", "> x", "<x y"])(
    "keeps a typed %s in its cell, in both columns",
    (typed) => {
      const editor = intoCell(open(empty, format), true);
      for (const column of [0, 1]) {
        const { from } = editor.state.selection;
        editor.commands.setTextSelection({ from, to: from + 2 });
        type(editor, typed);
        if (column === 0) press(editor, "Tab");
      }
      expectSameAfterReload(editor, format);
      expect(editorCells(editor.getJSON())[1]).toEqual([typed, typed]);
    },
  );

  it.each(["bold", "italic", "strike", "code"])("keeps %s across a break", (mark) => {
    const editor = intoCell(open(empty, format));
    press(editor, "Enter");
    type(editor, "x|y");
    const end = editor.state.selection.from;
    editor.commands.setTextSelection({ from: end - 6, to: end });
    editor.commands.setMark(mark);
    expect(expectSameAfterReload(editor, format)).toContain("<br>");
  });

  it("keeps a link with its own text, also bold and across a break", () => {
    const editor = intoCell(open(empty, format));
    press(editor, "Enter");
    type(editor, "label");
    const end = editor.state.selection.from;
    editor.commands.setTextSelection({ from: end - 8, to: end });
    editor.commands.setMark("link", { href: "Note" });
    editor.commands.setMark("bold");
    expectSameAfterReload(editor, format);
    expect(editorCells(open(saved(editor, format), format).getJSON())).toEqual([
      ["h1", "h2"],
      ["c1\nlabel", "c2"],
    ]);
  });

  it("keeps a cell that holds only an image", () => {
    const editor = intoCell(open(empty, format));
    editor.commands.setTextSelection({ from: editor.state.selection.from - 2, to: editor.state.selection.from });
    editor.commands.insertContent({ type: "image", attrs: { src: "x.png" } });
    expect(firstBodyCell(editor)).toBe("*");
    expectSameAfterReload(editor, format);
  });
});

describe("text that looks like a tag in a wikitext cell", () => {
  it.each([
    "Array<string|number>",
    "Promise<User|null>",
    "<name|id>",
    "List<A|B> items",
    "x<y|z>w",
    "<br|x>",
    "<% a|b %>",
    "<https://a.com|label>",
    "https://a.com|label",
  ])("keeps a typed %s in its cell", (typed) => {
    const editor = intoCell(open(EMPTY[WIKITEXT], WIKITEXT), true);
    const { from } = editor.state.selection;
    editor.commands.setTextSelection({ from, to: from + 2 });
    type(editor, typed);
    expectSameAfterReload(editor, WIKITEXT);
    expect(firstBodyCell(editor)).toBe(typed);
  });

  it.each([
    "|x<y|y>z|",
    "|a <b|c> d|",
    "|<%|%>|",
    "|<a|b>|",
    "|a<b|b>c|d|",
    "|if a<b|then c>d|",
    "|<br|x>|",
    "|<span>a|b</span>|",
    "|<span title='a|b'>x</span>|y|",
    "|<<now a|b>>|y|",
    "|{{a|b}}|y|",
  ])("opens %s with the cells TiddlyWiki draws, or as source", (text) => {
    const note = readRichNote("Note", { text, type: WIKITEXT });
    if (!note) return;
    const count = (rows: string[][]) => rows.map((row) => row.length);
    expect(count(editorCells(note.content))).toEqual(count(drawnCells(text, WIKITEXT)));
  });
});

describe("formatting in a Markdown cell", () => {
  it.each(["bold", "italic", "strike"])("keeps %s after several `|`", (mark) => {
    const editor = intoCell(open(EMPTY[MARKDOWN], MARKDOWN));
    type(editor, " A|B|C|D see notes");
    const end = editor.state.selection.from;
    editor.commands.setTextSelection({ from: end - 5, to: end });
    editor.commands.setMark(mark);
    expectSameAfterReload(editor, MARKDOWN);
  });

  it("keeps the words of a cell after one with `|` and nested marks", () => {
    const editor = intoCell(open(EMPTY[MARKDOWN], MARKDOWN));
    type(editor, " a|b|c|d x");
    const end = editor.state.selection.from;
    editor.commands.setTextSelection({ from: end - 1, to: end });
    editor.commands.setMark("bold");
    editor.commands.setMark("italic");
    editor.commands.setTextSelection(end);
    press(editor, "Tab");
    type(editor, "bee see");
    expectSameAfterReload(editor, MARKDOWN);
  });

  it.each(["bold", "italic", "strike"])("keeps %s that starts or ends at a break", (mark) => {
    for (const [first, last] of [
      [3, 0],
      [0, 3],
    ]) {
      const editor = intoCell(open(EMPTY[MARKDOWN], MARKDOWN), true);
      const { from } = editor.state.selection;
      editor.commands.setTextSelection({ from, to: from + 2 });
      type(editor, "foo");
      press(editor, "Enter");
      press(editor, "Enter");
      type(editor, "bar");
      editor.commands.setTextSelection({ from: from + 3 - first, to: from + 5 + (first ? 3 : last) });
      editor.commands.setMark(mark);
      expectSameAfterReload(editor, MARKDOWN);
      expect(firstBodyCell(editor)).toBe("foo\n\nbar");
    }
  });
});

describe("stored tables", () => {
  it.each([
    "[[h1|Note]]",
    "''[[a|Note]]''<br>[[b|Note]]",
    "[img[tip|x.png]]",
    "`a|b`",
    "''c1<br>//x// ~~y~~ __z__ @@w@@''",
    "a&#124;b",
    "&#33;x",
    "x!",
    "`&#124;`",
    "<br>x<br><br>",
  ])("saves the wikitext cell %s as it was, in one cell", (cell) => {
    const text = `|!h1|!h2|\n|${cell}|c2|`;
    expect(saved(open(text, WIKITEXT), WIKITEXT)).toBe(text);
    expect(editorCells(open(text, WIKITEXT).getJSON())[1]).toHaveLength(2);
    expect(drawnCells(text, WIKITEXT)[1]).toHaveLength(2);
  });

  it.each(["a\\|b", "`a\\|b`", "[[text\\|note]]", "[t\\|u](url)", "![i](x.png)", "c1<br>**x**<br><br>y", "`<br>`"])(
    "saves the Markdown cell %s as it was",
    (cell) => {
      const text = `| h1 | h2 |\n| --- | --- |\n| ${cell} | c2 |`;
      expect(readRichNote("Note", { text, type: MARKDOWN })?.text).toBe(`${text}\n`);
      expect(drawnCells(text, MARKDOWN)[1]).toHaveLength(2);
    },
  );

  it.each(["|a|~|\n|b|c|", "|a|b|\n|~|c|", "|>|b|", "|a|<|"])("keeps the source of %j", (text) => {
    const json = readRichNote("Note", { text, type: WIKITEXT })?.content;
    expect(JSON.stringify(json)).not.toContain('"tableRow"');
    expect(readRichNote("Note", { text, type: WIKITEXT })?.text ?? text).toBe(text);
  });

  it("writes a link label with `|` as a widget", () => {
    const editor = intoCell(open(EMPTY[WIKITEXT], WIKITEXT));
    editor.commands.insertContent({ type: "text", text: "a|b", marks: [{ type: "link", attrs: { href: "Note" } }] });
    expect(drawnCells(saved(editor, WIKITEXT), WIKITEXT)[1]).toEqual(["c1a|b", "c2"]);
  });
});
