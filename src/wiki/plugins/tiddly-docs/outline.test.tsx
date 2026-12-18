import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { addSection, moveSection, Outline, removeSection } from "./outline";

describe("section list edits", () => {
  it("moves a section up or down, staying inside the list", () => {
    expect(moveSection(["a", "b", "c"], 2, -1)).toEqual(["a", "c", "b"]);
    expect(moveSection(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
    expect(moveSection(["a", "b"], 0, -1)).toEqual(["a", "b"]);
  });

  it("removes a section", () => {
    expect(removeSection(["a", "b", "c"], 1)).toEqual(["a", "c"]);
  });

  it("adds a trimmed title once", () => {
    expect(addSection(["a"], "  b ")).toEqual(["a", "b"]);
    expect(addSection(["a"], "a")).toEqual(["a"]);
    expect(addSection(["a"], "  ")).toEqual(["a"]);
  });
});

type Fields = Record<string, unknown>;

function setup(list: string[], existing: string[] = list) {
  const tiddlers = new Map<string, Fields>([
    ["Paper", { title: "Paper", list }],
  ]);
  for (const title of existing) tiddlers.set(title, { title });
  const wiki = {
    getTiddler: (title: string) =>
      tiddlers.has(title) ? { fields: tiddlers.get(title)! } : undefined,
    addTiddler: vi.fn((fields: Fields) =>
      tiddlers.set(String(fields.title), fields),
    ),
  };
  const onNavigate = vi.fn();
  render(
    <Outline title="Paper" list={list} wiki={wiki} onNavigate={onNavigate} />,
  );
  return { wiki, tiddlers, onNavigate };
}

afterEach(cleanup);

describe("Outline", () => {
  it("lists the sections in order and opens one on click", async () => {
    const { onNavigate } = setup(["Introduction", "Methods"]);
    const items = within(
      screen.getByRole("list", { name: "Sections" }),
    ).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining("Introduction"),
      expect.stringContaining("Methods"),
    ]);
    await userEvent.click(screen.getByRole("button", { name: "Methods" }));
    expect(onNavigate).toHaveBeenCalledWith("Methods");
  });

  it("reorders and removes sections by saving the document's list field", async () => {
    const { wiki } = setup(["Introduction", "Methods"]);
    await userEvent.click(
      screen.getByRole("button", { name: "Move Methods up" }),
    );
    expect(wiki.addTiddler).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: "Paper",
        list: ["Methods", "Introduction"],
      }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Remove Introduction" }),
    );
    expect(wiki.addTiddler).toHaveBeenLastCalledWith(
      expect.objectContaining({ list: ["Methods"] }),
    );
  });

  it("adds an existing tiddler as a section", async () => {
    const { wiki } = setup(["Introduction"], ["Introduction", "Old note"]);
    await userEvent.type(
      screen.getByRole("textbox", { name: "Add a section" }),
      "Old note{Enter}",
    );
    expect(wiki.addTiddler).toHaveBeenCalledTimes(1);
    expect(wiki.addTiddler).toHaveBeenCalledWith(
      expect.objectContaining({ list: ["Introduction", "Old note"] }),
    );
  });

  it("creates a new markdown tiddler when the section does not exist yet", async () => {
    const { tiddlers } = setup([]);
    expect(screen.getByText(/No sections yet/)).toBeTruthy();
    await userEvent.type(
      screen.getByRole("textbox", { name: "Add a section" }),
      "Results",
    );
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(tiddlers.get("Results")).toEqual({
      title: "Results",
      type: "text/x-markdown",
      text: "",
    });
    expect(tiddlers.get("Paper")?.list).toEqual(["Results"]);
  });

  it("marks sections whose tiddler is missing", () => {
    setup(["Gone"], []);
    expect(screen.getByText("missing")).toBeTruthy();
  });
});
