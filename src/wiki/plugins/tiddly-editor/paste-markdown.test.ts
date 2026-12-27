import { describe, expect, it } from "vitest";
import { Editor as TiptapEditor } from "@tiptap/core";

import { noteExtensions, serializeEditorContent } from "./Editor";
import { serializeDocToWikitext } from "./wikitext/serializeWikitext";
import type { WikiDocJSON } from "./wikitext/types";

const PASTED = [
  "## Shopping",
  "",
  "- **milk**",
  "- [recipes](https://example.com/recipes)",
  "",
  "1. write the list",
  "",
  "> Bring a bag.",
  "",
  "```sh :results output",
  "npm run dev",
  "```",
  "",
  "- [ ] pay",
].join("\n");

const open = (markdown: boolean, content = "") =>
  new TiptapEditor({
    element: document.body.appendChild(document.createElement("div")),
    extensions: noteExtensions("Note", markdown),
    content,
  });

const CTRL_V = { key: "Control", keyCode: 17 };
const CTRL_SHIFT_V = { key: "Shift", keyCode: 16, shiftKey: true };
const SHIFT_INSERT = { key: "Insert", keyCode: 45, shiftKey: true };

type PasteWith = { keys?: KeyboardEventInit & { keyCode: number }; html?: string };

const paste = (editor: TiptapEditor, text: string, { keys = CTRL_V, html = "" }: PasteWith = {}) => {
  const dom = editor.view.dom;
  dom.dispatchEvent(new KeyboardEvent("keydown", keys));
  const data: Record<string, string> = {
    "text/plain": text,
    "text/html": html,
  };
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: { getData: (type: string) => data[type] ?? "", files: [] },
  });
  dom.dispatchEvent(event);
};

const types = (editor: TiptapEditor) => (editor.getJSON().content ?? []).map((node) => node.type);

describe.each([
  ["Markdown", true],
  ["wikitext", false],
])("Markdown pasted into a %s note", (_name, markdown) => {
  const saved = (editor: TiptapEditor) =>
    markdown ? serializeEditorContent(editor) : serializeDocToWikitext(editor.getJSON() as WikiDocJSON);

  it("keeps the review marker of a flashcard, out of sight", () => {
    const editor = open(markdown);
    paste(editor, "## Spanish\n\n- perro :: dog <!--srs:ab12-->");
    expect(editor.getText()).not.toContain("srs");
    expect(saved(editor)).toContain("perro :: dog <!--srs:ab12-->");
  });

  it("becomes headings, lists, links, quotes and code", () => {
    const editor = open(markdown);
    paste(editor, PASTED);
    expect(types(editor).slice(0, 6)).toEqual([
      "heading",
      "bulletList",
      "orderedList",
      "blockquote",
      "codeBlock",
      "taskList",
    ]);
    const text = saved(editor);
    expect(text).toContain(markdown ? "## Shopping" : "!! Shopping");
    expect(text).toContain(
      markdown ? "[recipes](https://example.com/recipes)" : "[[recipes|https://example.com/recipes]]",
    );
    expect(text).toContain("```sh :results output\nnpm run dev\n```");
    expect(text).toContain(markdown ? "- [ ] pay" : "* [ ] pay");
    editor.destroy();
  });

  it.each([
    ["plain text", "**milk** https://example.com", ""],
    ["HTML", "see https://example.com", "<p><b>milk</b> https://example.com</p>"],
  ])("formats %s pasted with Shift+Insert", (_kind, text, html) => {
    const editor = open(markdown);
    paste(editor, text, { keys: SHIFT_INSERT, html });
    expect(saved(editor)).toBe(markdown ? "**milk** <https://example.com>" : "''milk'' [[https://example.com]]");
    editor.destroy();
  });

  it("keeps each pasted line on its own line", () => {
    const editor = open(markdown);
    paste(editor, "# install\ncd /tmp\nmake\n\n- run: a\n  with: b");
    const br = markdown ? "\\\n" : "<br>";
    expect(saved(editor)).toContain(`cd /tmp${br}make`);
    expect(saved(editor)).toContain(markdown ? `run: a${br}  with: b` : `run: a${br}with: b`);
    editor.destroy();
  });

  it("adds no empty task to a list of bullets and tasks", () => {
    const editor = open(markdown);
    paste(editor, "- a\n- [x] pay");
    expect(saved(editor)).toBe(markdown ? "- a\n\n- [x] pay" : "* a\n\n* [x] pay");
    editor.destroy();
  });

  it.each([
    "# Log\n[error]: timeout",
    "# Log\n\n[2026-12-26]: deployed",
    "- item\n\n[1]: https://a.test",
    "# Log\nsee[^1]\n\n[^1]: note",
    "# Log\n[docs][ref]\n\n[ref]: https://a.test/page 'Manual'",
    "> [quoted]: words",
    "- [term]: meaning",
    "# Log\n<!-- hidden --> <span>shown</span>",
    "# Log\n[run](javascript:go) [empty]() tail",
    "```sh title words\nrun\n```",
    "# Table\n\n| a |\n|---|\n| one |",
    "# Table\n\n| a |\n|---|\n| 1 | dropped |",
    "> a | b\n> --|--\n> 1 | 2 | dropped",
  ])("keeps every word of %j", (text) => {
    const editor = open(markdown);
    paste(editor, text);
    const note = saved(editor);
    for (const word of text.match(/[\p{L}\p{N}]+/gu) ?? []) expect(note).toContain(word);
    editor.destroy();
  });

  it("joins a pasted link to the line it goes into", () => {
    const editor = open(markdown);
    editor.commands.insertContent("See ");
    paste(editor, "[recipes](https://example.com/recipes)");
    expect(types(editor)).toEqual(["paragraph"]);
    expect(editor.getText()).toBe("See recipes");
    editor.destroy();
  });

  it("keeps the text as typed with Ctrl+Shift+V", () => {
    const editor = open(markdown);
    paste(editor, "## Shopping\n- **milk**\n- [recipes](https://example.com/recipes) ", { keys: CTRL_SHIFT_V });
    expect(editor.getText({ blockSeparator: "\n" })).toBe(
      "## Shopping\n- **milk**\n- [recipes](https://example.com/recipes) ",
    );
    expect(JSON.stringify(editor.getJSON())).not.toContain('"marks"');
    editor.destroy();
  });

  it("keeps the marks in a code block, inline code and a table cell", () => {
    const editor = open(markdown);
    editor.commands.setCodeBlock();
    paste(editor, "## a\n- b");
    expect(editor.getJSON().content?.[0].content).toEqual([{ type: "text", text: "## a\n- b" }]);
    editor.commands.clearContent();
    editor.commands.insertTable({ rows: 2, cols: 2 });
    paste(editor, "## a");
    expect(JSON.stringify(editor.getJSON())).not.toContain('"heading"');
    editor.destroy();
  });
});

it("reads the lines of a Markdown note as before after a paste", () => {
  const editor = open(true);
  paste(editor, "# a\nb");
  editor.commands.setContent("c\nd");
  expect(serializeEditorContent(editor)).toBe("c\nd");
  editor.destroy();
});

it("reads the link definitions of a Markdown note as before after a paste", () => {
  const editor = open(true);
  paste(editor, "# a");
  editor.commands.setContent("[b][1]\n\n[1]: https://a.test");
  expect(serializeEditorContent(editor)).toBe("[b](https://a.test)");
  editor.destroy();
});

it("reads a pasted Markdown table as a table in a wikitext note", () => {
  const editor = open(false);
  paste(editor, "- x\n\n| a | b |\n|:--|--:|\n| 1 | 2 |");
  expect(types(editor).slice(0, 2)).toEqual(["bulletList", "table"]);
  editor.destroy();
});

it("leaves pasted wikitext lists and headings as they are in a wikitext note", () => {
  for (const source of [
    "! Trip",
    "* star\n** deeper",
    "# one\n# two",
    "- a\n#* b",
    "* x\n\n|a|b|\n|1|2|",
    "* x\n\n|!a|!b|h\n|1|2|",
    "* x\n\n; term\n: def",
    "- x\n;term\n:def",
  ]) {
    const editor = open(false);
    paste(editor, source);
    expect(editor.getText({ blockSeparator: "\n" })).toBe(source.replace(/\n+/g, "\n"));
    editor.destroy();
  }
});
