// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import { noteExtensions } from "./Editor";
import { serializeDocToWikitext } from "./wikitext/serializeWikitext";

vi.stubGlobal("ClipboardEvent", Event);
vi.stubGlobal("$tw", {
  Wiki: { parsers: {} },
  wiki: { getTiddler: () => undefined, parseText: () => ({ tree: [] }) },
});

let editor: Editor;
afterEach(() => editor.destroy());

const open = (content = "") => {
  editor = new Editor({
    element: document.createElement("div"),
    extensions: noteExtensions("Note", false),
    content,
  });
  editor.commands.focus("end");
};

const type = (text: string) => {
  for (const char of text) {
    const { from, to } = editor.state.selection;
    const insert = () => editor.state.tr.insertText(char, from, to);
    if (!editor.view.someProp("handleTextInput", (handle) => handle(editor.view, from, to, char, insert))) {
      editor.view.dispatch(insert());
    }
  }
};

const macros = () =>
  (editor.getJSON().content ?? []).filter((node) => node.type === "macroCallBlock").map((node) => node.attrs);
const wikitext = () => serializeDocToWikitext(editor.getJSON() as never).trim();

const enter = () => editor.commands.keyboardShortcut("Enter");

describe("Enter after a macro call in a wikitext note", () => {
  it.each([
    ["<<version>>", { name: "version", argsSource: "" }],
    ['<<toc tag:"My books">>', { name: "toc", argsSource: 'tag:"My books"' }],
  ])("makes a block of a line that is only %s, and typing goes on below it", (source, attrs) => {
    open();
    type(source);
    enter();
    type("after");
    expect(macros()).toEqual([attrs]);
    expect(wikitext()).toBe(`${source}\n\nafter`);
  });

  it("does not split a line that starts with one", () => {
    open();
    type("<<now>> is today");
    enter();
    expect(macros()).toEqual([]);
    expect(wikitext()).toBe("<<now>> is today");
  });

  it.each(["See <<version>>", "<<<quote>>", "<<>>"])("starts a new line after %s", (text) => {
    open();
    type(text);
    enter();
    type("after");
    expect(macros()).toEqual([]);
    expect(editor.getText()).toBe(`${text}\n\nafter`);
  });

  it("starts a new item in a list, whose items hold one line", () => {
    open("<ul><li><p></p></li></ul>");
    type("<<version>>");
    enter();
    type("after");
    expect(wikitext()).toBe("* <<version>>\n* after");
  });

  it("splits the line when the cursor is inside the call", () => {
    open("<p>&lt;&lt;version&gt;&gt;</p>");
    editor.commands.setTextSelection(3);
    enter();
    expect(macros()).toEqual([]);
  });
});
