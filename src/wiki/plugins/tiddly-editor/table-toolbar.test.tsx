import type { Editor as TiptapEditor } from "@tiptap/core";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Editor from "./Editor";

describe("the table toolbar", () => {
  beforeEach(() => {
    vi.stubGlobal("$tw", { Wiki: { parsers: {} }, wiki: { getTiddler: () => undefined, addTiddler: vi.fn() } });
    vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1024);
    vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(768);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([
    ["below the table, clear of the formatting toolbar", 100, 200, "210px"],
    ["above the table when there is no room below", 600, 760, "590px"],
  ])("lies %s", async (_where, top, bottom, expected) => {
    const text = "Words\n\n| a | b |\n| - | - |\n| one | two |";
    const fields = { title: "Note", text, type: "text/x-markdown" };
    const { container } = render(<Editor tiddler={{ fields }} tiddlerTitle="Note" />);
    const { editor } = container.querySelector(".ProseMirror") as unknown as { editor: TiptapEditor };
    const table = container.querySelector("table")!;
    vi.spyOn(table, "getBoundingClientRect").mockReturnValue(new DOMRect(100, top, 400, bottom - top));
    act(() => editor.view.dom.focus());
    act(() => void editor.commands.setTextSelection(editor.state.doc.content.size - 6));

    const bar = () => screen.getByLabelText("Delete table").parentElement!.parentElement!;
    await waitFor(() => expect(bar().style.top).toBe(expected));
  });
});
