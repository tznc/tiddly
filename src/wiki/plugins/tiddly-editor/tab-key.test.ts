import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { Editor as TiptapEditor, generateJSON } from "@tiptap/core";
import { EditorContent } from "@tiptap/react";
import { createElement } from "react";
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
    editor.view.dom.focus();
  };
  const cursorIn = (text: string) => {
    let pos = -1;
    editor.state.doc.descendants((node, at) => {
      if (node.isText && node.text === text) pos = at + 1;
    });
    expect(pos).toBeGreaterThan(0);
    editor.commands.setTextSelection(pos);
  };
  const press = (modifiers: KeyboardEventInit = {}, target: Element = editor.view.dom) => {
    const event = new KeyboardEvent("keydown", {
      key: "Tab",
      keyCode: 9,
      bubbles: true,
      cancelable: true,
      ...modifiers,
    });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  };

  beforeEach(() => {
    const none = () => undefined;
    vi.stubGlobal("$tw", {
      Wiki: { parsers: {} },
      wiki: { getTiddler: none, addEventListener: none, removeEventListener: none },
    });
  });

  afterEach(() => {
    cleanup();
    editor.destroy();
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  it.each(markdown ? ["para", "head", "quote", "code", "first"] : ["code", "first"])(
    "stays in the editor and changes nothing: %s",
    (text) => {
      open(NOTE + LIST);
      cursorIn(text);
      const { doc, selection } = editor.state;
      expect(press()).toBe(true);
      expect(editor.state.doc.toJSON()).toEqual(doc.toJSON());
      expect(editor.state.selection.toJSON()).toEqual(selection.toJSON());
    },
  );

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

  it("leaves Tab on a task checkbox to the browser", () => {
    open('<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>task</p></li></ul>');
    const box = editor.view.dom.querySelector<HTMLInputElement>("input[type=checkbox]")!;
    box.focus();
    expect(document.activeElement).toBe(box);
    expect(press({}, box)).toBe(false);
  });

  const openWithNodeViews = async (type: string, attrs: Record<string, string>, selector: string) => {
    open("<p>para</p>");
    editor.view.dom.blur();
    render(createElement(EditorContent, { editor }));
    editor.commands.setContent({ type: "doc", content: [{ type, attrs }] });
    return waitFor(() => {
      const found = editor.view.dom.querySelector<HTMLElement>(selector);
      expect(found).not.toBeNull();
      return found!;
    });
  };

  it.each(markdown ? [] : ["pragma"])("keeps Tab in the text area of a %s block", async () => {
    const field = await openWithNodeViews("pragmaBlock", { source: "\\define x() y" }, "textarea");
    field.focus();
    expect(press({}, field)).toBe(true);
    for (const key of ["shiftKey", "ctrlKey", "altKey", "metaKey"]) expect(press({ [key]: true }, field)).toBe(false);
  });

  it.each(markdown ? [] : ["HTML"])("keeps Tab in the text area of the %s block while it has the focus", async () => {
    await openWithNodeViews("htmlBlock", { source: "<div>x</div>" }, "[data-block=htmlBlock]");
    editor.commands.focus();
    editor.commands.setNodeSelection(0);
    const field = await waitFor(() => {
      const found = editor.view.dom.querySelector("textarea");
      expect(found).not.toBeNull();
      return found!;
    });
    field.focus();
    await new Promise((done) => setTimeout(done, 50));
    expect(field.isConnected).toBe(true);
    fireEvent.change(field, { target: { value: "<div>y</div>" } });
    await new Promise((done) => setTimeout(done, 50));
    expect(document.activeElement).toBe(field);
    expect(editor.state.doc.firstChild!.attrs.source).toBe("<div>y</div>");
    expect(press({}, field)).toBe(true);
    field.blur();
    await waitFor(() => expect(field.isConnected).toBe(false));
  });

  it("keeps Tab in a widget's text area, and leaves its other controls alone", async () => {
    const block = markdown ? "embedBlock" : "macroCallBlock";
    const preview = await openWithNodeViews(block, { title: "Form", name: "form" }, "[data-testid=wikitext-preview]");
    await new Promise((done) => setTimeout(done, 50));
    preview.innerHTML = "<textarea></textarea><textarea readonly></textarea><input><button>go</button>";
    const [area, readOnly, input, button] = preview.children;
    expect(press({}, area)).toBe(true);
    for (const control of [readOnly, input, button]) expect(press({}, control)).toBe(false);
    editor.setEditable(false);
    expect(press({}, area)).toBe(false);
  });

  it("keeps Tab on the last field or Run button of a block, which would leave the note", async () => {
    const language = await openWithNodeViews("codeBlock", { language: "filter" }, "input");
    const [, args, run] = editor.view.dom.querySelectorAll("input, button");
    for (const control of [language, args]) expect(press({}, control)).toBe(false);
    expect(press({}, run)).toBe(true);
    run.remove();
    expect([press({}, args), press({ shiftKey: true }, args)]).toEqual([true, false]);
  });

  it("does not trap the focus when read-only", () => {
    open(NOTE, false);
    expect(press()).toBe(false);
  });
});
