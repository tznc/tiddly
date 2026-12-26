// @vitest-environment node
import { createRequire } from "node:module";
import { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { noteExtensions, readRichNote } from "./Editor";
import { parseWikitextToDoc } from "./wikitext/parseWikitext";
import { serializeDocToWikitext } from "./wikitext/serializeWikitext";
import { wikitextToMarkdown } from "./wikitext/toMarkdown";
import type { WikiDocJSON } from "./wikitext/types";

const require = createRequire(import.meta.url);

type Tw = {
  preloadTiddlers: Record<string, string>[];
  boot: { argv: string[]; boot(callback: () => void): void };
};

beforeAll(async () => {
  const tw = require("tiddlywiki").TiddlyWiki() as Tw;
  tw.preloadTiddlers = [];
  tw.boot.argv = ["+plugins/tiddlywiki/markdown", "--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  const { window } = new (require("jsdom").JSDOM)("");
  Object.assign(globalThis, {
    $tw: tw,
    window,
    document: window.document,
    Node: window.Node,
    DOMParser: window.DOMParser,
    MutationObserver: window.MutationObserver,
    KeyboardEvent: window.KeyboardEvent,
    ClipboardEvent: window.Event,
    getComputedStyle: window.getComputedStyle,
  });
});

const CARDS = "a :: 1 <!--srs:aaa-->\nb :: 2 <!--srs:bbb-->\nc :: 3";
const open = (text: string, markdown = false) =>
  readRichNote("Note", {
    text,
    type: markdown ? "text/x-markdown" : "text/vnd.tiddlywiki",
  });

let editor: Editor;
afterEach(() => editor?.destroy());

function load(text: string, markdown = false) {
  const note = open(text, markdown);
  expect(note?.text).toBe(text);
  editor = new Editor({
    element: document.createElement("div"),
    extensions: noteExtensions("Note", markdown),
    content: note!.content,
  });
  return editor;
}

const saved = (markdown = false): string =>
  markdown
    ? (editor.storage as unknown as { markdown: { getMarkdown(): string } }).markdown.getMarkdown()
    : serializeDocToWikitext(editor.getJSON() as WikiDocJSON);

const at = (word: string) => {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    const index = node.text?.indexOf(word) ?? -1;
    if (found < 0 && index >= 0) found = pos + index;
  });
  expect(found).toBeGreaterThan(-1);
  return found;
};

describe.each([["wikitext", false]])("the lines of a paragraph in %s", (_name, markdown) => {
  const cards = markdown ? CARDS.replace(/ <!--srs:\w+-->/g, "") : CARDS;

  it.each(["a :: 1\nb :: 2", cards, "one\ntwo\n\nthree"])("are saved as they are in %j", (text) => {
    expect(open(text, markdown)?.text).toBe(text);
  });

  it("stay when another paragraph is edited", () => {
    load(`${cards}\n\nother`, markdown);
    editor.commands.insertContentAt(at("other") + 5, "!");
    expect(saved(markdown)).toBe(`${cards}\n\nother!`);
  });

  it("stay when typed in, split with Enter, joined again and undone", () => {
    load("a :: 1\nb :: 2", markdown);
    editor.commands.insertContentAt(at("1") + 1, "0");
    expect(saved(markdown)).toBe("a :: 10\nb :: 2");
    editor.view.dispatch(closeHistory(editor.state.tr));
    editor.commands.setTextSelection(at("b") + 1);
    editor.commands.keyboardShortcut("Enter");
    expect(saved(markdown)).toBe("a :: 10\nb\n\n :: 2");
    editor.commands.undo();
    expect(saved(markdown)).toBe("a :: 10\nb :: 2");
    const end = at("10") + 2;
    editor.commands.deleteRange({ from: end, to: end + 1 });
    expect(saved(markdown)).toBe("a :: 10b :: 2");
  });

  it("add no empty line for a break at an end of the paragraph", () => {
    load("a\nb", markdown);
    editor.commands.setTextSelection(at("b"));
    editor.commands.keyboardShortcut("Enter");
    expect(saved(markdown)).toBe("a\n\nb");
  });

  it("copy and paste as lines", () => {
    load("a :: 1\nb :: 2\n\nx", markdown);
    editor.commands.setTextSelection({ from: 1, to: at("2") + 1 });
    const { dom, text } = editor.view.serializeForClipboard(editor.state.selection.content());
    expect(text).toBe("a :: 1\nb :: 2");
    editor.commands.setTextSelection(at("x") + 1);
    editor.view.pasteHTML(dom.innerHTML);
    expect(saved(markdown)).toBe("a :: 1\nb :: 2\n\nxa :: 1\nb :: 2");
  });

  it("stay under a mark that spans them", () => {
    load("ab\ncd", markdown);
    editor.commands.setTextSelection({ from: at("ab"), to: at("cd") + 2 });
    editor.commands.toggleBold();
    const text = markdown ? "**ab\ncd**" : "''ab\ncd''";
    expect(saved(markdown)).toBe(text);
    expect(open(text, markdown)?.text).toBe(text);
  });

  it.each(["* x", "# x", "> x", "- x", "---", "```"])("do not become another block when one reads %j", (line) => {
    load("a\nb", markdown);
    editor.commands.insertContentAt({ from: at("b"), to: at("b") + 1 }, { type: "text", text: line });
    const { content } = open(saved(markdown), markdown)!;
    expect(content.content?.map((node) => node.type)).toEqual(["paragraph"]);
    expect(
      saved(markdown)
        .replaceAll("&gt;", ">")
        .replace(/[\\\s]/g, ""),
    ).toBe(`a${line}`.replace(/\s/g, ""));
  });
});

describe("the lines of a wikitext paragraph", () => {
  it.each(["! x", "; x", ": x", "|x|", "<<x>>", "{{x}}"])("do not become another block when one reads %j", (line) => {
    load("a\nb");
    editor.commands.insertContentAt({ from: at("b"), to: at("b") + 1 }, { type: "text", text: line });
    expect(saved()).toBe(`a ${line}`);
  });

  it("show as new lines, apart from a hard break", () => {
    load("a\nb<br>c");
    expect(editor.view.dom.querySelectorAll("br[data-soft-break]")).toHaveLength(1);
    expect(editor.state.doc.textContent).toBe("a bc");
  });

  it.each([
    "@@margin-left:2rem;\na :: 1\nb :: 2\n@@",
    "<<<\na :: 1\nb :: 2\n<<<",
    "<$list filter=x>\n\na :: 1\nb :: 2\n</$list>",
  ])("are kept inside %j", (text) => {
    const doc = parseWikitextToDoc(text);
    expect(serializeDocToWikitext(doc)).toContain("a :: 1\nb :: 2");
  });

  it("are read from a note with CRLF", () => {
    expect(serializeDocToWikitext(parseWikitextToDoc("a :: 1\r\nb :: 2"))).toBe("a :: 1\nb :: 2");
  });

  it("keep their indent when a line starts with a highlight after an edit", () => {
    load("@@margin-left:2rem;\na\nb\n@@");
    editor.commands.insertContentAt(
      { from: at("b"), to: at("b") + 1 },
      { type: "text", text: "h", marks: [{ type: "highlight" }] },
    );
    expect(saved()).toBe("@@margin-left:2rem;\na @@h@@\n@@");
  });

  it("are joined where code runs over them, as before", () => {
    expect(serializeDocToWikitext(parseWikitextToDoc("`a\nb`\nc"))).toBe("`a b` c");
  });

  it.each(["$$\na\nb\n$$", "a <!-- one\ntwo --> b"])("leave %j out of the rich editor, as before", (text) => {
    expect(open(text)).toBeUndefined();
  });

  it("are kept when the note is stored as Markdown", () => {
    expect(wikitextToMarkdown("a :: 1\nb :: 2\n- c")).toBe("a :: 1\nb :: 2\n\\- c");
  });
});
