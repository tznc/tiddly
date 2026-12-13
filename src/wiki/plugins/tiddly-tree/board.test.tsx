import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  TREE_ORDER_FIELD,
  TREE_PARENT_FIELD,
  TREE_ROOT_FIELD,
} from "./tree-core";
import { Board } from "./board";

/**
 * Minimal in-memory stand-in for `$tw` (board.tsx reads it as an ambient
 * global, the same way the real TiddlyWiki boot environment provides it).
 * Mirrors just enough of `$tw.wiki`/`$tw.Tiddler` for Board's own calls.
 */
class FakeTiddler {
  fields: Record<string, unknown>;
  constructor(...parts: Array<{ fields?: Record<string, unknown> } | Record<string, unknown> | undefined>) {
    const merged: Record<string, unknown> = {};
    for (const part of parts) {
      if (!part) continue;
      Object.assign(merged, "fields" in part && part.fields ? part.fields : part);
    }
    this.fields = merged;
  }
}

function installFakeWiki() {
  const store = new Map<string, FakeTiddler>();
  (globalThis as unknown as { $tw: unknown }).$tw = {
    Tiddler: FakeTiddler,
    wiki: {
      filterTiddlers: () => [...store.keys()],
      getTiddler: (title: string) => store.get(title),
      getTiddlerText: (title: string, defaultText = "") => String(store.get(title)?.fields.text ?? defaultText),
      addTiddler: (tiddler: FakeTiddler) => {
        store.set(String(tiddler.fields.title), tiddler);
      },
      deleteTiddler: (title: string) => {
        store.delete(title);
      },
    },
  };
  return store;
}

function seedCard(
  store: Map<string, FakeTiddler>,
  title: string,
  text: string,
  parent: string,
  order: number,
) {
  store.set(
    title,
    new FakeTiddler({
      title,
      text,
      [TREE_ROOT_FIELD]: "Root",
      [TREE_PARENT_FIELD]: parent,
      [TREE_ORDER_FIELD]: String(order),
    }),
  );
}

describe("Board: selection centers the active card", () => {
  let scrollIntoViewSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    scrollIntoViewSpy = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = scrollIntoViewSpy;
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("scrolls the newly selected card to the vertical center on click", async () => {
    const store = installFakeWiki();
    seedCard(store, "Root/Card 1", "Alpha", "Root", 1000);
    seedCard(store, "Root/Card 2", "Beta", "Root", 2000);

    render(<Board rootTitle="Root" onBack={() => {}} />);
    const user = userEvent.setup();

    expect(scrollIntoViewSpy).not.toHaveBeenCalled();

    await user.click(screen.getByText("Alpha"));
    expect(scrollIntoViewSpy).toHaveBeenCalledTimes(1);
    expect(scrollIntoViewSpy).toHaveBeenLastCalledWith({ behavior: "smooth", block: "center" });

    await user.click(screen.getByText("Beta"));
    expect(scrollIntoViewSpy).toHaveBeenCalledTimes(2);
    expect(scrollIntoViewSpy).toHaveBeenLastCalledWith({ behavior: "smooth", block: "center" });
  });

  it("re-centers a fanned-out child column as soon as it appears", async () => {
    const store = installFakeWiki();
    seedCard(store, "Root/Card 1", "Alpha", "Root", 1000);
    seedCard(store, "Root/Card 1a", "Alpha Child", "Root/Card 1", 1000);

    render(<Board rootTitle="Root" onBack={() => {}} />);
    const user = userEvent.setup();

    await user.click(screen.getByText("Alpha"));
    const callsAfterParentSelect = scrollIntoViewSpy.mock.calls.length;

    await user.click(screen.getByText("Alpha Child"));
    expect(scrollIntoViewSpy.mock.calls.length).toBeGreaterThan(callsAfterParentSelect);
    expect(scrollIntoViewSpy).toHaveBeenLastCalledWith({ behavior: "smooth", block: "center" });
  });
});
