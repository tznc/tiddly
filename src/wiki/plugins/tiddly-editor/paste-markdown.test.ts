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

it("leaves pasted wikitext lists and headings as they are in a wikitext note", () => {
  for (const source of ["! Trip", "* star\n** deeper", "# one\n# two", "- a\n#* b"]) {
    const editor = open(false);
    paste(editor, source);
    expect(editor.getText({ blockSeparator: "\n" })).toBe(source);
    editor.destroy();
  }
});
