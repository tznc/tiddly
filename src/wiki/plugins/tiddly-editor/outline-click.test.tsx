import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { cleanup, createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OutlineBlock } from "./wikitext/nodes/outlineBlock";

const seen = vi.fn(() => true);

function Note() {
  const editor = useEditor({
    editorProps: { handleDOMEvents: { dragstart: seen, dragenter: seen, dragover: seen, drop: seen, dragend: seen } },
    extensions: [StarterKit, OutlineBlock.configure({ tiddlerTitle: "Host" })],
    content: { type: "doc", content: [{ type: "outlineBlock" }] },
  });
  return <EditorContent editor={editor} />;
}

describe("a click on blank space in an outline", () => {
  beforeEach(() => {
    vi.stubGlobal("$tw", {
      wiki: {
        getTiddler: (title: string) => ({ fields: { title } }),
        getTiddlerList: (title: string) => (title === "Host" ? ["one", "two"] : []),
        getTiddlerText: () => "",
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("puts the caret at the end of the nearest line", async () => {
    const { container } = render(<Note />);
    await waitFor(() => screen.getByDisplayValue("two"));
    container.querySelectorAll("[data-bullet-row]").forEach((row, i) => {
      row.getBoundingClientRect = () => ({ top: i * 30, bottom: i * 30 + 24 }) as DOMRect;
    });
    const box = container.querySelector('[data-block="outlineBlock"]')!;
    const click = createEvent.mouseDown(box, { clientY: 60 });
    fireEvent(box, click);

    const line = screen.getByDisplayValue("two") as HTMLInputElement;
    expect(click.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(line);
    expect(line.selectionStart).toBe(3);
  });

  it("leaves a click in a line to the browser", async () => {
    render(<Note />);
    const line = await waitFor(() => screen.getByDisplayValue("one"));
    const click = createEvent.mouseDown(line);
    fireEvent(line, click);
    expect(click.defaultPrevented).toBe(false);
  });
});

describe("dragging over an outline", () => {
  beforeEach(() => {
    seen.mockClear();
    vi.stubGlobal("$tw", {
      wiki: {
        getTiddler: (title: string) => ({ fields: { title } }),
        getTiddlerList: (title: string) => (title === "Host" ? ["one"] : []),
        getTiddlerText: () => "",
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it.each(["dragEnter", "dragOver", "drop", "dragEnd"] as const)(
    "lets the editor handle %s on a line",
    async (type) => {
      render(<Note />);
      fireEvent[type](await waitFor(() => screen.getByDisplayValue("one")));
      expect(seen).toHaveBeenCalledTimes(1);
    },
  );

  it("leaves a drag that starts in a line to the browser", async () => {
    render(<Note />);
    fireEvent.dragStart(await waitFor(() => screen.getByDisplayValue("one")));
    expect(seen).not.toHaveBeenCalled();
  });
});
