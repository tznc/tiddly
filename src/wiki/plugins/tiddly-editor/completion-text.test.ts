import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Names } from "./completion-core";
import { createTextCompletion } from "./completion-text";
import { noteExtensions, serializeEditorContent } from "./Editor";
import { serializeDocToWikitext } from "./wikitext/serializeWikitext";

const names: Names = {
  calls: () => [
    { name: "toc", params: ["tag"] },
    { name: "version", params: [] },
  ],
  widgets: () => ["list"],
  attributes: () => [],
  operators: () => ["tag"],
  titles: () => ["Book list", "Books", "Pros|cons", "a]b"],
};

describe("completion in the text of a note", () => {
  let editor: Editor;

  const open = (markdown: boolean, content = "") => {
    Element.prototype.scrollIntoView = vi.fn();
    editor = new Editor({
      element: document.body.appendChild(document.createElement("main")),
      extensions: [...noteExtensions("Note", markdown), createTextCompletion(markdown, () => names)],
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
  const press = (key: string) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    return editor.view.someProp("handleKeyDown", (handle) => handle(editor.view, event)) ?? false;
  };
  const rows = () => [...document.querySelectorAll("[role=option]")].map((row) => row.textContent);
  const links = () => [...editor.view.dom.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")]);
  const wikitext = () => serializeDocToWikitext(editor.getJSON() as never);

  afterEach(() => {
    editor.destroy();
    document.body.innerHTML = "";
  });

  it.each([
    [false, "Books"],
    [true, "#Books"],
  ])("makes a link of a chosen note (Markdown: %s)", (markdown, href) => {
    open(markdown);
    type("See [[");
    expect(rows()).toEqual(["Book list", "Books"]);
    press("ArrowDown");
    expect(press("Enter")).toBe(true);
    expect(rows()).toEqual([]);
    type(" now");
    expect(links()).toEqual([["Books", href]]);
    expect(editor.getText()).toBe("See Books now");
  });

  it("completes the note of a link that has its own text", () => {
    open(false);
    type("See [[my list|book l");
    press("Tab");
    expect(links()).toEqual([["my list", "Book list"]]);
  });

  it("closes brackets that are there already only once", () => {
    open(false);
    type("See [[");
    editor.commands.insertContent("]] and {{x}}");
    editor.commands.setTextSelection(7);
    type("book l");
    press("Enter");
    expect(wikitext()).toBe("See [[Book list]] and {{x}}");
  });

  it("completes an embed in both kinds of note", () => {
    open(false);
    type("{{boo");
    press("Enter");
    expect(wikitext()).toBe("{{Book list}}");
    editor.destroy();
    open(true);
    type("{{boo");
    press("Enter");
    expect(serializeEditorContent(editor)).toBe("{{Book list}}");
  });

  it("completes a macro and then its parameters, but only in wikitext", () => {
    open(false);
    type("<<to");
    press("Enter");
    expect(editor.getText()).toBe("<<toc >>");
    type("t");
    expect(rows()).toEqual(["tag"]);
    press("Enter");
    type("Books");
    expect(wikitext()).toBe('<<toc tag:"Books">>');
    editor.destroy();
    open(true);
    type("<<to");
    expect(rows()).toEqual([]);
  });

  it.each(["`[[boo", "a [boo", "a <de", "{{{ [ta", "{{c1::boo"])("offers nothing for %s", (text) => {
    open(false);
    type(text);
    expect(rows()).toEqual([]);
  });

  it.each(["<pre><code>a</code></pre>", "<p><code>a</code></p>"])("offers nothing in %s", (html) => {
    open(false, html);
    editor.commands.setTextSelection(2);
    type("[[boo");
    expect(rows()).toEqual([]);
  });

  it("closes when the cursor leaves, with Escape, and with the editor", () => {
    open(false, "<p>One</p>");
    type(" [[boo");
    expect(rows()).toHaveLength(2);
    editor.commands.setTextSelection(1);
    expect(rows()).toEqual([]);
    editor.commands.focus("end");
    type("k");
    expect(press("Escape")).toBe(true);
    expect(rows()).toEqual([]);
    expect(press("Escape")).toBe(false);
    type("s");
    expect(rows()).toEqual(["Books"]);
    editor.destroy();
    expect(rows()).toEqual([]);
  });

  it("does not open for text that was not typed", () => {
    open(false);
    editor.commands.insertContent("See [[boo");
    expect(rows()).toEqual([]);
  });
});
