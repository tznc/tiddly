// @vitest-environment node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Editor, type JSONContent } from "@tiptap/core";
import { beforeAll, describe, expect, it } from "vitest";

import { drawLikeEditor } from "./drawn";
import { embedContent } from "./drawing";
import { relinkText, type RelinkWiki } from "./link-relinker";
import { noteExtensions, readRichNote, serializeEditorContent, SLASH_ITEMS, WIKITEXT_SLASH_ITEMS } from "./Editor";
import { cellSlashItems } from "./table-cells";
import { outsideTokens, stopAddresses } from "./wikitext/inline";
import { serializeDocToWikitext } from "./wikitext/serializeWikitext";
import { markdownStorageFields } from "./wikitext/toMarkdown";
import type { WikiDocJSON } from "./wikitext/types";

declare const $tw: { wiki: { renderText(output: string, type: string, text: string): string } };
const require = createRequire(import.meta.url);

type Tw = { preloadTiddlers: Record<string, string>[]; boot: { argv: string[]; boot(callback: () => void): void } };

beforeAll(async () => {
  const tw = require("tiddlywiki").TiddlyWiki() as Tw;
  const pragma = readFileSync("src/wiki/template/tiddlers/$__config_markdown_renderWikiTextPragma.tid", "utf8");
  tw.preloadTiddlers = [
    { title: "$:/config/markdown/renderWikiText", text: "true" },
    { title: "$:/config/markdown/renderWikiTextPragma", text: pragma.split("\n\n")[1] },
  ];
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
  if (node.type === "tableRow")
    return [(node.content ?? []).map((cell) => (cell.content ?? []).map(cellText).join("\n"))];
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

describe("a Markdown table after an edit that breaks its shape", () => {
  const TABLE = "before\n\n| h1 | h2 |\n| --- | --- |\n| c1 | c2 |\n| d1 | d2 |\n\nafter";

  function select(editor: Editor, first: string, last = first): void {
    const at = (text: string) => {
      let found = 0;
      editor.state.doc.descendants((node, pos) => {
        if (node.text === text) found = pos + 1;
      });
      return found;
    };
    editor.commands.setTextSelection({ from: at(first), to: at(last) });
  }

  it.each<[string, string, string, (editor: Editor) => void]>([
    ["Delete row on the header", "h1", "h1", (e) => e.commands.deleteRow()],
    ["typing over a selection into the table", "before", "h2", (e) => type(e, "x")],
    ["Delete on a selection into the table", "before", "c2", (e) => press(e, "Delete")],
    ["Enter on a selection into the table", "before", "d1", (e) => press(e, "Enter")],
    ["Delete on a selection out of the table", "c1", "after", (e) => press(e, "Delete")],
    ["a list made from a selection into the table", "before", "c2", (e) => e.commands.toggleBulletList()],
    ["a list in a cell", "c1", "c1", (e) => e.commands.toggleBulletList()],
    ["a code block in a cell", "c1", "c1", (e) => e.commands.toggleCodeBlock()],
    ["a pasted list", "c1", "c1", (e) => e.view.pasteHTML("<ul><li>p</li><li>q</li></ul>")],
    ["a pasted table", "c1", "c1", (e) => e.view.pasteHTML("<table><tr><td>p</td><td>q</td></tr></table>")],
    ["merged cells", "c1", "c2", (e) => e.commands.mergeCells()],
  ])("saves a table after %s", (_label, first, last, act) => {
    const editor = open(TABLE, MARKDOWN);
    select(editor, first, last);
    act(editor);
    const text = saved(editor, MARKDOWN);
    expect(text).not.toContain("[table]");
    const words = editor.state.doc.textBetween(0, editor.state.doc.content.size, " ").match(/\w+/g)!;
    for (const word of words) expect(text).toContain(word);
    const again = open(text, MARKDOWN);
    expect(JSON.stringify(again.getJSON())).toContain('"tableRow"');
    expect(saved(again, MARKDOWN)).toBe(text);
  });

  it("keeps each cell of a pasted table with merged cells in its column", () => {
    const editor = open("x", MARKDOWN);
    editor.commands.selectAll();
    editor.view.pasteHTML(
      '<table><tr><th>a</th><th colspan="2">b</th></tr><tr><td rowspan="2">c</td><td>d</td><td>e</td></tr>' +
        "<tr><td>f</td><td>g</td></tr></table>",
    );
    expect(saved(editor, MARKDOWN)).toContain("| a | b |  |\n| --- | --- | --- |\n| c | d | e |\n|  | f | g |");
  });
});

describe("Markdown storage of a wikitext table", () => {
  it.each([
    ["|c1<br>x<br><br>y|c2|", "| c1<br>x<br><br>y | c2 |"],
    ["|a&#124;b|`c|d`|", "| a\\|b | `c\\|d` |"],
    ["|''one''<br>//two//|c2|", "| **one**<br>*two* | c2 |"],
  ])("saves the row %s as Markdown", (row, expected) => {
    const fields = { text: `|!h1|!h2|\n${row}` };
    const render = (text: string, type: string) => $tw.wiki.renderText("text/html", type, text);
    expect(markdownStorageFields("Note", fields, render)?.text).toBe(`| h1 | h2 |\n| --- | --- |\n${expected}`);
  });
});

function expectSameNodes(editor: Editor, format: string): string {
  const text = saved(editor, format);
  const again = open(text, format);
  expect(again.getJSON().content![0]).toEqual(editor.getJSON().content![0]);
  expect(saved(again, format)).toBe(text);
  return text;
}

function drawnCell(text: string, format: string): HTMLElement {
  const page = document.createElement("div");
  page.innerHTML = $tw.wiki.renderText("text/html", format, text);
  return page.querySelector("td")!;
}

function intoEmptyCell(format: string): Editor {
  const editor = intoCell(open(EMPTY[format as typeof WIKITEXT], format));
  const { from } = editor.state.selection;
  editor.commands.deleteRange({ from: from - 2, to: from });
  return editor;
}

function keys(editor: Editor, text: string): void {
  for (const char of text) {
    const at = editor.state.selection.from;
    const insert = () => editor.state.tr.insertText(char, at, at);
    if (!editor.view.someProp("handleTextInput", (handle) => handle(editor.view, at, at, char, insert)))
      editor.view.dispatch(insert());
  }
}

describe.each([WIKITEXT, MARKDOWN] as const)("lists in a %s cell", (format) => {
  it.each([
    ["ul", "toggleBulletList", "listItem"],
    ["ol", "toggleOrderedList", "listItem"],
    ["ul", "toggleTaskList", "taskItem"],
  ] as const)("keeps a nested %s made with %s", (tag, command, item) => {
    const editor = intoCell(open(EMPTY[format], format));
    editor.commands[command]();
    press(editor, "Enter");
    type(editor, "two **not** a|b");
    editor.commands.sinkListItem(item);
    const text = expectSameNodes(editor, format);
    expect(drawnCell(text, format).querySelectorAll(`${tag} ${tag} > li`)).toHaveLength(1);
    expect(drawnCell(text, format).textContent).toContain("two **not** a|b");
  });

  it("keeps a list typed on a new line, between two lines of text", () => {
    const editor = intoCell(open(EMPTY[format], format));
    press(editor, "Enter");
    keys(editor, "- item");
    press(editor, "Enter");
    press(editor, "Enter");
    type(editor, "after");
    const text = expectSameNodes(editor, format);
    expect(text).toContain("c1<ul><li>item</li></ul>after");
  });

  it("keeps a ticked task and the number a list starts at", () => {
    const editor = intoEmptyCell(format);
    keys(editor, "3. three");
    press(editor, "Enter");
    press(editor, "Enter");
    keys(editor, "[x] done");
    const text = expectSameNodes(editor, format);
    expect(text).toContain('<ol start="3"><li>three</li></ol>');
    expect(text).toContain("<ul><li>[x] done</li></ul>");
  });

  it("indents and outdents an item with Tab and Shift+Tab, and stays in the cell", () => {
    const editor = intoCell(open(EMPTY[format], format));
    editor.commands.toggleBulletList();
    press(editor, "Tab");
    press(editor, "Enter");
    type(editor, "b");
    press(editor, "Tab");
    press(editor, "Tab");
    const html = () => editor.getHTML().replace(/ (class|data-tight)="[^"]*"/g, "");
    expect(html()).toContain("<ul><li><p>c1</p><ul><li><p>b</p></li></ul></li></ul>");
    press(editor, "Shift-Tab");
    type(editor, "!");
    expect(html()).toContain("<li><p>c1</p></li><li><p>b!</p></li>");
    expectSameNodes(editor, format);
  });
});

describe("HTML in a cell that the editor did not write", () => {
  it.each([
    '<ul onclick="x()"><li>a</li></ul>',
    "<ul><li>a</li>",
    "<ul>a</ul>",
    "<li>a</li>",
    '<ul><li><img src="x" onerror="y()"></li></ul>',
    "<script>z()</script>",
  ])("keeps %s as it is", (cell) => {
    for (const format of [WIKITEXT, MARKDOWN] as const) {
      const text = EMPTY[format].replace("c1", cell);
      const note = readRichNote("Note", { text, type: format });
      if (!note) continue;
      expect(JSON.stringify(note.content)).not.toContain("bulletList");
      const words = (source: string) => source.replace(/\\|&lt;|&gt;|[<>]/g, "");
      expect(words(note.text)).toContain(words(cell));
    }
  });
});

const CODE =
  "  if (a || b) {\n    return `x` ** 2; // <ul> &amp; ''q'' {{T}} <<now>> CamelCase http://a.b [[L]] ~x  \n\n}";

describe.each([WIKITEXT, MARKDOWN] as const)("blocks in a %s cell", (format) => {
  it.each([1, 2, 3])("keeps a level %d heading typed with #", (level) => {
    const editor = intoEmptyCell(format);
    keys(editor, `${"#".repeat(level)} Title`);
    const text = expectSameNodes(editor, format);
    expect(drawnCell(text, format).querySelector(`h${level}`)?.textContent).toBe("Title");
  });

  it("keeps a quote of two lines with a list", () => {
    const editor = intoEmptyCell(format);
    keys(editor, "> one");
    press(editor, "Enter");
    keys(editor, "- two");
    const text = expectSameNodes(editor, format);
    expect(drawnCell(text, format).querySelectorAll("blockquote li")).toHaveLength(1);
  });

  it("keeps a code block and its language, and shows every character of it", () => {
    const editor = intoCell(open(EMPTY[format], format));
    editor.commands.toggleCodeBlock({ language: "js" });
    const { from } = editor.state.selection;
    editor.view.dispatch(editor.state.tr.insertText(CODE, from - 2, from));
    const text = expectSameNodes(editor, format);
    expect(text.split("\n").filter((line) => line.includes("<pre>"))).toHaveLength(1);
    const drawn = drawnCell(text, format).querySelector("pre code")!;
    expect(drawn.querySelector("a, ul, em, strong")).toBeNull();
    drawn.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
    expect(drawn.textContent).toBe(CODE);
  });

  it("keeps a divider between two lines", () => {
    const editor = intoCell(open(EMPTY[format], format));
    editor.commands.setTextSelection(editor.state.selection.from - 1);
    editor.commands.setHorizontalRule();
    const text = expectSameNodes(editor, format);
    expect(text).toContain("c<hr>1");
    expect(drawnCell(text, format).querySelector("hr")).not.toBeNull();
  });

  it.each([1, 2])("keeps %d empty lines after a divider", (count) => {
    const editor = intoCell(open(EMPTY[format], format));
    editor.commands.setTextSelection(editor.state.selection.from - 1);
    editor.commands.setHorizontalRule();
    for (let i = 0; i < count; i++) press(editor, "Enter");
    const text = saved(editor, format);
    expect(saved(open(text, format), format)).toBe(text);
  });

  it.each(["setHorizontalRule", "toggleCodeBlock", "toggleBlockquote"] as const)(
    "keeps a block that is all a cell holds, made with %s",
    (command) => {
      const editor = intoEmptyCell(format);
      editor.commands[command]();
      const text = saved(editor, format);
      expect(saved(open(text, format), format)).toBe(text);
      expect(text).toMatch(/<(hr|pre|blockquote)>/);
    },
  );

  it.each(["bulletList", "orderedList"])("keeps a divider that is all a %s item holds", (list) => {
    const editor = intoEmptyCell(format);
    editor.commands.toggleList(list, "listItem");
    editor.commands.setHorizontalRule();
    const text = saved(editor, format);
    const again = open(text, format);
    expect(saved(again, format)).toBe(text);
    expect(again.view.dom.querySelector("li hr")).not.toBeNull();
  });

  it("opens rich after a space typed below a divider, and after Enter in an empty code block", () => {
    const editor = intoEmptyCell(format);
    editor.commands.setHorizontalRule();
    type(editor, " z ");
    const spaced = saved(editor, format);
    expect(spaced).toMatch(/<hr> ?z/);
    expect(saved(open(spaced, format), format)).toBe(spaced);
    const code = intoEmptyCell(format);
    code.commands.toggleCodeBlock();
    press(code, "Enter");
    const empty = saved(code, format);
    expect(saved(open(empty, format), format)).toBe(empty);
  });

  it("keeps an empty line between a line and a list", () => {
    const editor = intoCell(open(EMPTY[format], format));
    press(editor, "Enter");
    press(editor, "Enter");
    editor.commands.toggleOrderedList();
    const text = saved(editor, format);
    expect(saved(open(text, format), format)).toBe(text);
  });

  it("adds no empty line above a heading that more lines follow", () => {
    const text = format === MARKDOWN ? "| h |\n| --- |\n| <h1>a</h1>b<br>c |\n" : "|!h|\n|<h1>a</h1>b<br>c|";
    const [, cell] = editorCells(open(text, format).getJSON());
    expect(cell).toEqual(["a\nb\nc"]);
  });

  it("keeps a row on one line when a code block turns back into text", () => {
    const editor = intoCell(open(EMPTY[format], format));
    editor.commands.toggleCodeBlock();
    press(editor, "Enter");
    type(editor, "x");
    editor.commands.toggleBulletList();
    const text = saved(editor, format);
    expect(text).toContain("c1<br>x");
    expect(editorCells(open(text, format).getJSON())).toHaveLength(2);
  });

  it("keeps blocks in a header cell, and in two cells of one row", () => {
    const editor = open(EMPTY[format], format);
    editor.commands.setTextSelection(4);
    editor.commands.toggleBulletList();
    intoCell(editor).commands.toggleBlockquote();
    press(editor, "Tab");
    editor.commands.setHeading({ level: 2 });
    expectSameNodes(editor, format);
  });

  it("keeps the focus on Shift+Tab in a list that is not nested", () => {
    const editor = open(EMPTY[format], format);
    editor.commands.setTextSelection(4);
    editor.commands.toggleBulletList();
    const before = editor.getJSON();
    const event = new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true });
    editor.view.dom.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(editor.getJSON()).toEqual(before);
  });

  it("stays in a code block on Tab and Shift+Tab", () => {
    const editor = intoCell(open(EMPTY[format], format));
    editor.commands.toggleCodeBlock();
    press(editor, "Tab");
    press(editor, "Shift-Tab");
    type(editor, "!");
    expect(editor.isActive("codeBlock")).toBe(true);
    expect(editorCells(editor.getJSON())[1]).toEqual(["c1!", "c2"]);
  });
});

describe("blocks only a wikitext note has", () => {
  it.each([
    "<dl><dt>term</dt><dd>''what'' it is</dd></dl>",
    '<blockquote class="tc-quote">said<br>twice<h4>who</h4></blockquote>',
  ])("saves %s as it was", (cell) => {
    const text = `|!h1|!h2|\n|${cell}|c2|`;
    expect(saved(open(text, WIKITEXT), WIKITEXT)).toBe(text);
  });
});

describe("the slash menu in a cell", () => {
  it("leaves out the blocks that a cell cannot hold", () => {
    const editor = intoEmptyCell(WIKITEXT);
    const titles = () => cellSlashItems(editor, WIKITEXT_SLASH_ITEMS).map((item) => item.id);
    for (const id of ["table", "htmlBlock", "widgetBlock", "outlineBlock"]) expect(titles()).not.toContain(id);
    expect(titles()).toContain("heading1");
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    expect(titles()).toContain("table");
  });

  it("leaves out the Markdown blocks that are raw source", () => {
    const editor = intoEmptyCell(MARKDOWN);
    const ids = cellSlashItems(editor, SLASH_ITEMS).map((item) => item.id);
    for (const id of ["table", "custom", "snippet:data", "snippet:list"]) expect(ids).not.toContain(id);
    expect(ids).toContain("heading1");
  });
});

const chips = (editor: Editor) =>
  [...editor.view.dom.querySelectorAll(".tiddly-embed-chip")].map((chip) => chip.textContent);

describe.each([WIKITEXT, MARKDOWN] as const)("embeds in a %s cell", (format) => {
  it.each(["Note", "My_note *2*", "a b.excalidraw"])("inserts %s, shows its name and saves it", (title) => {
    const editor = intoEmptyCell(format);
    editor.commands.insertContent(embedContent(editor, title));
    const text = expectSameNodes(editor, format);
    const again = open(text, format);
    expect(chips(again)).toEqual([title]);
    expect(editorCells(again.getJSON())[1][0]).toBe(`{{${title}}}`);
  });

  it("keeps an embed in a list item and a heading", () => {
    for (const block of ["- ", "## "]) {
      const editor = intoEmptyCell(format);
      keys(editor, block);
      editor.commands.insertContent(embedContent(editor, "Note"));
      const again = open(expectSameNodes(editor, format), format);
      expect(chips(again)).toEqual(["Note"]);
    }
  });

  it("shows the name of a drawing", () => {
    const wiki = $tw.wiki as unknown as { addTiddler(fields: Record<string, string>): void };
    wiki.addTiddler({ title: "Sketch", type: "application/vnd.excalidraw+json" });
    const editor = intoEmptyCell(format);
    editor.commands.insertContent(embedContent(editor, "Sketch"));
    expect(chips(open(saved(editor, format), format))).toEqual(["Sketch"]);
  });

  it("points its links and embeds at a renamed note", () => {
    const editor = intoEmptyCell(format);
    type(editor, "see ");
    editor.commands.insertContent(embedContent(editor, "Old"));
    type(editor, " and ");
    const link = {
      type: "text",
      text: "that",
      marks: [{ type: "link", attrs: { href: format === WIKITEXT ? "Old" : "#Old" } }],
    };
    editor.commands.insertContent(link);
    const text = saved(editor, format);
    const renamed = relinkText($tw.wiki as unknown as RelinkWiki, { text, type: format }, "Old", "New");
    expect(renamed).not.toContain("Old");
    expect(editorCells(open(renamed, format).getJSON())[1][0]).toBe("see {{New}} and that");
  });
});

describe("transclusions and macro calls in a wikitext cell", () => {
  it.each([
    ["{{Note!!caption}}", "transcludeBlock"],
    ["{{Note||Card}}", "transcludeBlock"],
    ["{{!!caption}}", "transcludeBlock"],
    ['<<now "DD|MM">>', "macroCallBlock"],
  ])("opens %s as its block, alone or between lines", (source, block) => {
    for (const cell of [source, `a<br>${source}<br>b`, `<ul><li>x<br>${source}</li></ul>`]) {
      const text = `|!h1|!h2|\n|${cell}|c2|`;
      expect(readRichNote("Note", { text, type: WIKITEXT })?.text).toBe(text);
      expect(JSON.stringify(open(text, WIKITEXT).getJSON())).toContain(`"type":"${block}"`);
    }
  });

  it("renames the note of a template transclusion", () => {
    const text = "|!h1|\n|{{Old||Card}}<br>{{Old!!caption}}<br>{{Older}}|";
    const renamed = relinkText($tw.wiki as unknown as RelinkWiki, { text, type: WIKITEXT }, "Old", "New");
    expect(renamed).toBe("|!h1|\n|{{New||Card}}<br>{{New!!caption}}<br>{{Older}}|");
  });
});

describe.each([WIKITEXT, MARKDOWN] as const)("hostile input in a %s cell", (format) => {
  const cell = (content: string) => `${EMPTY[format].split("c1")[0]}${content}${EMPTY[format].split("c1")[1]}`;

  it("opens a note with a character reference that is too large, and keeps it as text", () => {
    const text = cell("<pre><code>a&#99999999999;b</code></pre>");
    if (format === MARKDOWN) return void expect(readRichNote("Note", { text, type: format })).toBeUndefined();
    const editor = open(text, format);
    expect(JSON.stringify(editor.getJSON())).toContain("a&#99999999999;b");
    const again = saved(editor, format);
    expect(JSON.stringify(open(again, format).getJSON())).toContain("a&#99999999999;b");
  });

  it("does not throw on a character reference that is too large outside code", () => {
    expect(() => readRichNote("Note", { text: cell("a&#99999999999;b"), type: format })).not.toThrow();
  });

  it.each([
    ["c++", "c++"],
    ["objective c", "objective-c"],
    ["a|b", "a-b"],
    ['x"><img src=x onerror=alert(1)>', "x-img-src-x-onerror-alert-1-"],
    ["_a*b*_", "a-b-"],
  ])("keeps a code block whose language is %s", (language, written) => {
    const editor = intoEmptyCell(format);
    editor.commands.insertContent({
      type: "codeBlock",
      attrs: { language },
      content: [{ type: "text", text: "x = 1" }],
    });
    const text = saved(editor, format);
    expect(text).toContain(`class="language-${written}"`);
    const again = open(text, format);
    const code = JSON.stringify(again.getJSON());
    expect(code).toContain(`"type":"codeBlock","attrs":{"language":"${written}"}`);
    expect(code).toContain("x = 1");
    expect(saved(again, format)).toBe(text);
    expect($tw.wiki.renderText("text/html", format, text)).not.toMatch(/<img/);
  });

  it.each(["<UL><LI>one</LI></UL>", "one</LI>two", "<Pre><code>x</code></Pre>", "a<HR>b"])(
    "never drops %s from the cell",
    (source) => {
      const text = cell(source);
      if (format === WIKITEXT && !readRichNote("Note", { text, type: format })) return;
      const markdown = format === MARKDOWN;
      const editor = new Editor({
        element: document.createElement("div"),
        extensions: noteExtensions("Note", markdown),
        content: markdown ? text : readRichNote("Note", { text, type: format })!.content,
      });
      const written = saved(editor, format).toLowerCase();
      for (const [tag] of source.matchAll(/[a-z]+(?=>)/gi)) expect(written).toContain(tag.toLowerCase());
    },
  );
});

describe.each([WIKITEXT, MARKDOWN] as const)("a %s cell that TiddlyWiki draws", (format) => {
  const cell = (content: string) => `${EMPTY[format].split("c1")[0]}${content}${EMPTY[format].split("c1")[1]}`;

  it("shows task boxes and names the code's language once, with its lines", () => {
    const page = document.createElement("div");
    page.innerHTML = $tw.wiki.renderText(
      "text/html",
      format,
      cell('<ul><li>[ ] open</li><li>[x] done</li></ul><pre><code class="language-js">x<br>  y</code></pre>'),
    );
    const stop = drawLikeEditor(page);
    drawLikeEditor(page)();
    stop();
    expect([...page.querySelectorAll('[role="checkbox"]')].map((box) => box.getAttribute("aria-checked"))).toEqual([
      "false",
      "true",
    ]);
    expect(page.querySelector("ul")!.textContent).toBe("opendone");
    expect([...page.querySelectorAll("[data-language]")].map((pre) => pre.getAttribute("data-language"))).toEqual([
      "js",
    ]);
    expect(page.querySelectorAll("pre br")).toHaveLength(1);
    expect(page.querySelector("pre")!.textContent).toBe("x  y");
  });
});
