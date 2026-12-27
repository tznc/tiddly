import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AllListPage } from "./all-view";

let notes: Record<string, Record<string, unknown>>;

const titleInput = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Filter notes by title" });
const tagButton = (name: string) => screen.getByRole("button", { name });
const openAll = () => render(<AllListPage navigate={() => {}} />);

describe("All page filters", () => {
  beforeEach(() => {
    notes = { apple: { tags: ["fruit"] }, apricot: { tags: ["fruit", "dried"] }, leek: { tags: [] } };
    vi.stubGlobal("$tw", {
      wiki: {
        getTiddler: (title: string) => (notes[title] ? { fields: notes[title] } : undefined),
        filterTiddlers: (filter: string) => (filter.startsWith("[all[tiddlers]!is") ? Object.keys(notes) : []),
      },
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("are still there when the page opens again, without tags that no note has", async () => {
    const first = openAll();
    await userEvent.type(titleInput(), "ap");
    await userEvent.click(tagButton("fruit"));
    await userEvent.click(tagButton("dried"));
    first.unmount();

    const second = openAll();
    expect(titleInput().value).toBe("ap");
    expect(tagButton("fruit").getAttribute("aria-pressed")).toBe("true");
    expect(tagButton("dried").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("Showing 1 of 3 notes")).toBeTruthy();
    second.unmount();

    notes.apricot = { tags: ["fruit"] };
    const third = openAll();
    expect(screen.getByText("Showing 2 of 3 notes")).toBeTruthy();
    third.unmount();

    notes.apricot = { tags: ["fruit", "dried"] };
    openAll();
    expect(tagButton("dried").getAttribute("aria-pressed")).toBe("false");
  });

  it("stay cleared after Clear filters", async () => {
    const first = openAll();
    await userEvent.type(titleInput(), "le");
    await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    first.unmount();

    openAll();
    expect(titleInput().value).toBe("");
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
  });
});
