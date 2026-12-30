// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";

import { keepWikiLinks, noteExtensions, serializeEditorContent } from "./Editor";
import { serializeDocToWikitext } from "./wikitext/serializeWikitext";

let editor: Editor;
afterEach(() => editor.destroy());

const open = (markdown: boolean, content = "") => {
  editor = new Editor({
    element: document.createElement("div"),
    extensions: noteExtensions("Note", markdown),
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

const links = () =>
  [...editor.view.dom.querySelectorAll("a")].map((link) => [link.textContent, link.getAttribute("href")]);

const wikitext = () => serializeDocToWikitext(editor.getJSON() as never);
const markdown = () => keepWikiLinks(serializeEditorContent(editor));

describe("a link typed into a wikitext note", () => {
  it.each([
    ["Can I do for [[tomorrow]] ?", ["tomorrow", "tomorrow"]],
    ["See [[the plan|My plan]] now", ["the plan", "My plan"]],
  ])("links %s, and saves it as typed", (text, link) => {
    open(false);
    type(text);
    expect(links()).toEqual([link]);
    expect(wikitext()).toBe(text);
  });
});

describe("a link typed into a Markdown note", () => {
  it.each([
    ["Can I do for [[tomorrow]] ?", ["tomorrow", "#tomorrow"], "Can I do for [tomorrow](#tomorrow) ?"],
    ["See [[the plan|My plan]] now", ["the plan", "#My%20plan"], "See [the plan](#My%20plan) now"],
  ])("links %s, and saves a Markdown link", (text, link, saved) => {
    open(true);
    type(text);
    expect(links()).toEqual([link]);
    expect(markdown()).toBe(saved);
  });

  it("leaves an embed as typed", () => {
    open(true);
    type("a ![[Photo]] b");
    expect(links()).toEqual([]);
  });
});

describe.each([false, true])("brackets that are no link (Markdown: %s)", (isMarkdown) => {
  it.each(["[[]]", "[[ ]]", "[a]]", "`[[tomorrow]]"])("leaves %s as typed", (text) => {
    open(isMarkdown);
    type(text);
    expect(links()).toEqual([]);
    expect(editor.getText()).toBe(text);
  });

  it("leaves code alone", () => {
    open(isMarkdown, isMarkdown ? "```\nx\n```" : "<pre><code>x</code></pre>");
    expect(editor.isActive("codeBlock")).toBe(true);
    type("[[tomorrow]]");
    expect(links()).toEqual([]);
  });
});
