import { completionStatus } from "@codemirror/autocomplete";
import { EditorView } from "@codemirror/view";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodeEditor } from "./editor";

const pastCodeMirrorsDelayBeforeAccept = () => new Promise((resolve) => setTimeout(resolve, 100));

const open = (initial: string) => {
  render(<CodeEditor initial={initial} line={null} onChange={() => {}} />);
  const content = screen.getByRole("textbox", { name: "Plugin code" });
  const view = EditorView.findFromDOM(content)!;
  view.dispatch({ selection: { anchor: initial.length } });
  const type = (insert: string) => {
    const from = view.state.selection.main.head;
    view.dispatch({ changes: { from, insert }, selection: { anchor: from + insert.length }, userEvent: "input.type" });
  };
  const tab = () => fireEvent.keyDown(content, { key: "Tab", keyCode: 9 });
  return { content, view, type, tab };
};

describe("CodeEditor", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("takes the open suggestion on Tab", async () => {
    const { view, type, tab } = open("const books = [];\n");
    type("bo");
    await waitFor(() => expect(completionStatus(view.state)).toBe("active"));
    await pastCodeMirrorsDelayBeforeAccept();
    tab();
    expect(view.state.doc.toString()).toBe("const books = [];\nbooks");
  });

  it("indents on Tab when there is no suggestion", () => {
    const { view, tab } = open("x");
    tab();
    expect(view.state.doc.toString()).toBe("  x");
  });

  it("keeps the cursor in view when a message below makes the editor shorter", () => {
    let resize = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class LastMadeIsTheEditorsOwn {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    const { content, view } = open("a\nb");
    const scroll = vi.spyOn(EditorView, "scrollIntoView");
    resize();
    expect(scroll).not.toHaveBeenCalled();
    content.focus();
    resize();
    expect(scroll).toHaveBeenCalledWith(view.state.selection.main.head);
  });
});
