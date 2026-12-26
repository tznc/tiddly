import type { Editor as TiptapEditor } from "@tiptap/core";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Editor from "./Editor";

const TEXT = "Plain words";
const MARKDOWN = "text/x-markdown";

const HEADINGS = [
  ["Heading 1", `! ${TEXT}`, `# ${TEXT}`],
  ["Heading 2", `!! ${TEXT}`, `## ${TEXT}`],
  ["Heading 3", `!!! ${TEXT}`, `### ${TEXT}`],
] as const;

const FORMATS: [label: string, savedInWikitext: string, savedInMarkdown: string | null][] = [
  ["Bold", `''${TEXT}''`, `**${TEXT}**`],
  ["Italic", `//${TEXT}//`, `*${TEXT}*`],
  ["Strikethrough", `~~${TEXT}~~`, `~~${TEXT}~~`],
  ["Inline Code", `\`${TEXT}\``, `\`${TEXT}\``],
  ["Underline", `__${TEXT}__`, null],
  ["Highlight", `@@${TEXT}@@`, null],
  ["Bullet List", `* ${TEXT}`, `- ${TEXT}`],
  ["Numbered List", `# ${TEXT}`, `1. ${TEXT}`],
  ["Task List", `* [ ] ${TEXT}`, `- [ ] ${TEXT}`],
  ["Quote", `> ${TEXT}`, `> ${TEXT}`],
];

describe.each([
  ["wikitext", undefined, 1],
  ["Markdown", MARKDOWN, 2],
] as const)("toolbar in a %s note", (_kind, type, column) => {
  let fields: Record<string, unknown>;
  let editor: TiptapEditor;

  beforeEach(() => {
    fields = { title: "Note", text: TEXT, ...(type ? { type } : {}) };
    vi.stubGlobal("$tw", {
      Wiki: { parsers: {} },
      Tiddler: class {
        constructor(...parts: { fields?: object }[]) {
          Object.assign(this, { fields: Object.assign({}, ...parts.map((part) => part.fields ?? part)) });
        }
      },
      wiki: {
        getTiddler: () => ({ fields }),
        addTiddler: (tiddler: { fields: Record<string, unknown> }) => {
          fields = tiddler.fields;
        },
      },
    });
    mount();
    editor.commands.selectAll();
  });

  const mount = () => {
    const { container } = render(<Editor tiddler={{ fields }} tiddlerTitle="Note" />);
    ({ editor } = container.querySelector(".ProseMirror") as unknown as { editor: TiptapEditor });
  };

  const openWithCursorIn = (text: string, word: string) => {
    cleanup();
    fields = { ...fields, text };
    mount();
    let at = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text?.includes(word)) at = pos + 1;
    });
    act(() => void editor.commands.setTextSelection(at));
  };

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it.each(FORMATS)("%s formats the text, saves it and switches off again", async (label, ...saved) => {
    const expected = saved[column - 1];
    if (expected === null) {
      expect(screen.queryByRole("button", { name: label })).toBeNull();
      return;
    }
    const button = () => screen.getByRole("button", { name: label });
    fireEvent.click(button());
    await waitFor(() => expect(String(fields.text).trim()).toBe(expected));
    expect(button().getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(button());
    await waitFor(() => expect(String(fields.text).trim()).toBe(TEXT));
    expect(button().getAttribute("aria-pressed")).toBe("false");
  });

  const style = () => screen.getByRole("button", { name: /^Text style/ });
  const choose = async (name: string) => {
    await userEvent.click(style());
    await userEvent.click(screen.getByRole("menuitemradio", { name }));
    await waitFor(() => expect(document.activeElement).toBe(editor.view.dom));
  };

  it("puts the text style menu first in the toolbar", () => {
    expect(screen.getByRole("toolbar").querySelector("button")).toBe(style());
    expect(style().textContent).toBe("Normal text");
  });

  it.each(HEADINGS)(
    "%s is set, saved, shown, kept when chosen again and turned back into normal text",
    async (label, ...saved) => {
      await choose(label);
      await waitFor(() => expect(String(fields.text).trim()).toBe(saved[column - 1]));
      expect(style().textContent).toBe(label);
      expect(style().getAttribute("aria-label")).toBe(`Text style: ${label}`);
      await choose(label);
      expect(style().textContent).toBe(label);
      await choose("Normal text");
      await waitFor(() => expect(String(fields.text).trim()).toBe(TEXT));
      expect(style().textContent).toBe("Normal text");
    },
  );

  const WHERE_WIKITEXT_MARKDOWN_STYLE = [
    ["a quote", "> Words", "> Words", "Normal text"],
    ["a heading in a quote", "<<<\n!! Words\n<<<", "> ## Words", "Heading 2"],
    ["a bullet list", "* One\n* Words\n* Three", "- One\n- Words\n- Three", "Normal text"],
    ["a nested list", "* One\n** Words\n* Two", "- One\n  - Words\n- Two", "Normal text"],
    ["a done task", "* [x] Words\n* [ ] Two", "- [x] Words\n- [ ] Two", "Normal text"],
  ] as const;

  it.each(WHERE_WIKITEXT_MARKDOWN_STYLE)(
    "choosing the current style in %s changes nothing",
    async (_where, wikitext, markdown, current) => {
      openWithCursorIn(column === 1 ? wikitext : markdown, "Words");
      const { doc, selection } = editor.state;
      expect(style().textContent).toBe(current);
      await choose(current);
      expect(editor.state.doc.toJSON()).toEqual(doc.toJSON());
      expect(editor.state.selection.toJSON()).toEqual(selection.toJSON());
    },
  );

  it.each(WHERE_WIKITEXT_MARKDOWN_STYLE)(
    "another style in %s does what the heading button did",
    async (_where, wikitext, markdown) => {
      const text = column === 1 ? wikitext : markdown;
      openWithCursorIn(text, "Words");
      act(() => void editor.commands.toggleHeading({ level: 3 }));
      const before = editor.state.doc.toJSON();
      openWithCursorIn(text, "Words");
      await choose("Heading 3");
      expect(editor.state.doc.toJSON()).toEqual(before);
      await waitFor(() => expect(String(fields.text)).toContain("Words"));
      await waitFor(() => expect(String(fields.text)).not.toBe(text));
      for (const word of text.match(/[A-Z][a-z]+/g)!) expect(String(fields.text)).toContain(word);
    },
  );

  it("goes to a heading and back inside a quote", async () => {
    openWithCursorIn("> Words", "Words");
    await choose("Heading 1");
    await waitFor(() => expect(String(fields.text).trim()).toBe(column === 1 ? "<<<\n! Words\n<<<" : "> # Words"));
    await choose("Normal text");
    await waitFor(() => expect(String(fields.text).trim()).toBe("> Words"));
  });

  it("opens the menu for a finger on the tap, not as it touches, and keeps the selection", async () => {
    const { selection } = editor.state;
    act(() => editor.view.focus());
    const oneHand = userEvent.setup();
    await oneHand.pointer({ keys: "[TouchA>]", target: style() });
    expect(screen.queryByRole("menu")).toBeNull();
    await oneHand.pointer({ keys: "[/TouchA]", target: style() });
    expect(screen.getByRole("menu")).toBeTruthy();
    expect(screen.getByRole("toolbar").classList.contains("hidden")).toBe(false);
    expect(editor.state.selection.toJSON()).toEqual(selection.toJSON());
    await oneHand.pointer({ keys: "[TouchA>]", target: style() });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await oneHand.pointer({ keys: "[/TouchA]", target: style() });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("names a block the menu cannot set, and checks none of its choices", async () => {
    act(() => void editor.commands.setHeading({ level: 4 }));
    expect(style().textContent).toBe("Heading 4");
    await userEvent.click(style());
    expect(screen.queryByRole("menuitemradio", { checked: true })).toBeNull();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(editor.view.dom));
    act(() => void editor.chain().selectAll().setCodeBlock().run());
    expect(style().textContent).toBe("Code block");
  });

  it("says Mixed for a selection of two styles", () => {
    act(
      () =>
        void editor.commands.setContent({
          type: "doc",
          content: [
            { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "One" }] },
            { type: "paragraph", content: [{ type: "text", text: "Two" }] },
          ],
        }),
    );
    act(() => void editor.commands.selectAll());
    expect(style().textContent).toBe("Mixed");
  });
});
