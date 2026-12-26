// @vitest-environment node
import { createRequire } from "node:module";
import { Editor } from "@tiptap/core";
import { closeHistory, isHistoryTransaction } from "@tiptap/pm/history";
import { Plugin } from "@tiptap/pm/state";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { citationRanges } from "./citation-chips";
import { noteExtensions, readRichNote } from "./Editor";
import { parseWikitextToDoc } from "./wikitext/parseWikitext";
import { serializeDocToWikitext } from "./wikitext/serializeWikitext";
import { markdownStorageFields, wikitextToMarkdown } from "./wikitext/toMarkdown";
import type { WikiDocJSON } from "./wikitext/types";

declare const $tw: { wiki: { renderText(output: string, type: string, text: string): string } };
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
const open = (text: string) => readRichNote("Note", { text, type: "text/vnd.tiddlywiki" });

let editor: Editor;
afterEach(() => editor?.destroy());

function load(text: string) {
  const note = open(text);
  expect(note?.text).toBe(text);
  editor = new Editor({
    element: document.createElement("div"),
    extensions: noteExtensions("Note", false),
    content: note!.content,
  });
  return editor;
}

const saved = (): string => serializeDocToWikitext(editor.getJSON() as WikiDocJSON);

const at = (word: string) => {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    const index = node.text?.indexOf(word) ?? -1;
    if (found < 0 && index >= 0) found = pos + index;
  });
  expect(found).toBeGreaterThan(-1);
  return found;
};

describe("the lines of a paragraph", () => {
  it.each(["a :: 1\nb :: 2", CARDS, "one\ntwo\n\nthree"])("are saved as they are in %j", (text) => {
    expect(open(text)?.text).toBe(text);
  });

  it("stay when another paragraph is edited", () => {
    load(`${CARDS}\n\nother`);
    editor.commands.insertContentAt(at("other") + 5, "!");
    expect(saved()).toBe(`${CARDS}\n\nother!`);
  });

  it("stay when typed in, split with Enter, joined again and undone", () => {
    load("a :: 1\nb :: 2");
    editor.commands.insertContentAt(at("1") + 1, "0");
    expect(saved()).toBe("a :: 10\nb :: 2");
    editor.view.dispatch(closeHistory(editor.state.tr));
    editor.commands.setTextSelection(at("b") + 1);
    editor.commands.keyboardShortcut("Enter");
    expect(saved()).toBe("a :: 10\nb\n\n :: 2");
    editor.commands.undo();
    expect(saved()).toBe("a :: 10\nb :: 2");
    const end = at("10") + 2;
    editor.commands.deleteRange({ from: end, to: end + 1 });
    expect(saved()).toBe("a :: 10b :: 2");
  });

  it("add no empty line for a break at an end of the paragraph", () => {
    load("a\nb");
    editor.commands.setTextSelection(at("b"));
    editor.commands.keyboardShortcut("Enter");
    expect(saved()).toBe("a\n\nb");
  });

  it("copy and paste as lines", () => {
    load("a :: 1\nb :: 2\n\nx");
    editor.commands.setTextSelection({ from: 1, to: at("2") + 1 });
    const { dom, text } = editor.view.serializeForClipboard(editor.state.selection.content());
    expect(text).toBe("a :: 1\nb :: 2");
    editor.commands.setTextSelection(at("x") + 1);
    editor.view.pasteHTML(dom.innerHTML);
    expect(saved()).toBe("a :: 1\nb :: 2\n\nxa :: 1\nb :: 2");
  });

  it("stay under a mark that spans them", () => {
    load("ab\ncd");
    editor.commands.setTextSelection({ from: at("ab"), to: at("cd") + 2 });
    editor.commands.toggleBold();
    const text = "''ab\ncd''";
    expect(saved()).toBe(text);
    expect(open(text)?.text).toBe(text);
  });

  it.each(["* x", "# x", "> x", "- x", "---", "```"])("do not become another block when one reads %j", (line) => {
    load("a\nb");
    editor.commands.insertContentAt({ from: at("b"), to: at("b") + 1 }, { type: "text", text: line });
    const { content } = open(saved())!;
    expect(content.content?.map((node) => node.type)).toEqual(["paragraph"]);
    expect(
      saved()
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

  it.each([
    ["Steps\n2. boil", "Steps\n2\\. boil"],
    ["Steps\n2) boil", "Steps\n2\\) boil"],
    ["2. boil", "2\\. boil"],
    ["a\n- b\nc", "a\n\\- b\nc"],
  ])("are converted to Markdown that reads like %j", (text, markdown) => {
    const render = (source: string, type: string) => $tw.wiki.renderText("text/html", type, source);
    expect(markdownStorageFields("Note", { title: "Note", text }, render)?.text).toBe(markdown);
  });

  it("are kept when the note is stored as Markdown", () => {
    expect(wikitextToMarkdown("a :: 1\nb :: 2\n- c")).toBe("a :: 1\nb :: 2\n\\- c");
  });
});

describe("a paragraph of several lines that goes into a code block", () => {
  const LINES = "a :: 1\nb :: 2";

  it("keeps its lines when they are dragged into one", () => {
    load(`\`\`\`\nx\n\`\`\`\n\n${LINES}`);
    editor.commands.setTextSelection({ from: at("a ::"), to: at("2") + 1 });
    editor.view.dragging = { slice: editor.state.selection.content(), move: true };
    editor.view.posAtCoords = () => ({ pos: at("x") + 1, inside: -1 });
    const drop = new window.Event("drop", { cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: { getData: () => "", files: [] } });
    editor.view.dom.dispatchEvent(drop);
    expect(saved()).toBe(`\`\`\`\nx${LINES}\n\`\`\``);
  });

  it("keeps its lines when it becomes one", () => {
    load(LINES);
    editor.commands.toggleCodeBlock();
    expect(saved()).toBe(`\`\`\`\n${LINES}\n\`\`\``);
  });

  it("keeps its lines when three backticks are typed in front of it", () => {
    load(LINES);
    editor.commands.insertContent("```");
    const { from } = editor.state.selection;
    const typed = () => editor.state.tr.insertText(" ");
    expect(editor.view.someProp("handleTextInput", (handle) => handle(editor.view, from, from, " ", typed))).toBe(true);
    expect(saved()).toBe(`\`\`\`\n${LINES}\n\`\`\``);
  });

  it.each(["Backspace", "Delete"])("keeps its lines when %s joins it to the code block above", (key) => {
    load(`\`\`\`\nx\n\`\`\`\n\n${LINES}`);
    editor.commands.setTextSelection(key === "Delete" ? 2 : at("a ::"));
    editor.commands.keyboardShortcut(key);
    expect(saved()).toBe(`\`\`\`\nx${LINES}\n\`\`\``);
  });

  it("keeps its lines when pasted into one", () => {
    load(`\`\`\`\nx\n\`\`\`\n\n${LINES}`);
    editor.commands.setTextSelection({ from: at("a ::"), to: at("2") + 1 });
    const { dom, text } = editor.view.serializeForClipboard(editor.state.selection.content());
    editor.commands.setTextSelection(at("x") + 1);
    const data: Record<string, string> = { "text/html": dom.innerHTML, "text/plain": text };
    const paste = new window.Event("paste", { cancelable: true });
    Object.defineProperty(paste, "clipboardData", { value: { getData: (type: string) => data[type] ?? "" } });
    editor.view.dom.dispatchEvent(paste);
    expect(saved()).toBe(`\`\`\`\nx${LINES}\n\`\`\`\n\n${LINES}`);
  });

  it("is one step for Undo", () => {
    load(LINES);
    editor.commands.toggleCodeBlock();
    editor.commands.undo();
    expect(saved()).toBe(LINES);
  });

  it("keeps its words apart as a heading", () => {
    load(LINES);
    editor.commands.setHeading({ level: 2 });
    expect(saved()).toBe("!! a :: 1 b :: 2");
  });
});

describe("Undo and Redo of lines that went into a code block", () => {
  const LINES = "a :: 1\nb :: 2";
  const FENCED = `\`\`\`\nx\n\`\`\`\n\n${LINES}`;

  const enter = {
    "the command": [LINES, () => editor.commands.toggleCodeBlock()],
    "three backticks": [
      LINES,
      () => {
        editor.commands.insertContent("```");
        const { from } = editor.state.selection;
        const typed = () => editor.state.tr.insertText(" ");
        editor.view.someProp("handleTextInput", (handle) => handle(editor.view, from, from, " ", typed));
      },
    ],
    Backspace: [
      FENCED,
      () => {
        editor.commands.setTextSelection(at("a ::"));
        editor.commands.keyboardShortcut("Backspace");
      },
    ],
    Delete: [
      FENCED,
      () => {
        editor.commands.setTextSelection(2);
        editor.commands.keyboardShortcut("Delete");
      },
    ],
    drag: [
      FENCED,
      () => {
        editor.commands.setTextSelection({ from: at("a ::"), to: at("2") + 1 });
        editor.view.dragging = { slice: editor.state.selection.content(), move: true };
        editor.view.posAtCoords = () => ({ pos: at("x") + 1, inside: -1 });
        const drop = new window.Event("drop", { cancelable: true });
        Object.defineProperty(drop, "dataTransfer", { value: { getData: () => "", files: [] } });
        editor.view.dom.dispatchEvent(drop);
      },
    ],
  } satisfies Record<string, [string, () => void]>;

  it.each(Object.entries(enter))("give the same text each time after %s", (_name, [text, act]) => {
    load(text);
    editor.view.dispatch(closeHistory(editor.state.tr));
    act();
    const done = saved();
    expect(done).toContain(LINES);
    for (let i = 0; i < 2; i++) {
      editor.commands.undo();
      expect(saved().replace(/```$\n\n$/, "")).toBe(text);
      editor.commands.redo();
      expect(saved()).toBe(done);
    }
  });

  it("keeps the lines of a block that changes right after Undo", () => {
    load(LINES);
    editor.commands.insertContent("z");
    const afterUndo = new Plugin({
      appendTransaction: (transactions, _before, { doc, tr, schema }) =>
        transactions.some(isHistoryTransaction)
          ? tr.setBlockType(1, doc.content.size - 1, schema.nodes.codeBlock)
          : null,
    });
    editor.registerPlugin(afterUndo, (plugin, plugins) => [plugin, ...plugins]);
    editor.commands.undo();
    expect(saved()).toBe(`\`\`\`\n${LINES}\n\`\`\``);
  });
});

describe("a citation over two lines", () => {
  it("is found as one", () => {
    load("[@doe;\n@roe]");
    expect(citationRanges(editor.state.doc).map((range) => range.items.map((item) => item.key))).toEqual([
      ["doe", "roe"],
    ]);
  });
});
