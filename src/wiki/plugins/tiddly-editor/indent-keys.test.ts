// @vitest-environment node
import { createRequire } from "node:module";
import { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { noteExtensions } from "./Editor";
import { parseWikitextToDoc } from "./wikitext/parseWikitext";
import { serializeDocToWikitext } from "./wikitext/serializeWikitext";
import type { WikiNodeJSON } from "./wikitext/types";

declare const $tw: { wiki: { parseText(type: string, text: string): { tree: never[] } } };
const require = createRequire(import.meta.url);

beforeAll(async () => {
  const tw = require("tiddlywiki").TiddlyWiki();
  tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  const { window } = new (require("jsdom").JSDOM)("");
  const { document, Node, KeyboardEvent, MutationObserver, navigator, getComputedStyle } = window;
  window.Element.prototype.scrollIntoView = () => {};
  const globals = { $tw: tw, window, document, Node, KeyboardEvent, MutationObserver, getComputedStyle };
  Object.assign(globalThis, globals);
  Object.defineProperty(globalThis, "navigator", { value: navigator, configurable: true });
  const isShadow = tw.wiki.isShadowTiddler;
  tw.wiki.isShadowTiddler = (title: string) =>
    title === "$:/plugins/tiddly-cite/cite.js" || isShadow.call(tw.wiki, title);
});

let editor: Editor;
afterEach(() => editor.destroy());

const open = (text: string, markdown = false) => {
  const content = markdown ? text : parseWikitextToDoc(text);
  const element = document.body.appendChild(document.createElement("main"));
  editor = new Editor({ element, extensions: noteExtensions("Note", markdown), content });
};
const saved = () =>
  serializeDocToWikitext(
    editor.getJSON() as { content: WikiNodeJSON[] },
    (source) => $tw.wiki.parseText("text/vnd.tiddlywiki", source).tree,
  );
const at = (word: string) => {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found < 0 && node.text?.includes(word)) found = pos + node.text.indexOf(word);
  });
  expect(found).toBeGreaterThan(0);
  return found;
};
const press = (key: string, shiftKey = false) => {
  const event = new window.KeyboardEvent("keydown", { key, shiftKey, cancelable: true });
  return editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, event)) ?? false;
};
const tab = () => press("Tab");
const shiftTab = () => press("Tab", true);
const selected = () => editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to, "|");
const levels = () => (editor.getJSON().content ?? []).map((node) => Number(node.attrs?.indent ?? 0));
const inMargin = (level: number, text: string) => `@@margin-left:${level * 2}rem;\n${text}\n@@`;

describe("indent keys", () => {
  it.each(["one", "! one", "<<<\none\n<<<", "> one"])("indents and outdents %j", (text) => {
    open(text);
    editor.commands.setTextSelection(at("one") + 1);
    const { from, to } = editor.state.selection;
    expect(tab()).toBe(true);
    expect(saved().startsWith("@@margin-left:2rem;")).toBe(true);
    expect(editor.state.selection).toMatchObject({ from, to });
    expect(shiftTab()).toBe(true);
    expect(saved()).toBe(text);
  });

  it("keeps a mark that was switched off at the cursor", () => {
    open("//one//");
    editor.commands.setTextSelection(at("one") + 3);
    editor.commands.unsetItalic();
    tab();
    editor.commands.insertContent("two");
    expect(saved()).toBe(inMargin(1, "//one//two"));
  });

  it("indents a table that the selection reaches from outside", () => {
    open("one\n\n|a|b|\n\ntwo");
    editor.commands.setTextSelection({ from: at("one"), to: at("two") });
    tab();
    expect(levels()).toEqual([1, 1, 1]);
  });

  it("indents a selected divider", () => {
    open("one\n\n---\n\ntwo");
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, 5)));
    tab();
    expect(saved()).toBe(`one\n\n${inMargin(1, "---")}\n\ntwo`);
    expect(editor.state.selection).toBeInstanceOf(NodeSelection);
  });

  it("indents every block the selection touches, up to 6, and undoes it at once", () => {
    const text = "one\n\n! two\n\n* item\n\n```\ncode\n```\n\nthree\n\nfour";
    open(text);
    editor.commands.setTextSelection({ from: at("one") + 1, to: at("three") + 1 });
    const words = selected();
    tab();
    expect(levels()).toEqual([1, 1, 0, 0, 1, 0]);
    expect(selected()).toBe(words);
    editor.commands.undo();
    expect(saved()).toBe(text);
    for (let i = 0; i < 8; i++) tab();
    expect(levels()).toEqual([6, 6, 0, 0, 6, 0]);
  });

  it.each(["item", "cell", "code", "quoted"])("leaves Tab in a list, table or code block: %s", (word) => {
    const text = `@@margin-left:2rem;\n<<<\n* quoted\n<<<\n@@\n\n* item\n\n|cell|end|\n\n\`\`\`\ncode\n\`\`\``;
    open(text);
    editor.commands.setTextSelection(at(word) + 1);
    tab();
    const shiftTabStaysInside = word === "cell" || word === "code";
    if (shiftTabStaysInside) shiftTab();
    expect(saved()).toBe(text);
  });

  it("leaves Shift+Tab to the title when no touched block has an indent", () => {
    open("one");
    expect(shiftTab()).toBe(false);
  });

  it("indents only the blocks that the saved text keeps", () => {
    open("one\n\n@@.red\ntwo\n@@\n\nthree");
    editor.commands.selectAll();
    tab();
    expect(levels()).toEqual([1, 0, 1]);
    expect(saved()).toBe(`${inMargin(1, "one")}\n\n@@.red\ntwo\n@@\n\n${inMargin(1, "three")}`);
  });

  it("indents an empty line, for the words to come", () => {
    open("");
    expect(tab()).toBe(true);
    editor.commands.insertContent("one");
    expect(saved()).toBe(inMargin(1, "one"));
    press("Enter");
    expect(tab()).toBe(true);
    editor.commands.insertContent("two");
    expect(saved()).toBe(`${inMargin(1, "one")}\n\n${inMargin(2, "two")}`);
  });

  it.each(["! one", "<<<\none\n<<<"])("keeps the indent of %j while a trailing space is typed", (text) => {
    open(text);
    editor.commands.setTextSelection(at("one") + 3);
    editor.commands.insertContent(" ");
    expect(tab()).toBe(true);
    const spaced = text.replace("one", "one ");
    expect(saved()).toBe(inMargin(1, spaced));
    expect(editor.view.dom.querySelector(".ml-0\\!")).toBeNull();
    editor.commands.insertContent("two");
    expect(saved()).toBe(inMargin(1, text.replace("one", "one two")));
  });

  it("keeps the level on Enter, and outdents on Enter in an empty block and Backspace at a block start", () => {
    open(inMargin(2, "one"));
    editor.commands.setTextSelection(at("one") + 3);
    press("Enter");
    expect(levels()).toEqual([2, 2]);
    press("Enter");
    expect(levels()).toEqual([2, 1]);
    press("Backspace");
    expect(levels()).toEqual([2, 0]);
    editor.commands.setTextSelection(at("one"));
    press("Backspace");
    expect(levels()[0]).toBe(1);
    open(inMargin(1, "<<<\nquoted\n<<<"));
    editor.commands.setTextSelection(at("quoted"));
    press("Backspace");
    expect(saved()).toBe("<<<\nquoted\n<<<");
  });

  it.each([
    ["below", 2, [1, 0]],
    ["''below", 1, []],
  ])("Backspace before %j under an outline outdents it, then selects the outline", (text, level, steps) => {
    open(`<$tiddly-bullets-outline/>\n\n${inMargin(level, text)}`);
    const selection = () => (editor.state.selection as NodeSelection).node?.type.name;
    editor.commands.setTextSelection(at("below") - text.indexOf("below"));
    for (const step of steps) {
      press("Backspace");
      expect([levels()[1], selection()]).toEqual([step, undefined]);
    }
    press("Backspace");
    expect([editor.state.doc.childCount, selection()]).toEqual([2, "outlineBlock"]);
  });

  it.each(["''", "<String>", "//", "^^"])("shows no indent that the save drops after %j is typed", (sign) => {
    const unshown = () => editor.view.dom.querySelectorAll("p.ml-0\\!").length;
    open(`${inMargin(1, "---")}\n\n${inMargin(2, "alpha\n\nbeta\n\ngamma")}`);
    editor.commands.insertContentAt(at("alpha") + 5, { type: "text", text: ` x${sign}y` });
    expect([saved().includes("4rem"), unshown()]).toEqual([false, 3]);
    editor.commands.setTextSelection(at("gamma"));
    expect(shiftTab()).toBe(false);
    press("Backspace");
    expect(editor.state.doc.childCount).toBe(3);
    editor.commands.setNodeSelection(0);
    expect([shiftTab(), levels()[0]]).toEqual([true, 0]);
    editor.commands.insertContentAt(at("alpha") + 8 + sign.length, { type: "text", text: sign.replace("<", "</") });
    expect(unshown()).toBe(0);
  });

  it("changes nothing in a Markdown note", () => {
    open("one", true);
    editor.view.dom.focus();
    const { doc } = editor.state;
    expect(tab()).toBe(true);
    expect(shiftTab()).toBe(false);
    expect(editor.state.doc).toBe(doc);
  });

  it.each(["/", "[[@"])("leaves Tab to the menu that %j opens", async (typed) => {
    open("");
    Object.assign(window, { __TW_TAURI_BRIDGE__: { cite_library: async () => [] } });
    editor.view.dom.focus();
    editor.commands.insertContent(typed === "/" ? "/" : "[@");
    await new Promise((done) => setTimeout(done, 20));
    tab();
    expect(levels()).toEqual([0]);
    expect(editor.state.doc.textContent).not.toBe("");
  });
});
