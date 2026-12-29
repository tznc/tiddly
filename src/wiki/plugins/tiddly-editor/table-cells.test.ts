// @vitest-environment node
import { createRequire } from "node:module";
import { Editor, type JSONContent } from "@tiptap/core";
import { beforeAll, describe, expect, it } from "vitest";

import { noteExtensions, readRichNote, serializeEditorContent } from "./Editor";
import { outsideTokens, stopAddresses } from "./wikitext/inline";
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
  const names = ["MutationObserver", "getSelection", "requestAnimationFrame", "KeyboardEvent", "HTMLTextAreaElement"];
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

describe.each([WIKITEXT] as const)("table cells in %s", (format) => {
  const empty = EMPTY[format];

  it("moves between cells with Tab and Shift+Tab", () => {
    const editor = intoCell(open(empty, format));
    press(editor, "Tab");
    type(editor, "two");
    press(editor, "Shift-Tab");
    type(editor, "one");
    expect(editorCells(editor.getJSON())[1]).toEqual(["one", "two"]);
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

  it.each(["|a|~|\n|b|c|", "|a|b|\n|~|c|", "|>|b|", "|a|<|"])("keeps the source of %j", (text) => {
    const json = readRichNote("Note", { text, type: WIKITEXT })?.content;
    expect(JSON.stringify(json)).not.toContain('"tableRow"');
    expect(readRichNote("Note", { text, type: WIKITEXT })?.text ?? text).toBe(text);
  });

  it.each([
    { type: "text", text: "a|b", marks: [{ type: "link", attrs: { href: "Note" } }] },
    { type: "text", text: "T | Site", marks: [{ type: "link", attrs: { href: "https://example.com/x" } }] },
    { type: "text", text: "a|b", marks: [{ type: "bold" }, { type: "link", attrs: { href: "Note" } }] },
    { type: "image", attrs: { src: "x.png", alt: "a|b" } },
  ])("opens a link or image with `|` again as it was: %j", (content) => {
    const editor = intoCell(open(EMPTY[WIKITEXT], WIKITEXT));
    editor.commands.insertContent(content);
    const text = saved(editor, WIKITEXT);
    expect(drawnCells(text, WIKITEXT)[1]).toHaveLength(2);
    const again = open(text, WIKITEXT);
    expect(again.getJSON().content![0]).toEqual(editor.getJSON().content![0]);
    expect(saved(again, WIKITEXT)).toBe(text);
  });
});

describe("splitting a hostile row into cells", () => {
  const split = (row: string) => outsideTokens(row, (part) => part.replaceAll("|", "\0")).split("\0").length;

  it.each([
    "<$a " + "x={{{y}}} ".repeat(2000),
    "<$a " + "x=<<y>> ".repeat(2000),
    "<$a " + 'x="""y""" '.repeat(2000),
    '<a x="<b '.repeat(2000),
    "<a ".repeat(5000),
    "[[".repeat(5000),
    "{{".repeat(5000),
    "{{{".repeat(3000) + "|" + "a".repeat(10000),
    "((a||".repeat(3000),
    "<".repeat(10000),
    "`".repeat(9999),
    "[img ".repeat(3000),
    "http:".repeat(5000),
  ])("takes time in step with its length: %#", (row) => {
    const start = performance.now();
    split(`${row}|c`);
    stopAddresses(`${row}|c`);
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it.each(["<$a x={{{y}}}>|</$a>", "a|<<now b|c>>|{{d||e}}|`f|g`|[[h|i]]"])("still keeps %s whole", (row) => {
    expect(split(row)).toBe(row.startsWith("<") ? 2 : 5);
  });
});
