import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AllListPage } from "./all-view";

let notes: Record<string, { fields: Record<string, unknown> }>;
const addTiddler = vi.fn();
const getFile = vi.fn(async (_title: string) => ({ text: "from the file", type: "text/vnd.tiddlywiki" }));

const page = (version: number) => <AllListPage navigate={() => {}} version={version} />;

describe("expanding a row in All", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("$tw", {
      Tiddler: class {},
      wiki: {
        getTiddler: (title: string) => notes[title],
        addTiddler,
        filterTiddlers: (filter: string) => (filter.startsWith("[all[tiddlers]!is") ? Object.keys(notes) : []),
        parseText: (_type: string, text: string) => ({ text, tree: [] }),
        makeWidget: (parser: { tree: { children: unknown[] }[] }) => ({ render: () => {}, destroy: () => {}, parser }),
      },
    });
    window.__TW_TAURI_BRIDGE__ = { tw_get_tiddler: getFile } as never;
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    delete window.__TW_TAURI_BRIDGE__;
  });

  it("shows the text the wiki holds, unsaved words too, and leaves the store alone", async () => {
    notes = { Apple: { fields: { text: "typed, not saved" } } };
    const parse = vi.spyOn($tw.wiki, "parseText");
    const view = render(page(0));
    await userEvent.click(screen.getByRole("button", { name: "Show preview" }));
    await vi.waitFor(() =>
      expect(parse).toHaveBeenLastCalledWith(expect.anything(), "typed, not saved", expect.anything()),
    );

    notes = { Apple: { fields: { text: "changed later" } } };
    view.rerender(page(1));
    await vi.waitFor(() =>
      expect(parse).toHaveBeenLastCalledWith(expect.anything(), "changed later", expect.anything()),
    );
    expect(getFile).not.toHaveBeenCalled();
    expect(addTiddler).not.toHaveBeenCalled();
  });

  it("reads a Markdown note's text as Markdown", async () => {
    notes = { Fig: { fields: { text: "**bold**", type: "text/x-markdown" } } };
    const parse = vi.spyOn($tw.wiki, "parseText");
    render(page(0));
    await userEvent.click(screen.getByRole("button", { name: "Show preview" }));
    await vi.waitFor(() => expect(parse).toHaveBeenLastCalledWith("text/x-markdown", "**bold**", expect.anything()));
  });

  it("reads a note the wiki has not loaded from its file, again after it changes", async () => {
    notes = { Pear: { fields: { _is_skinny: "" } } };
    const parse = vi.spyOn($tw.wiki, "parseText");
    const view = render(page(0));
    await userEvent.click(screen.getByRole("button", { name: "Show preview" }));
    await vi.waitFor(() =>
      expect(parse).toHaveBeenLastCalledWith(expect.anything(), "from the file", expect.anything()),
    );

    getFile.mockResolvedValueOnce({ text: "file changed", type: "text/x-org" });
    notes = { Pear: { fields: { _is_skinny: "", revision: "2" } } };
    view.rerender(page(1));
    await vi.waitFor(() =>
      expect(parse).toHaveBeenLastCalledWith(expect.anything(), "file changed", expect.anything()),
    );
    expect(addTiddler).not.toHaveBeenCalled();
  });
});

declare const $tw: { wiki: { parseText: (...args: unknown[]) => unknown } };
declare const window: Window & typeof globalThis & { __TW_TAURI_BRIDGE__?: unknown };
