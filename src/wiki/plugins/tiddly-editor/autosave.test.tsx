import type { Editor as TiptapEditor, TiptapEditorHTMLElement } from "@tiptap/core";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SAVE_NOW_EVENT } from "../lib/save-now";
import Editor from "./Editor";

type Fields = Record<string, unknown> & { title: string };

const stubWiki = () => {
  const notes = new Map<string, Fields>([["Note", { title: "Note", text: "a" }]]);
  const writes = vi.fn();
  vi.stubGlobal("$tw", {
    Wiki: { parsers: {} },
    Tiddler: class {
      fields: Fields;
      constructor(...parts: { fields?: object }[]) {
        this.fields = Object.assign({}, ...parts.map((part) => part.fields ?? part));
      }
    },
    wiki: {
      getTiddler: (title: string) => (notes.has(title) ? { fields: notes.get(title)! } : undefined),
      getTiddlerText: (_title: string, fallback?: string) => fallback,
      filterTiddlers: () => [],
      generateNewTitle: (base: string) => (notes.has(base) ? `${base} 1` : base),
      addTiddler: ({ fields }: { fields: Fields }) => {
        writes(fields.title);
        notes.set(fields.title, fields);
      },
    },
  });
  return { notes, writes, text: (title = "Note") => notes.get(title)?.text };
};

describe("when the editor writes the note", () => {
  let wiki: ReturnType<typeof stubWiki>;
  let editor: TiptapEditor;
  let dom: HTMLElement;
  let view: ReturnType<typeof render>;

  beforeEach(async () => {
    wiki = stubWiki();
    view = render(<Editor tiddler={{ fields: wiki.notes.get("Note") }} tiddlerTitle="Note" />);
    dom = await waitFor(() => view.container.querySelector<HTMLElement>(".ProseMirror")!);
    editor = (dom as TiptapEditorHTMLElement).editor!;
    editor.commands.focus("end");
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const type = (text = "b") => act(() => void editor.commands.insertContent(text));
  const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

  it("writes once in 2 seconds of typing with no pause, not on each key", () => {
    for (let key = 0; key < 240; key++) {
      type();
      pass(250);
    }
    expect(wiki.writes.mock.calls.length).toBe(30);
    pass(1000);
    expect(wiki.text()).toBe(`a${"b".repeat(240)}`);
  });

  it("writes a second after typing stops", () => {
    type();
    pass(500);
    type();
    pass(999);
    expect(wiki.writes).not.toHaveBeenCalled();
    pass(1);
    expect(wiki.text()).toBe("abb");
    expect(wiki.writes).toHaveBeenCalledTimes(1);
  });

  it.each<[string, () => unknown]>([
    ["the focus leaves", () => fireEvent.focusOut(dom)],
    ["a press outside the text", () => fireEvent.pointerDown(document.body)],
    ["a press on the toolbar", () => fireEvent.pointerDown(view.container.querySelector("button")!)],
    ["a press on a button in the text", () => fireEvent.pointerDown(dom.appendChild(document.createElement("button")))],
    ["a Command shortcut", () => fireEvent.keyDown(dom, { key: "Enter", metaKey: true })],
    ["a Control shortcut", () => fireEvent.keyDown(dom, { key: "p", ctrlKey: true })],
    ["a command that asks for it", () => window.dispatchEvent(new Event(SAVE_NOW_EVENT))],
    ["a reload", () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }))],
    ["a page that goes", () => window.dispatchEvent(new Event("pagehide"))],
    ["printing", () => window.dispatchEvent(new Event("beforeprint"))],
    [
      "a hidden tab",
      () => {
        vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
        fireEvent(document, new Event("visibilitychange"));
      },
    ],
    ["the note closing", () => view.unmount()],
  ])("writes at once on %s", (_name, leave) => {
    type();
    expect(wiki.text()).toBe("a");
    act(() => void leave());
    expect(wiki.text()).toBe("ab");
  });

  it("waits for a press in the text, or a plain key", () => {
    type();
    fireEvent.pointerDown(dom.querySelector("p")!);
    fireEvent.keyDown(dom, { key: "c" });
    fireEvent.keyDown(dom, { key: "@", ctrlKey: true, altKey: true });
    expect(wiki.writes).not.toHaveBeenCalled();
  });

  it.each([
    ["deleted", () => wiki.notes.delete("Note"), undefined],
    ["rewritten", () => wiki.notes.set("Note", { title: "Note", text: "theirs" }), "theirs"],
  ])("keeps the typing in a copy when the closing note was %s", (_name, change, left) => {
    type();
    change();
    view.unmount();
    expect(wiki.text()).toBe(left);
    expect(wiki.text("Note (unsaved copy)")).toBe("ab");
  });

  it("does not write over a copy that was changed since", () => {
    wiki.notes.delete("Note");
    type("b");
    pass(1000);
    wiki.notes.set("Note (unsaved copy)", { title: "Note (unsaved copy)", text: "edited" });
    type("c");
    pass(1000);
    expect(wiki.text("Note (unsaved copy)")).toBe("edited");
    expect(wiki.text("Note (unsaved copy) 1")).toBe("abc");
  });

  it("does not write over a newer text that the editor has not been told of", () => {
    type();
    wiki.notes.set("Note", { title: "Note", text: "theirs" });
    fireEvent.focusOut(dom);
    pass(5000);
    expect(wiki.text()).toBe("theirs");
  });

  it("does not bring a deleted note back when the pause ends, and keeps one copy", () => {
    wiki.notes.delete("Note");
    for (const text of ["b", "c"]) {
      type(text);
      pass(1000);
    }
    expect([...wiki.notes.keys()]).toEqual(["Note (unsaved copy)"]);
    expect(wiki.text("Note (unsaved copy)")).toBe("abc");
  });
});
