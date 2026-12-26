import type { Editor as TiptapEditor } from "@tiptap/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Editor from "./Editor";

const NOTES = [
  ["wikitext", undefined, "Go [[Plain note]] and [[web|https://example.com/a]] now"],
  ["Markdown", "text/x-markdown", "Go [Plain note](#Plain%20note) and [web](https://example.com/a) now"],
] as const;

describe.each(NOTES)("links in a %s note", (_kind, type, text) => {
  const onOpenNote = vi.fn();
  const saved = vi.fn();
  const opened = vi.fn();
  let editor: TiptapEditor;

  beforeEach(() => {
    const fields = { title: "Note", text, ...(type ? { type } : {}) };
    vi.stubGlobal("$tw", {
      Wiki: { parsers: {} },
      utils: {
        isLinkExternal: (to: string) => to.startsWith("https:"),
        decodeURIComponentSafe: decodeURIComponent,
      },
      Tiddler: class {},
      wiki: { getTiddler: () => ({ fields }), addTiddler: saved },
    });
    vi.stubGlobal("__TW_TAURI_BRIDGE__", { open_url: opened });
    const { container } = render(<Editor tiddler={{ fields }} tiddlerTitle="Note" onOpenNote={onOpenNote} />);
    ({ editor } = container.querySelector(".ProseMirror") as unknown as {
      editor: TiptapEditor;
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  const link = (name: string) => screen.getByText(name, { selector: "a" });

  const caretIn = (word: string) => {
    let at = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text?.includes(word)) at = pos + node.text.indexOf(word) + 1;
    });
    act(() => {
      editor.view.focus();
      editor.commands.setTextSelection(at);
    });
  };

  it.each([{ ctrlKey: true }, { metaKey: true }])("follows a link on a click with %o", (modifier) => {
    fireEvent.click(link("Plain note"), modifier);
    expect(onOpenNote).toHaveBeenCalledWith("Plain note");
    fireEvent.click(link("web"), modifier);
    expect(opened).toHaveBeenCalledWith("https://example.com/a");
    expect(onOpenNote).toHaveBeenCalledTimes(1);
  });

  it("leaves a plain click to the caret", () => {
    fireEvent.click(link("Plain note"));
    expect(onOpenNote).not.toHaveBeenCalled();
    expect(opened).not.toHaveBeenCalled();
  });

  it("offers Open, Edit and Remove link while the caret is in a link", async () => {
    caretIn("now");
    expect(screen.queryByRole("button", { name: "Open" })).toBeNull();

    caretIn("Plain note");
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(onOpenNote).toHaveBeenCalledWith("Plain note");

    caretIn("web");
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("dialog", { name: "Edit link" })).toBeTruthy();
    expect(screen.getByLabelText("Address")).toHaveProperty("value", "https://example.com/a");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(saved).not.toHaveBeenCalled();

    caretIn("web");
    fireEvent.click(screen.getByRole("button", { name: "Remove link" }));
    expect(screen.queryByText("web", { selector: "a" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Open" })).toBeNull();
  });

  it("closes on Escape until the caret moves", () => {
    caretIn("Plain note");
    fireEvent.keyDown(editor.view.dom, { key: "Escape" });
    expect(screen.queryByRole("button", { name: "Open" })).toBeNull();
    caretIn("web");
    expect(screen.getByRole("button", { name: "Open" })).toBeTruthy();
  });
});
