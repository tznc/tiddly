import type { Editor as TiptapEditor } from "@tiptap/core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Editor from "./Editor";

const TEXT = "Plain words";
const MARKDOWN = "text/x-markdown";

/** What each formatting button saves for a whole selected line, in wikitext and in Markdown (null: no such button). */
const FORMATS: [label: string, wikitext: string, markdown: string | null][] = [
  ["Heading 1", `! ${TEXT}`, `# ${TEXT}`],
  ["Heading 2", `!! ${TEXT}`, `## ${TEXT}`],
  ["Heading 3", `!!! ${TEXT}`, `### ${TEXT}`],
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
    const { container } = render(<Editor tiddler={{ fields }} tiddlerTitle="Note" />);
    const { editor } = container.querySelector(".ProseMirror") as unknown as { editor: TiptapEditor };
    editor.commands.selectAll();
  });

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
});
