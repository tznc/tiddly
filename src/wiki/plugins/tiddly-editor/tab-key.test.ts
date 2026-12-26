import { Editor as TiptapEditor, generateJSON } from "@tiptap/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { noteExtensions } from "./Editor";

const NOTE = "<p>para</p><h1>head</h1><blockquote><p>quote</p></blockquote><pre><code>code</code></pre>";
const LIST = "<ul><li><p>first</p></li><li><p>second</p></li></ul>";
const TABLE = "<table><tbody><tr><td><p>one</p></td><td><p>two</p></td></tr></tbody></table>";

describe.each([
  ["wikitext", false],
  ["Markdown", true],
])("Tab in the %s editor", (_name, markdown) => {
  let editor: TiptapEditor;
  const open = (html: string, editable = true) => {
    const extensions = noteExtensions("My Page", markdown);
    editor = new TiptapEditor({
      element: document.body.appendChild(document.createElement("main")),
      extensions,
      content: generateJSON(html, extensions),
      editable,
    });
  };
  const cursorIn = (text: string) => {
    let pos = -1;
    editor.state.doc.descendants((node, at) => {
      if (node.isText && node.text === text) pos = at + 1;
    });
    expect(pos).toBeGreaterThan(0);
    editor.commands.setTextSelection(pos);
  };
  const press = (modifiers: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", {
      key: "Tab",
      keyCode: 9,
      bubbles: true,
      cancelable: true,
      ...modifiers,
    });
    editor.view.dom.dispatchEvent(event);
    return event.defaultPrevented;
  };

  beforeEach(() => vi.stubGlobal("$tw", { Wiki: { parsers: {} }, wiki: {} }));

  afterEach(() => {
    editor.destroy();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  it.each(["para", "head", "quote", "code", "first"])("stays in the editor and changes nothing: %s", (text) => {
    open(NOTE + LIST);
    cursorIn(text);
    const { doc, selection } = editor.state;
    expect(press()).toBe(true);
    expect(editor.state.doc.toJSON()).toEqual(doc.toJSON());
    expect(editor.state.selection.toJSON()).toEqual(selection.toJSON());
  });

  it("still indents the second list item", () => {
    open(LIST);
    cursorIn("second");
    expect(press()).toBe(true);
    expect(editor.getHTML()).toContain("<p>first</p><ul");
  });

  it("still moves to the next table cell, and adds a row after the last", () => {
    open(TABLE);
    cursorIn("one");
    expect(press()).toBe(true);
    expect(editor.state.selection.$from.parent.textContent).toBe("two");
    expect(press()).toBe(true);
    expect(editor.getHTML().match(/<tr/g)).toHaveLength(2);
  });

  it("leaves Tab with Shift, Ctrl, Alt or Meta alone", () => {
    open(NOTE);
    cursorIn("para");
    for (const key of ["shiftKey", "ctrlKey", "altKey", "metaKey"]) expect(press({ [key]: true })).toBe(false);
  });

  it("does not trap the focus when read-only", () => {
    open(NOTE, false);
    expect(press()).toBe(false);
  });
});
