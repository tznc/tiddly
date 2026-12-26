import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ALL_VIEW_TITLE } from "./all-core";
import { AllListPage } from "./all-view";

vi.mock("../tiddly-editor/wikitext/WikitextPreview", () => ({
  WikitextPreview: ({ text }: { text: string }) => <div>{text}</div>,
}));

let notes: Record<string, Record<string, unknown>>;
let main: HTMLElement;
let story: string[];

const row = (title: string) => screen.getByRole("button", { name: title });
const isOpen = (title: string) => row(title).getAttribute("aria-expanded") === "true";
const openAll = () =>
  render(<AllListPage navigate={() => {}} />, { container: main.appendChild(document.createElement("div")) });
const scrollTo = (top: number) => {
  main.scrollTop = top;
  main.dispatchEvent(new Event("scroll"));
};

describe("All page place", () => {
  beforeEach(() => {
    notes = { apple: {}, leek: {} };
    story = [ALL_VIEW_TITLE];
    main = document.body.appendChild(document.createElement("main"));
    Object.defineProperty(main, "scrollTop", { value: 0, writable: true });
    vi.stubGlobal("$tw", {
      Tiddler: class {
        constructor(...parts: Record<string, unknown>[]) {
          return Object.assign({}, ...parts);
        }
      },
      wiki: {
        getTiddler: (title: string) => (notes[title] ? { fields: notes[title] } : undefined),
        addTiddler: (fields: Record<string, unknown>) => {
          notes[fields.title as string] = fields;
        },
        getTiddlerList: () => story,
        filterTiddlers: (filter: string) => (filter.startsWith("[all[tiddlers]!is") ? Object.keys(notes) : []),
      },
    });
    vi.stubGlobal("__TW_TAURI_BRIDGE__", {
      tw_get_tiddler: async (title: string) => ({ title, text: `about ${title}` }),
    });
  });

  afterEach(() => {
    cleanup();
    main.remove();
    vi.unstubAllGlobals();
  });

  it("keeps open previews, the sort and the scroll position when the page opens again", async () => {
    const first = openAll();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Sort notes" }), "Title A-Z");
    await userEvent.click(row("apple"));
    await userEvent.click(row("leek"));
    await screen.findByText("about leek");
    await userEvent.click(row("leek"));
    scrollTo(420);
    story = ["apple"];
    scrollTo(0);
    first.unmount();
    story = [ALL_VIEW_TITLE];
    notes.apple = { ...notes.apple, text: "edited apple" };

    openAll();
    expect(isOpen("apple")).toBe(true);
    expect(isOpen("leek")).toBe(false);
    expect(screen.getByText("edited apple")).toBeTruthy();
    expect(screen.getByRole<HTMLSelectElement>("combobox", { name: "Sort notes" }).value).toBe("title");
    expect(main.scrollTop).toBe(420);
  });
});
