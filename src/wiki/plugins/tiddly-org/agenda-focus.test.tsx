import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AgendaTab } from "./todo-board-ui";
import { TodayTile } from "./today-tile";
import { toFloating } from "./todo-actions";

type Note = { fields: Record<string, unknown> };
const notes = new Map<string, Note>();
const listeners = new Set<(changes: object) => void>();

const set = (title: string, fields: Record<string, unknown>) => {
  notes.set(title, { fields: { ...notes.get(title)?.fields, title, ...fields } });
  act(() => listeners.forEach((fn) => fn({ [title]: {} })));
};

beforeEach(() => {
  notes.clear();
  listeners.clear();
  for (const title of ["Alpha", "Bravo", "Charlie"])
    notes.set(title, { fields: { title, todo: "WAIT", scheduled: toFloating(new Date()).slice(0, 10) } });
  vi.stubGlobal("$tw", {
    Tiddler: function (note: Note, patch: object) {
      return { fields: { ...note.fields, ...patch } };
    },
    rootWidget: { dispatchEvent: () => {} },
    wiki: {
      filterTiddlers: (filter: string) => (filter.includes("text/x-org") ? [] : [...notes.keys()]),
      getTiddler: (title: string) => notes.get(title),
      getTiddlerText: () => undefined,
      addTiddler: (note: Note) => set(String(note.fields.title), note.fields),
      addEventListener: (_type: string, fn: (changes: object) => void) => void listeners.add(fn),
      removeEventListener: (_type: string, fn: (changes: object) => void) => void listeners.delete(fn),
    },
  });
});

afterEach(async () => {
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 150));
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const agenda = () => render(<AgendaTab navigate={() => {}} />);
const tile = () => render(<TodayTile navigate={() => {}} />);
const state = (title: string) =>
  screen.getByRole("button", { name: title }).closest("li")!.querySelector("[data-state]") as HTMLButtonElement;
const finish = (title: string) => {
  state(title).focus();
  fireEvent.click(state(title));
};

describe.each([
  ["Agenda", agenda],
  ["Today tile", tile],
])("focus on the %s when a task is finished", (_, open) => {
  it("moves to the next row", () => {
    open();
    finish("Bravo");
    expect(document.activeElement).toBe(state("Charlie"));
  });

  it("moves to the previous row from the last one", () => {
    open();
    finish("Charlie");
    expect(document.activeElement).toBe(state("Bravo"));
  });

  it("is not taken from somewhere else", () => {
    open();
    const elsewhere = document.body.appendChild(document.createElement("input"));
    elsewhere.focus();
    set("Bravo", { todo: "DONE" });
    expect(document.activeElement).toBe(elsewhere);
  });

  it("stays nowhere when it was on no row", () => {
    open();
    set("Bravo", { todo: "DONE" });
    expect(document.activeElement).toBe(document.body);
  });
});

describe("focus after the last task", () => {
  it("moves to the Today button", () => {
    notes.delete("Alpha");
    notes.delete("Bravo");
    agenda();
    finish("Charlie");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Today" }));
  });
});

describe("focus on the Today tile when Home draws it again", () => {
  it("comes back to the same task", () => {
    const first = tile();
    state("Bravo").focus();
    first.unmount();
    tile();
    expect(document.activeElement).toBe(state("Bravo"));
  });

  it("moves on when the task was finished", () => {
    const first = tile();
    state("Bravo").focus();
    notes.delete("Bravo");
    first.unmount();
    tile();
    expect(document.activeElement).toBe(state("Charlie"));
  });

  it("does not come back long after the tile was closed", async () => {
    const first = tile();
    state("Bravo").focus();
    first.unmount();
    await new Promise((resolve) => setTimeout(resolve, 150));
    tile();
    expect(document.activeElement).toBe(document.body);
  });
});
