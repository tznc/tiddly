// @vitest-environment node
import { createRequire } from "node:module";
import { Editor } from "@tiptap/core";
import { closeHistory, isHistoryTransaction } from "@tiptap/pm/history";
import { Plugin } from "@tiptap/pm/state";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { citationRanges } from "./citation-chips";
import { keepCitations } from "./citation-picker";
import { noteExtensions, readRichNote } from "./Editor";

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

const PLAIN = "a :: 1\nb :: 2\nc :: 3";
const open = (text: string) => readRichNote("Note", { text, type: "text/x-markdown" });

let editor: Editor;
afterEach(() => editor?.destroy());

const create = (content: string | object) =>
  (editor = new Editor({
    element: document.createElement("div"),
    extensions: noteExtensions("Note", true),
    content,
  }));

function load(text: string) {
  const note = open(text);
  expect(note?.text).toBe(text);
  return create(note!.content);
}

const saved = (): string =>
  (editor.storage as unknown as { markdown: { getMarkdown(): string } }).markdown.getMarkdown();

const at = (word: string) => {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    const index = node.text?.indexOf(word) ?? -1;
    if (found < 0 && index >= 0) found = pos + index;
  });
  expect(found).toBeGreaterThan(-1);
  return found;
};

describe("the lines of a Markdown paragraph", () => {
  it.each([
    "a :: 1\nb :: 2",
    PLAIN,
    "one\ntwo\n\nthree",
    "- one\n  two",
    "> one\n> two",
    "**a**\nb",
    "see [@doe;\n@roe]",
  ])("are saved as they are in %j", (text) => {
    create(text);
    expect(open(text)?.text ?? keepCitations(saved())).toBe(text);
  });

  it("stay when another paragraph is edited", () => {
    load(`${PLAIN}\n\nother`);
    editor.commands.insertContentAt(at("other") + 5, "!");
    expect(saved()).toBe(`${PLAIN}\n\nother!`);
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
    expect(saved()).toBe("**ab\ncd**");
    expect(open("**ab\ncd**")?.text).toBe("**ab\ncd**");
  });

  it.each(["* x", "# x", "> x", "- x", "1. x", ": x", "---", "===", "|-|", "```"])(
    "do not become another block when one reads %j",
    (line) => {
      load("a\nb");
      editor.commands.insertContentAt({ from: at("b"), to: at("b") + 1 }, { type: "text", text: line });
      create(saved());
      expect(editor.getJSON().content?.map((node) => node.type)).toEqual(["paragraph"]);
      expect(editor.getText().replace(/\s/g, "")).toBe(`a${line}`.replace(/\s/g, ""));
    },
  );
});

describe("a Markdown paragraph of several lines that goes into a code block", () => {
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

  it.each(["Backspace", "Delete"])("keeps its lines when %s joins it to the code block above", (key) => {
    load(`\`\`\`\nx\n\`\`\`\n\n${LINES}`);
    editor.commands.setTextSelection(key === "Delete" ? 2 : at("a ::"));
    editor.commands.keyboardShortcut(key);
    expect(saved()).toBe(`\`\`\`\nx${LINES}\n\`\`\``);
  });
});

describe("a break at the edge of something", () => {
  it.each([
    ["a\nb", "a\\\nb"],
    ["> a\n> b", "> a\\\n> b"],
    ["- a\n  b", "- a\\\n  b"],
  ])("writes nothing after Shift+Enter at the end of a line of %j", (source, text) => {
    load(source);
    editor.commands.setTextSelection(at("a") + 1);
    editor.commands.keyboardShortcut("Shift-Enter");
    expect(saved()).toBe(text);
  });

  it("writes nothing before Shift+Enter at the start of a line", () => {
    load("a\nb");
    editor.commands.setTextSelection(at("b"));
    editor.commands.keyboardShortcut("Shift-Enter");
    expect(saved()).toBe("a\\\nb");
  });

  it("leaves no backslash when the paragraph ends with both", () => {
    load("a\nb");
    editor.commands.setTextSelection(at("b"));
    editor.commands.deleteRange({ from: at("b"), to: at("b") + 1 });
    editor.commands.setTextSelection(at("a") + 1);
    editor.commands.keyboardShortcut("Shift-Enter");
    expect(saved()).toBe("a");
  });

  it.each([
    ["bold", "**ab**\ncd"],
    ["italic", "*ab*\ncd"],
    ["strike", "~~ab~~\ncd"],
  ])("ends %s before the break", (mark, text) => {
    load("ab\ncd");
    editor.commands.setTextSelection({ from: at("ab"), to: at("ab") + 3 });
    editor.commands.toggleMark(mark);
    expect(saved()).toBe(text);
    expect(open(text)?.text).toBe(text);
  });

  it("starts bold after the break", () => {
    load("ab\ncd");
    editor.commands.setTextSelection({ from: at("cd") - 1, to: at("cd") + 2 });
    editor.commands.toggleBold();
    expect(saved()).toBe("ab\n**cd**");
  });

  it("ends a link before the break", () => {
    load("ab\ncd");
    editor.commands.setTextSelection({ from: at("ab"), to: at("ab") + 3 });
    editor.commands.setLink({ href: "https://a.test" });
    expect(saved()).toBe("[ab](https://a.test)\ncd");
  });

  it("does not split the paragraph at a line of only spaces", () => {
    load("a\nb");
    editor.commands.setTextSelection(at("b"));
    editor.commands.insertContent([{ type: "text", text: "   " }, { type: "softBreak" }]);
    expect(saved()).toBe("a\nb");
  });
});

describe("citations over two lines", () => {
  it("are found as one", () => {
    load("[@doe;\n@roe]");
    expect(citationRanges(editor.state.doc).map((range) => range.items.map((item) => item.key))).toEqual([
      ["doe", "roe"],
    ]);
  });

  it.each(["```\n\\[\nme@host\n\\]\n```", "```\n\\[@key\\]\n```", "`\\[@key\\]`", "a `\\[`\nme@host\n`\\]` b"])(
    "leave the backslashes of the code %j",
    (markdown) => {
      expect(keepCitations(markdown)).toBe(markdown);
    },
  );

  it("are still unescaped after code and an escaped backtick", () => {
    expect(keepCitations("`x` \\` \\[@a;\n@b\\]")).toBe("`x` \\` [@a;\n@b]");
  });
});

describe("Undo and Redo of Markdown lines that went into a code block", () => {
  const LINES = "a :: 1\nb :: 2";
  const FENCED = `\`\`\`\nx\n\`\`\`\n\n${LINES}`;

  const enter = {
    "the command": [LINES, () => editor.commands.toggleCodeBlock()],
    "three backticks": [
      LINES,
      () => {
        editor.view.dispatch(editor.state.tr.insertText("```"));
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

describe("Undo and Redo of a mark taken off a break", () => {
  it("give the same text each time", () => {
    load("ab\ncd");
    editor.view.dispatch(closeHistory(editor.state.tr));
    editor.commands.setTextSelection({ from: at("ab"), to: at("ab") + 3 });
    editor.commands.toggleBold();
    for (let i = 0; i < 2; i++) {
      editor.commands.undo();
      expect(saved()).toBe("ab\ncd");
      editor.commands.redo();
      expect(saved()).toBe("**ab**\ncd");
    }
  });
});
