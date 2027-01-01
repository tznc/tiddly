import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AllListPage } from "./all-view";

const stubWiki = (tagLists: string[]) => {
  const notes = Object.fromEntries(tagLists.map((tags, i) => [`Note ${i}`, { tags }]));
  vi.stubGlobal("$tw", {
    wiki: {
      getTiddler: (title: string) => (notes[title] ? { fields: notes[title] } : undefined),
      filterTiddlers: (filter: string) => (filter.startsWith("[all[tiddlers]!is") ? Object.keys(notes) : []),
    },
  });
};

const chips = () => screen.queryAllByRole("button", { name: /^t\d+$/ }).map((chip) => chip.textContent);

const eight = ["t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9"];

describe("All page tag filters", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("shows the most used and the chosen tags until the full list is opened", async () => {
    stubWiki(["t0 t1", ...eight, ...eight]);
    render(<AllListPage navigate={() => {}} />);
    expect(chips()).toEqual(eight);

    const all = screen.getByRole("button", { name: "All tags (10)" });
    expect(all.getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(all);
    expect(chips()).toEqual(["t0", "t1", ...eight]);

    await userEvent.click(screen.getByRole("button", { name: "t1" }));
    const fewer = screen.getByRole("button", { name: "Fewer tags" });
    expect(fewer.getAttribute("aria-expanded")).toBe("true");
    await userEvent.click(fewer);
    expect(chips()).toEqual(["t1", ...eight]);
  });

  it("shows no button for eight tags or fewer", () => {
    stubWiki(eight);
    render(<AllListPage navigate={() => {}} />);
    expect(chips()).toEqual(eight);
    expect(screen.queryByRole("button", { name: /All tags|Fewer tags/ })).toBeNull();
  });
});
