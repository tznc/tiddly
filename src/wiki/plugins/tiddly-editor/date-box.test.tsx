import type { Editor as TiptapEditor } from "@tiptap/core";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Editor from "./Editor";

const note = { fields: {} as Record<string, unknown> };
let editor: TiptapEditor;
let unmount: () => void;

const openBox = async (command: "Schedule" | "Deadline") => {
  // The box opens from a focused editor, as when someone types the command.
  editor.chain().focus("end").run();
  await atCaret();
  editor.chain().splitBlock().insertContent(`/${command.toLowerCase()}`).run();
  await waitFor(() => expect(document.querySelector("body > div.fixed button")).not.toBeNull());
  fireEvent.keyDown(editor.view.dom, { key: "Enter" });
  await screen.findByRole("dialog", { name: command });
  // It stays open. Radix starts to listen for outside clicks one tick after it opens.
  await new Promise((resolve) => setTimeout(resolve, 50));
  return screen.getByRole("dialog", { name: command });
};

const input = () => document.querySelector<HTMLInputElement>("input[type=date]") as HTMLInputElement;
const gone = () => waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
const atCaret = () => waitFor(() => expect(editor.view.hasFocus()).toBe(true));

beforeEach(() => {
  note.fields = { title: "Note", text: "Before", deadline: "2026-01-05T09:00 +1w" };
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("$tw", {
    Wiki: { parsers: {} },
    Tiddler: function (this: typeof note, fields: object, changes?: object) {
      this.fields = { ...(("fields" in fields ? fields.fields : fields) as object), ...changes };
    },
    wiki: {
      getTiddler: () => note,
      getTiddlerText: () => undefined,
      addTiddler: (changed: typeof note) => Object.assign(note, changed),
      filterTiddlers: () => [],
      tiddlerExists: () => false,
      parseText: () => ({}),
      makeWidget: () => ({ render: () => {}, destroy: () => {} }),
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  });
  const view = render(<Editor tiddler={note} tiddlerTitle="Note" />);
  unmount = view.unmount;
  editor = (view.container.querySelector(".ProseMirror") as unknown as { editor: TiptapEditor }).editor;
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("the date box of /schedule and /deadline", () => {
  it("has a heading that says which date it sets", async () => {
    expect((await openBox("Schedule")).textContent).toContain("Schedule");
    expect(screen.getByRole("heading", { name: "Schedule" })).toBeTruthy();
    expect(document.activeElement).toBe(input());
  });

  it("Set writes the date, keeps its time and repeater, and returns to the caret", async () => {
    await openBox("Deadline");
    expect(input().value).toBe("2026-01-05");
    fireEvent.change(input(), { target: { value: "2026-02-03" } });
    await userEvent.click(screen.getByRole("button", { name: "Set" }));
    expect(note.fields.deadline).toBe("2026-02-03T09:00 +1w");
    await gone();
    await atCaret();
  });

  it("Clear removes the date and returns to the caret", async () => {
    await openBox("Deadline");
    await userEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(note.fields.deadline).toBeUndefined();
    await gone();
    await atCaret();
  });

  it("Escape closes it without a change and returns to the caret", async () => {
    await openBox("Deadline");
    await userEvent.keyboard("{Escape}");
    await gone();
    await atCaret();
    expect(note.fields.deadline).toBe("2026-01-05T09:00 +1w");
  });

  it("a click outside closes it without a change and leaves the focus there", async () => {
    const elsewhere = document.body.appendChild(document.createElement("input"));
    await openBox("Deadline");
    await userEvent.click(elsewhere);
    await gone();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(document.activeElement).toBe(elsewhere);
    expect(note.fields.deadline).toBe("2026-01-05T09:00 +1w");
  });

  it("goes away with its editor", async () => {
    await openBox("Deadline");
    unmount();
    expect(document.querySelector("input[type=date]")).toBeNull();
  });
});
