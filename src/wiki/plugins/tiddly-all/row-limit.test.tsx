import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AllListPage } from "./all-view";

const drawn = vi.hoisted(() => vi.fn());
vi.mock("../components/ui/badge", () => ({
  Badge: ({ title }: { title: string }) => {
    drawn(title);
    return <span>{title}</span>;
  },
}));

type Note = { fields: Record<string, unknown> };
let notes: Record<string, Note>;

const name = (i: number) => `Note ${String(i).padStart(3, "0")}`;
const note = (i: number, more: Record<string, unknown> = {}): Note => ({
  fields: { tags: [i === 249 ? "last" : "common"], modified: String(20260000 - i), ...more },
});
const rows = () => screen.queryAllByRole("button", { name: /preview$/ });
const row = (title: string) => screen.getByRole("button", { name: title }).parentElement!;
const has = (title: string) => screen.queryByRole("button", { name: title }) !== null;
const more = () => screen.queryByRole("button", { name: /^Show more/ });
const filter = (value: string) =>
  fireEvent.change(screen.getByRole("textbox", { name: "Filter notes by title" }), { target: { value } });
const navigate = () => {};
const page = (version = 0) => <AllListPage navigate={navigate} version={version} />;

describe("All page with many notes", () => {
  beforeEach(() => {
    notes = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [name(i), note(i)]));
    vi.stubGlobal("$tw", {
      wiki: {
        getTiddler: (title: string) => notes[title],
        filterTiddlers: (query: string) => (query.startsWith("[all[tiddlers]!is") ? Object.keys(notes) : []),
      },
    });
  });

  afterEach(() => {
    const clear = screen.queryByRole("button", { name: "Clear filters" });
    if (clear) fireEvent.click(clear);
    cleanup();
    vi.unstubAllGlobals();
  });

  it("draws 100 rows, and Show more reaches every note and moves the focus to the new rows", () => {
    const first = render(page());
    expect(rows()).toHaveLength(100);
    expect(screen.getByText("250 of 250 notes")).toBeTruthy();

    fireEvent.click(more()!);
    expect(rows()).toHaveLength(200);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: name(100) }));

    first.unmount();
    render(page());
    expect(rows()).toHaveLength(200);

    fireEvent.click(more()!);
    expect(rows()).toHaveLength(250);
    expect(more()).toBeNull();
  });

  it("filters, sorts and lists tags over all notes, from the first 100 again", () => {
    render(page());
    expect(screen.getByRole("button", { name: "last" })).toBeTruthy();
    filter("note 249");
    expect(rows()).toHaveLength(1);
    expect(screen.getByText("1 of 250 notes")).toBeTruthy();
    filter("");
    fireEvent.click(more()!);
    fireEvent.change(screen.getByRole("combobox", { name: "Sort notes" }), { target: { value: "title" } });
    expect(rows()).toHaveLength(100);
    fireEvent.change(screen.getByRole("combobox", { name: "Sort notes" }), { target: { value: "changed" } });
  });

  it("draws only the rows that a change alters", () => {
    const view = render(page());
    drawn.mockClear();
    notes["Note 240"] = note(240, { text: "an unrelated edit" });
    view.rerender(page(1));
    expect(drawn).not.toHaveBeenCalled();

    notes["Note 005"] = note(5, { tags: ["renamed"] });
    view.rerender(page(2));
    expect(drawn.mock.calls).toEqual([["renamed"]]);

    drawn.mockClear();
    filter("note");
    expect(drawn).not.toHaveBeenCalled();
  });

  it("keeps the last row, its focus and preview when a new note pushes it down", () => {
    const view = render(page());
    const last = row("Note 099").querySelector("button")!;
    last.focus();
    fireEvent.click(last);
    notes.New = note(0, { modified: "20270000" });
    view.rerender(page(1));
    expect(has("New") && has("Note 099")).toBe(true);
    expect(document.activeElement).toBe(last);
    expect(rows()).toHaveLength(101);
  });
});
