import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TREE_ORDER_FIELD, TREE_PARENT_FIELD, TREE_ROOT_FIELD } from "./tree-core";
import { Board } from "./board";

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

function seedCard(store: Map<string, FakeTiddler>, title: string, text: string, parent: string, order: number) {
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

describe("Board: the cursor when editing starts", () => {
  beforeEach(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });

  afterEach(cleanup);

  const long = Array.from({ length: 40 }, (_, i) => `Line ${i}`).join("\n");
  const editor = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Card text" });

  const setup = (text: string) => {
    const store = installFakeWiki();
    seedCard(store, "Root/Card 1", text, "Root", 1000);
    seedCard(store, "Root/Card 2", "Beta", "Root", 2000);
    render(<Board rootTitle="Root" onBack={() => {}} />);
    return {
      store,
      user: userEvent.setup(),
      card: () => screen.getByText((_, el) => el?.textContent === text && el.children.length === 0),
    };
  };

  it.each([
    ["one line", "Alpha"],
    ["many lines", long],
    ["emoji", "Party 👩‍👩‍👧🎉"],
    ["right-to-left", "שלום עולם"],
  ])("is at the end after a double-click: %s", async (_name, text) => {
    const setRange = vi.spyOn(HTMLTextAreaElement.prototype, "setSelectionRange");
    const { user, card } = setup(text);
    await user.dblClick(card());
    expect(setRange).toHaveBeenCalledWith(text.length, text.length);
    expect(document.activeElement).toBe(editor());
    expect(editor().selectionStart).toBe(text.length);
    expect(editor().selectionEnd).toBe(text.length);
    setRange.mockRestore();
  });

  it("is at the end after Enter, and after moving to another card", async () => {
    const { store, user, card } = setup("Alpha");
    await user.click(card());
    screen.getByText("Alpha").closest<HTMLElement>("[tabindex]")?.focus();
    await user.keyboard("{Enter}!");
    await user.dblClick(screen.getByText("Beta"));
    await user.keyboard("?");
    expect(editor().value).toBe("Beta?");
    expect(store.get("Root/Card 1")?.fields.text).toBe("Alpha!");
  });

  it("opens the card that was pressed first when the cards move between the two clicks", async () => {
    const { card } = setup("Alpha");
    const press = (element: HTMLElement, detail: number) => {
      fireEvent.mouseDown(element, { detail });
      fireEvent.mouseUp(element, { detail });
      fireEvent.click(element, { detail });
    };
    press(card(), 1);
    press(screen.getByText("Beta"), 2);
    fireEvent.doubleClick(screen.getByText("Beta"), { detail: 2 });
    expect(editor().value).toBe("Alpha");
  });

  it("selects the pressed card when the editor closes and the cards move before the release", async () => {
    const { user, card } = setup("Alpha");
    await user.dblClick(card());
    const board = editor().closest<HTMLElement>("[tabindex]") as HTMLElement;
    fireEvent.mouseDown(screen.getByText("Beta"), { detail: 1 });
    act(() => board.focus());
    fireEvent.click(board, { detail: 1 });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByText("Beta").closest("[data-card]")?.className).toContain("border-l-primary");
  });

  it("scrolls long text to the cursor", async () => {
    vi.spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get").mockReturnValue(900);
    const { user, card } = setup(long);
    await user.dblClick(card());
    expect(editor().scrollTop).toBe(900);
    vi.restoreAllMocks();
  });

  it("stays where the user puts it, and a double-click in the text keeps what was typed", async () => {
    const { user, card } = setup("Alpha");
    await user.dblClick(card());
    await user.keyboard(" one");
    await user.dblClick(editor());
    expect(editor().value).toBe("Alpha one");
    await user.pointer({ target: editor(), offset: 2, keys: "[MouseLeft]" });
    await user.keyboard("X");
    expect(editor().value).toBe("AlXpha one");
    expect(editor().selectionStart).toBe(3);
  });
});

describe("Board: card actions", () => {
  afterEach(cleanup);

  it("act on their own card, not on its selected child", async () => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    const store = installFakeWiki();
    seedCard(store, "Root/Card 1", "Alpha", "Root", 1000);
    seedCard(store, "Root/Card 2", "Beta", "Root", 2000);
    seedCard(store, "Root/Card 2a", "Beta child", "Root/Card 2", 1000);
    render(<Board rootTitle="Root" onBack={() => {}} />);
    const user = userEvent.setup();

    await user.click(screen.getByText("Beta"));
    await user.click(screen.getByText("Beta child"));
    const parentCard = screen.getByText("Beta").parentElement as HTMLElement;
    await user.click(within(parentCard).getByRole("button", { name: "Move up" }));
    expect(Number(store.get("Root/Card 2")?.fields[TREE_ORDER_FIELD])).toBeLessThan(1000);
    await user.click(within(parentCard).getByRole("button", { name: "Outdent" }));
    expect(store.get("Root/Card 2a")?.fields[TREE_PARENT_FIELD]).toBe("Root/Card 2");
  });
});

describe("Board: leaving a card and the board", () => {
  beforeEach(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
  });

  afterEach(cleanup);

  const setup = async (editing = false) => {
    const store = installFakeWiki();
    seedCard(store, "Root/Card 1", "Alpha", "Root", 1000);
    seedCard(store, "Root/Card 2", "Beta", "Root", 2000);
    seedCard(store, "Root/Card 3", "Gamma", "Root", 3000);
    render(<Board rootTitle="Root" onBack={() => {}} />);
    const user = userEvent.setup();
    const board = screen.getByText("Alpha").closest<HTMLElement>("[tabindex]") as HTMLElement;
    await user.click(screen.getByText("Alpha"));
    act(() => board.focus());
    if (editing) await user.keyboard("{Enter}");
    const texts = () => [...store.values()].map(({ fields }) => fields.text);
    return { store, user, board, texts };
  };

  it("keeps a change from outside when nothing was typed", async () => {
    const { store, user, texts } = await setup(true);
    seedCard(store, "Root/Card 1", "Outside", "Root", 1000);
    await user.click(screen.getByText("Beta"));
    expect(texts()).toEqual(["Outside", "Beta", "Gamma"]);
  });

  it("keeps both texts, the other one in a card below, when both changed", async () => {
    const { store, user, texts } = await setup(true);
    await user.keyboard("!");
    seedCard(store, "Root/Card 1", "Outside", "Root", 1000);
    await user.click(screen.getByText("Beta"));
    expect(texts()).toEqual(["Alpha!", "Beta", "Gamma", "Outside"]);
    const cards = [...document.querySelectorAll("[data-card]")].map((card) => card.textContent);
    expect(cards.map((text) => text?.match(/Alpha!|Outside|Beta|Gamma/)?.[0])).toEqual([
      "Alpha!",
      "Outside",
      "Beta",
      "Gamma",
    ]);
  });

  it("does not bring back a card that was deleted while it was edited", async () => {
    const { store, user, texts } = await setup(true);
    await user.keyboard("!");
    store.delete("Root/Card 1");
    await user.click(screen.getByText("Beta"));
    expect(texts()).toEqual(["Beta", "Gamma"]);
  });

  it("leaves the focus where the user clicked outside the board, and saves the card", async () => {
    const { user, board, texts } = await setup(true);
    const takeFocus = vi.spyOn(board, "focus");
    const outside = document.body.appendChild(document.createElement("textarea"));
    await user.keyboard("!");
    await user.click(outside);
    expect(takeFocus).not.toHaveBeenCalled();
    await user.keyboard("note{Backspace}{Enter}");
    expect(document.activeElement).toBe(outside);
    expect(outside.value).toBe("not\n");
    expect(texts()).toEqual(["Alpha!", "Beta", "Gamma"]);
    outside.remove();
  });

  it("gives the board the focus when another card is clicked, so its keys work", async () => {
    const { board } = await setup(true);
    fireEvent.mouseDown(screen.getByText("Beta"), { detail: 1 });
    act(() => (document.activeElement as HTMLElement).blur());
    fireEvent.click(screen.getByText("Beta"), { detail: 1 });
    expect(document.activeElement).toBe(board);
  });

  it("returns the focus to the board when a key ends the edit", async () => {
    const { user, board, texts } = await setup(true);
    await user.keyboard("!{Escape}");
    expect(document.activeElement).toBe(board);
    expect(texts()).toEqual(["Alpha!", "Beta", "Gamma"]);
  });

  it("deletes one card for one press, however long the key is held", async () => {
    const { board, texts } = await setup();
    fireEvent.keyDown(board, { key: "Backspace" });
    fireEvent.keyDown(board, { key: "Backspace", repeat: true });
    expect(texts()).toEqual(["Beta", "Gamma"]);
  });

  it("lets Tab leave the board after Escape", async () => {
    const { user, board } = await setup();
    expect(fireEvent.keyDown(board, { key: "Tab" })).toBe(false);
    await user.keyboard("{Escape}");
    expect(fireEvent.keyDown(board, { key: "Tab" })).toBe(true);
    expect(fireEvent.keyDown(board, { key: "Tab", shiftKey: true })).toBe(true);
  });
});
