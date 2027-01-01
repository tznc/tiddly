import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import MarkdownIt from "markdown-it";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { installConfirmDialog } from "../components/confirm-dialog";
import { SAVE_NOW_EVENT } from "../lib/save-now";
import { cardsOf, type TreeWiki } from "../lib/tree-family";
import { TRASH_STORE_TITLE, serializeStore } from "../tiddly-trash/trash-core";
import { TitleEditor } from "../tiddly-editor/title-editor";
import { TREE_ORDER_FIELD, TREE_PARENT_FIELD, TREE_ROOT_FIELD } from "./tree-core";
import { Board } from "./board";
import { shownAbove } from "./card-view";
import { alignColumns } from "./column-scroll";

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

const trees = new Set<string>();

function installFakeWiki() {
  const store = new Map<string, FakeTiddler>();
  trees.clear();
  trees.add("Root");
  (globalThis as unknown as { $tw: unknown }).$tw = {
    Tiddler: FakeTiddler,
    hooks: { invokeHook: (_: string, value: unknown) => value },
    Wiki: { parsers: { "text/x-markdown": { prototype: { md: new MarkdownIt({ html: true }) } } } },
    wiki: {
      getCreationFields: () => ({ created: "now" }),
      getModificationFields: () => ({ modified: "now" }),
      filterTiddlers: () => [...store.keys()],
      getTiddler: (title: string) => store.get(title),
      getTiddlerText: (title: string, defaultText = "") => String(store.get(title)?.fields.text ?? defaultText),
      addTiddler: (tiddler: FakeTiddler) => {
        store.set(String(tiddler.fields.title), tiddler);
      },
      deleteTiddler: (title: string) => {
        store.delete(title);
      },
      isShadowTiddler: () => false,
      getTiddlersWithTag: () => [...trees],
      makeTranscludeWidget: (title: string) => ({
        render: (parent: Element) => {
          const parts = String(store.get(title)?.fields.text ?? "").split(/\[\[(.*?)\]\]/);
          parent.append(
            ...parts.map((part, i) =>
              i % 2 ? Object.assign(document.createElement("a"), { href: "#", textContent: part }) : part,
            ),
          );
        },
        refresh: () => false,
      }),
      addEventListener: () => {},
      removeEventListener: () => {},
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

beforeAll(installConfirmDialog);

describe("Board: the named note is not a tree", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("says so and offers no way to add a card, also when cards are left", async () => {
    const store = installFakeWiki();
    seedCard(store, "Root/Card 1", "Alpha", "Root", 1000);
    const view = render(<Board rootTitle="Root" />);
    trees.clear();
    view.rerender(<Board rootTitle="Root" />);
    expect(screen.getByText('No tree named "Root"')).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    store.clear();
    view.rerender(<Board rootTitle="Root" />);
    expect(screen.queryByRole("button")).toBeNull();
    trees.add("Root");
    view.rerender(<Board rootTitle="Root" />);
    expect(screen.getByRole("button", { name: "+ Add first card" })).toBeTruthy();
  });

  it("keeps the editor and saves its text when the tree goes away mid-edit", async () => {
    const store = installFakeWiki();
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    stubLayout();
    seedCard(store, "Root/Card 1", "Alpha", "Root", 1000);
    const user = userEvent.setup();
    const view = render(<Board rootTitle="Root" />);
    await user.dblClick(screen.getByText("Alpha"));
    await user.keyboard(" more");
    trees.clear();
    view.rerender(<Board rootTitle="Root" />);
    expect(screen.queryAllByRole("button", { name: /^\+ Add/ })).toEqual([]);
    for (const name of ["Add child card", "Add card after"]) {
      expect(action(name).getAttribute("aria-disabled")).toBe("true");
    }
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    expect(store.size).toBe(1);
    await user.keyboard("{Escape}");
    expect(store.get("Root/Card 1")?.fields.text).toBe("Alpha more");
    expect(screen.getByText('No tree named "Root"')).toBeTruthy();
  });
});

describe("Board: every column shows every card", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    Reflect.deleteProperty(Element.prototype, "scrollTo");
  });

  const setup = () => {
    const store = installFakeWiki();
    seedCard(store, "Root/Card 1", "Alpha", "Root", 1000);
    seedCard(store, "Root/Card 2", "Beta", "Root", 2000);
    seedCard(store, "Root/Card 3", "Gamma", "Root", 3000);
    seedCard(store, "Root/Card 1a", "Alpha one", "Root/Card 1", 1000);
    seedCard(store, "Root/Card 1b", "Alpha two", "Root/Card 1", 2000);
    seedCard(store, "Root/Card 3a", "Gamma one", "Root/Card 3", 1000);
    const { rerender } = render(<Board rootTitle="Root" />);
    return { store, user: userEvent.setup(), rerender };
  };
  const cardOf = (text: string) => screen.getByText(text).closest<HTMLElement>("[data-card]");
  const selected = () => document.querySelector<HTMLElement>('[data-card][aria-current="true"]')?.dataset.card;
  const groups = () => [...document.querySelectorAll<HTMLElement>("[data-group]")].map((group) => group.dataset.group);

  it("keeps the children of other cards visible, and offers a first child for the selected one", async () => {
    const { user } = setup();
    expect(groups()).toEqual(["Root", "Root/Card 1", "Root/Card 3"]);
    await user.click(screen.getByText("Beta"));
    expect(screen.getByText("Alpha one")).toBeTruthy();
    expect(screen.getByText("Gamma one")).toBeTruthy();
    expect(groups()).toEqual(["Root", "Root/Card 1", "Root/Card 2", "Root/Card 3"]);
    expect(screen.queryByText(/has nested cards/)).toBeNull();
    expect(screen.queryByRole("button", { name: "← Trees" })).toBeNull();
  });

  it("dims only the cards outside the selected card's branch", async () => {
    const { user } = setup();
    await user.click(screen.getByText("Alpha"));
    const dimmed = [...document.querySelectorAll<HTMLElement>("[data-card].opacity-70")].map(
      (card) => card.dataset.card,
    );
    expect(dimmed).toEqual(["Root/Card 2", "Root/Card 3", "Root/Card 3a"]);
  });

  it("leaves the selected card alone when Delete is pressed on a button, and Space does not scroll the page", async () => {
    const { store, user } = setup();
    await user.click(screen.getByText("Beta"));
    const add = screen.getAllByRole("button", { name: "+ Add card" })[0];
    add.focus();
    await user.keyboard("{Delete}{Backspace}");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(store.has("Root/Card 2")).toBe(true);
    expect(fireEvent.keyDown(add, { key: " " })).toBe(true);
    expect(fireEvent.keyDown(cardOf("Beta") as HTMLElement, { key: " " })).toBe(false);
  });

  it("scrolls at once while an arrow key is held, so the selected card stays in view", async () => {
    const { user } = setup();
    await user.click(screen.getByText("Alpha"));
    const scrollTo = vi.fn();
    Element.prototype.scrollTo = scrollTo;
    fireEvent.keyDown(cardOf("Alpha") as HTMLElement, { key: "ArrowDown" });
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: "smooth" }));
    fireEvent.keyDown(cardOf("Beta") as HTMLElement, { key: "ArrowDown", repeat: true });
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: "auto" }));
    fireEvent.keyDown(cardOf("Gamma") as HTMLElement, { key: "ArrowUp" });
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: "smooth" }));
  });

  it("dates a new card, and a card whose text or place changes, but not the cards around it", async () => {
    stubLayout();
    const { store, user } = setup();
    const dates = (title: string) => [store.get(title)?.fields.created, store.get(title)?.fields.modified];
    await user.click(screen.getAllByRole("button", { name: "+ Add card" })[0]);
    expect(dates("Root/Card 4")).toEqual(["now", "now"]);
    await user.keyboard("{Escape}");
    await user.dblClick(screen.getByText("Beta"));
    await user.keyboard(" more{Escape}");
    expect(dates("Root/Card 2")).toEqual([undefined, "now"]);
    await user.click(screen.getByText("Gamma"));
    await user.click(action("Move up"));
    expect(dates("Root/Card 3")).toEqual([undefined, "now"]);
    expect(dates("Root/Card 1")).toEqual([undefined, undefined]);
  });

  it("adds a card at the end of its own group", async () => {
    const { store, user } = setup();
    const group = document.querySelector<HTMLElement>('[data-group="Root/Card 1"]') as HTMLElement;
    await user.click(within(group).getByRole("button", { name: "+ Add card" }));
    const added = document.activeElement?.closest<HTMLElement>("[data-card]")?.dataset.card ?? "";
    expect(store.get(added)?.fields[TREE_PARENT_FIELD]).toBe("Root/Card 1");
    expect([...group.querySelectorAll<HTMLElement>("[data-card]")].at(-1)?.dataset.card).toBe(added);
  });

  it("adds to the group whose button has focus when Enter is pressed", async () => {
    const { store, user } = setup();
    const group = document.querySelector<HTMLElement>('[data-group="Root/Card 1"]') as HTMLElement;
    within(group).getByRole("button", { name: "+ Add card" }).focus();
    await user.keyboard("{Enter}");
    const added = document.activeElement?.closest<HTMLElement>("[data-card]")?.dataset.card ?? "";
    expect(store.get(added)?.fields[TREE_PARENT_FIELD]).toBe("Root/Card 1");
  });

  it.each(["{Enter}", " "])("adds a card by the keyboard (%j) after a card was clicked", async (key) => {
    const { store, user } = setup();
    await user.click(screen.getByText("Beta"));
    const group = document.querySelector<HTMLElement>('[data-group="Root/Card 1"]') as HTMLElement;
    within(group).getByRole("button", { name: "+ Add card" }).focus();
    await user.keyboard(key);
    expect(store.size).toBe(7);
    expect(screen.getByRole("textbox", { name: "Card text" })).toBeTruthy();
  });

  const focused = () => (document.activeElement as HTMLElement).dataset.card;
  const label = () => document.querySelector('[data-card][aria-current="true"]')?.getAttribute("aria-label");

  it("puts the focus on the cards, never on the board, and describes the focused card", async () => {
    const { user } = setup();
    const board = screen.getByRole("group", { name: "Cards of Root" });
    expect(board.hasAttribute("tabindex")).toBe(false);
    await user.tab();
    expect([focused(), selected()]).toEqual(["Root/Card 1", "Root/Card 1"]);
    expect(label()).toBe("Alpha, card 1 of 3, 2 child cards");
    await user.keyboard("{ArrowRight}{ArrowDown}");
    expect([focused(), selected()]).toEqual(["Root/Card 1b", "Root/Card 1b"]);
    expect(label()).toBe("Alpha two, card 2 of 3, 0 child cards");
    expect(document.querySelectorAll('[data-card][tabindex="0"]')).toHaveLength(1);
    await user.click(board);
    expect(document.activeElement).toBe(document.body);
  });

  it("lets Escape, then Tab or Shift+Tab, leave the cards without selecting another one", async () => {
    const { user } = setup();
    await user.click(screen.getByText("Gamma"));
    await user.keyboard("{Escape}{Shift>}{Tab}{/Shift}");
    expect([document.activeElement, selected()]).toEqual([document.body, undefined]);
    await user.click(screen.getByText("Gamma"));
    await user.keyboard("{Escape}{Tab}");
    expect([(document.activeElement as HTMLElement).tagName, selected()]).toEqual(["BUTTON", undefined]);
  });

  it("keeps the focus on a card that moves to another column, and when the focused card goes away", async () => {
    const { store, user, rerender } = setup();
    await user.click(screen.getByText("Beta"));
    await user.tab();
    expect(store.get("Root/Card 2")?.fields[TREE_PARENT_FIELD]).toBe("Root/Card 1");
    expect(focused()).toBe("Root/Card 2");
    store.delete("Root/Card 2");
    rerender(<Board rootTitle="Root" />);
    expect(focused()).toBe("Root/Card 1");
  });

  it("does not describe the card again while it is typed in and saved", async () => {
    const { store, user, rerender } = setup();
    await user.tab();
    await user.keyboard("{Enter} more");
    act(() => void window.dispatchEvent(new Event(SAVE_NOW_EVENT)));
    expect(store.get("Root/Card 1")?.fields.text).toBe("Alpha more");
    rerender(<Board rootTitle="Root" />);
    expect(label()).toBeNull();
    await user.keyboard("{Escape}");
    expect(focused()).toBe("Root/Card 1");
    expect(label()).toBe("Alpha more, card 1 of 3, 2 child cards");
  });

  it("keeps the board and the selected card when a change from outside puts it in a cycle", async () => {
    const store = installFakeWiki();
    seedCard(store, "Root/Card 1", "Alpha", "Root", 1000);
    seedCard(store, "Root/Card 1a", "Alpha one", "Root/Card 1", 1000);
    const view = render(<Board rootTitle="Root" />);
    await userEvent.setup().click(screen.getByText("Alpha one"));
    seedCard(store, "Root/Card 1", "Alpha", "Root/Card 1a", 1000);
    view.rerender(<Board rootTitle="Root" />);
    expect(screen.getByRole("group", { name: "Cards of Root" })).toBeTruthy();
    expect(selected()).toBe("Root/Card 1a");
    expect(label()).toContain("Alpha one, card 1 of 1");
  });

  it("lets go of the selected card on a click on the empty board, not on a control or another card", async () => {
    stubLayout();
    const { user } = setup();
    await user.click(screen.getByText("Beta"));
    await user.click(screen.getByText("Gamma one"));
    expect(selected()).toBe("Root/Card 3a");
    await user.click(screen.getByRole("group", { name: "Cards of Root" }));
    expect(selected()).toBeUndefined();
    await user.click(screen.getByText("Beta"));
    await user.click(action("Move up"));
    expect(selected()).toBe("Root/Card 2");
    await user.click(document.querySelector("[data-column]") as Element);
    expect(selected()).toBeUndefined();
  });

  it("moves up and down across groups, and left and right between parent and last visited child", async () => {
    const { user } = setup();
    await user.click(screen.getByText("Alpha two"));
    cardOf("Alpha two")?.closest<HTMLElement>("[tabindex]")?.focus();
    await user.keyboard("{ArrowDown}");
    expect(selected()).toBe("Root/Card 3a");
    await user.keyboard("{ArrowUp}{ArrowLeft}");
    expect(selected()).toBe("Root/Card 1");
    await user.keyboard("{ArrowRight}");
    expect(selected()).toBe("Root/Card 1b");
  });

  it("lines up the parent and the children with the selected card, without motion when asked", async () => {
    const tops: Record<string, number> = {
      "Root/Card 1": 100,
      "Root/Card 1a": 400,
      "Root/Card 3": 250,
      "Root/Card 3a": 700,
    };
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return new DOMRect(0, tops[(this as HTMLElement).dataset.card ?? ""] ?? 0, 100, 40);
    });
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(1000);
    const scrollTo = vi.fn();
    Object.defineProperty(Element.prototype, "scrollTo", { value: scrollTo, configurable: true });
    const { user } = setup();
    await user.click(screen.getByText("Gamma"));
    const vertical = () => scrollTo.mock.calls.map(([options]) => options).filter((options) => "top" in options);
    expect(vertical()).toEqual([
      { top: 0, behavior: "smooth" },
      { top: 450, behavior: "smooth" },
    ]);
    scrollTo.mockClear();
    vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true } as MediaQueryList);
    await user.click(screen.getByText("Alpha one"));
    expect(vertical()).toEqual([
      { top: -300, behavior: "auto" },
      { top: 0, behavior: "auto" },
      { top: -400, behavior: "auto" },
    ]);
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
    render(<Board rootTitle="Root" />);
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

  it("scrolls the column to the cursor at the end of long text", async () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return new DOMRect(0, 0, 100, this.tagName === "TEXTAREA" ? 900 : 500);
    });
    const { user, card } = setup(long);
    await user.dblClick(card());
    expect(editor().closest<HTMLElement>("[data-column]")?.scrollTop).toBe(400);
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

const stubLayout = () => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 10, 100, 40));
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1000);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(1000);
};

const action = (name: string) => screen.getByRole("button", { name });

describe("Board: card actions", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("act on their own card, not on its selected child", async () => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    stubLayout();
    const store = installFakeWiki();
    seedCard(store, "Root/Card 1", "Alpha", "Root", 1000);
    seedCard(store, "Root/Card 2", "Beta", "Root", 2000);
    seedCard(store, "Root/Card 2a", "Beta child", "Root/Card 2", 1000);
    render(<Board rootTitle="Root" />);
    const user = userEvent.setup();

    await user.click(screen.getByText("Beta"));
    await user.click(screen.getByText("Beta child"));
    expect(action("Outdent").getAttribute("aria-disabled")).toBe("false");
    await user.hover(screen.getByText("Beta"));
    await vi.waitFor(() => expect(action("Outdent").getAttribute("aria-disabled")).toBe("true"));
    await user.click(action("Move up"));
    expect(Number(store.get("Root/Card 2")?.fields[TREE_ORDER_FIELD])).toBeLessThan(1000);
  });
});

describe("Board: card toolbar", () => {
  beforeEach(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    stubLayout();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const editor = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Card text" });
  const field = (store: Map<string, FakeTiddler>, title: string, name: string) => store.get(title)?.fields[name];

  const setup = () => {
    const store = installFakeWiki();
    seedCard(store, "Root/Card 1", "Alpha", "Root", 1000);
    seedCard(store, "Root/Card 2", "Beta", "Root", 2000);
    seedCard(store, "Root/Card 3", "Gamma", "Root", 3000);
    seedCard(store, "Root/Card 3a", "Delta", "Root/Card 3", 1000);
    render(<Board rootTitle="Root" />);
    return { store, user: userEvent.setup() };
  };

  it("lists every action by name, in groups, for the selected card", async () => {
    const { user } = setup();
    expect(screen.queryByRole("toolbar")).toBeNull();
    await user.click(screen.getByText("Beta"));
    const toolbar = screen.getByRole("toolbar", { name: "Card actions" });
    expect([...toolbar.querySelectorAll("button")].map((button) => button.getAttribute("aria-label"))).toEqual([
      "Edit card",
      "Add child card",
      "Add card after",
      "Outdent",
      "Indent",
      "Move up",
      "Move down",
      "Delete card",
    ]);
    expect(toolbar.querySelectorAll('[role="separator"]').length).toBe(4);
    expect(toolbar.querySelector("[title]")).toBeNull();
  });

  it("disables what cannot apply", async () => {
    const { store, user } = setup();
    await user.click(screen.getByText("Alpha"));
    const disabled = () =>
      [...screen.getByRole("toolbar").querySelectorAll('[aria-disabled="true"]')].map(
        (b) => b.ariaLabel ?? b.getAttribute("aria-label"),
      );
    expect(disabled()).toEqual(["Outdent", "Indent", "Move up"]);
    await user.click(action("Move up"));
    expect(field(store, "Root/Card 1", TREE_ORDER_FIELD)).toBe("1000");
    await user.click(screen.getByText("Gamma"));
    expect(disabled()).toEqual(["Outdent", "Move down"]);
    await user.click(screen.getByText("Delta"));
    expect(disabled()).toEqual(["Indent", "Move up", "Move down"]);
  });

  it("stays on the selected card when scrolling, not the user, puts another card under the pointer", async () => {
    const { user } = setup();
    await user.click(screen.getByText("Alpha"));
    const still = new MouseEvent("pointermove", { bubbles: true });
    Object.defineProperties(still, { movementX: { value: 0 }, movementY: { value: 0 } });
    fireEvent(screen.getByText("Beta"), still);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(action("Indent").getAttribute("aria-disabled")).toBe("true");
  });

  it("goes below the card when the board is too narrow for either side", async () => {
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(228);
    const { user } = setup();
    await user.click(screen.getByText("Beta"));
    expect(screen.getByRole("toolbar").getAttribute("aria-orientation")).toBe("horizontal");
  });

  it("keeps a moved card, and so the buttons, where it was on the screen", async () => {
    const scrolled = new WeakMap<Element, number>();
    vi.spyOn(Element.prototype, "scrollTop", "get").mockImplementation(function (this: Element) {
      return scrolled.get(this) ?? 200;
    });
    vi.spyOn(Element.prototype, "scrollTop", "set").mockImplementation(function (this: Element, top: number) {
      scrolled.set(this, top);
    });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const column = this.closest("[data-column]");
      if (!column || column === this) return new DOMRect(0, 0, 260, 600);
      const index = [...column.querySelectorAll("[data-card]")].indexOf(this);
      return new DOMRect(0, 300 + index * 50 - column.scrollTop, 260, 40);
    });
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(600);
    const store = installFakeWiki();
    for (const n of [1, 2, 3]) seedCard(store, `Root/Card ${n}`, `Text ${n}`, "Root", n * 1000);
    const view = render(<Board rootTitle="Root" />);
    const user = userEvent.setup();
    const top = () => screen.getByText("Text 3").closest("[data-card]")?.getBoundingClientRect().top;
    await user.click(screen.getByText("Text 3"));
    const before = top();
    await user.click(action("Move up"));
    const refreshAsTheWidgetDoes = () => view.rerender(<Board rootTitle="Root" />);
    refreshAsTheWidgetDoes();
    expect([...document.querySelectorAll("[data-card]")][1]?.textContent).toBe("Text 3");
    expect(top()).toBe(before);
    const restOnToolbarUntilTheBoardIsDrawnAgain = () => act(() => new Promise((resolve) => setTimeout(resolve, 250)));
    await restOnToolbarUntilTheBoardIsDrawnAgain();
    await user.click(action("Move up"));
    refreshAsTheWidgetDoes();
    expect([...document.querySelectorAll("[data-card]")][0]?.textContent).toBe("Text 3");
    expect(top()).toBe(before);
  });

  it("is a row below the card on a short board, with a width that does not follow the room left", async () => {
    const read = CSSStyleDeclaration.prototype.getPropertyValue;
    const jsdomDoesNotInheritCustomProperties = vi.spyOn(CSSStyleDeclaration.prototype, "getPropertyValue");
    jsdomDoesNotInheritCustomProperties.mockImplementation(function (this: CSSStyleDeclaration, name) {
      return name === "--icon-button" ? "24px" : read.call(this, name);
    });
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1000);
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(200);
    const { user } = setup();
    await user.click(screen.getByText("Beta"));
    const toolbar = screen.getByRole("toolbar", { name: "Card actions" });
    expect(toolbar.getAttribute("aria-orientation")).toBe("horizontal");
    expect(toolbar.className).not.toContain("--radix-popper-available");
  });

  it("keeps the edit, the typed text and the cursor when an action moves the card", async () => {
    const { store, user } = setup();
    await user.dblClick(screen.getByText("Beta"));
    await user.keyboard(" typed{ArrowLeft}{ArrowLeft}");
    await user.click(action("Indent"));
    expect(field(store, "Root/Card 2", TREE_PARENT_FIELD)).toBe("Root/Card 1");
    expect(document.activeElement).toBe(editor());
    await user.keyboard("X");
    expect(editor().value).toBe("Beta typXed");
    await user.click(action("Outdent"));
    await user.click(action("Move down"));
    expect(editor().value).toBe("Beta typXed");
  });

  it("saves the typed text before it opens a new card", async () => {
    const { store, user } = setup();
    await user.dblClick(screen.getByText("Beta"));
    await user.keyboard(" typed");
    await user.click(action("Add child card"));
    expect(field(store, "Root/Card 2", "text")).toBe("Beta typed");
    expect(editor().value).toBe("");
    expect(document.activeElement).toBe(editor());
  });

  it("deletes the card being edited, and keeps the edit when the user says no", async () => {
    const { store, user } = setup();
    await user.dblClick(screen.getByText("Gamma"));
    await user.keyboard("!");
    await user.click(action("Delete card"));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(editor().value).toBe("Gamma!");
    await user.click(action("Delete card"));
    await user.click(await screen.findByRole("button", { name: "Delete cards" }));
    await waitFor(() => expect(store.has("Root/Card 3")).toBe(false));
    expect(store.has("Root/Card 3a")).toBe(false);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("is reached with Tab from the text, moves with arrow keys, and Escape goes back", async () => {
    const { store, user } = setup();
    await user.dblClick(screen.getByText("Beta"));
    await user.keyboard("!{Tab}");
    expect(document.activeElement).toBe(action("Edit card"));
    expect(editor().value).toBe("Beta!");
    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}");
    expect(document.activeElement).toBe(action("Indent"));
    await user.keyboard("{Enter}");
    expect(field(store, "Root/Card 2", TREE_PARENT_FIELD)).toBe("Root/Card 1");
    expect(document.activeElement).toBe(action("Indent"));
    await user.keyboard("{Escape}?");
    expect(editor().value).toBe("Beta!?");
  });

  it("is reached with Alt+F10 from a selected card, where Tab indents", async () => {
    const { user } = setup();
    await user.click(screen.getByText("Beta"));
    const board = screen.getByText("Beta").closest<HTMLElement>("[tabindex]");
    board?.focus();
    await user.keyboard("{Alt>}{F10}{/Alt}");
    expect(document.activeElement).toBe(action("Edit card"));
    await user.keyboard("{Escape}");
    expect(document.activeElement).toBe(board);
  });

  it("belongs to the selected card when opened from the keyboard, wherever the pointer rests", async () => {
    const { store, user } = setup();
    const pointTo = async (text: string) => {
      const move = new MouseEvent("pointermove", { bubbles: true });
      Object.defineProperties(move, { movementX: { value: 1 }, movementY: { value: 0 } });
      fireEvent(screen.getByText(text), move);
      await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    };
    await user.click(screen.getByText("Beta"));
    screen.getByText("Beta").closest<HTMLElement>("[tabindex]")?.focus();
    await pointTo("Alpha");
    await user.keyboard("{Alt>}{F10}{/Alt}");
    await pointTo("Gamma");
    action("Delete card").focus();
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("button", { name: "Delete card" }));
    expect([...store.keys()].filter((title) => /Card \d$/.test(title))).toEqual(["Root/Card 1", "Root/Card 3"]);
  });

  it("stops waiting for the pointer when the board goes away", () => {
    setup();
    vi.spyOn(window, "setTimeout").mockReturnValue(4242 as never);
    const clear = vi.spyOn(window, "clearTimeout");
    const move = new MouseEvent("pointermove", { bubbles: true });
    Object.assign(move, { pointerType: "mouse" });
    Object.defineProperty(move, "movementX", { value: 1 });
    fireEvent(screen.getByText("Beta"), move);
    cleanup();
    expect(clear).toHaveBeenCalledWith(4242);
  });

  it("names the action and its shortcut in a tooltip", async () => {
    const { user } = setup();
    await user.click(screen.getByText("Beta"));
    await user.hover(action("Indent"));
    expect((await screen.findByRole("tooltip")).textContent).toBe("IndentTab");
  });
});

describe("Board: typing", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("does not read the tree again for each key, and keeps the text when a sync draws the board", async () => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    stubLayout();
    const store = installFakeWiki();
    seedCard(store, "Root/Card 1", "Alpha", "Root", 1000);
    const { rerender } = render(<Board rootTitle="Root" />);
    const user = userEvent.setup();
    await user.dblClick(screen.getByText("Alpha"));
    const editor = screen.getByRole<HTMLTextAreaElement>("textbox");
    const { wiki } = (globalThis as unknown as { $tw: { wiki: { filterTiddlers: () => string[] } } }).$tw;
    const reads = vi.spyOn(wiki, "filterTiddlers");
    await user.keyboard(" one");
    expect(reads).not.toHaveBeenCalled();

    seedCard(store, "Root/Card 1", "Alpha from another device", "Root", 1000);
    rerender(<Board rootTitle="Root" />);
    await user.keyboard(" two");
    expect(screen.getByRole("textbox")).toBe(editor);
    expect(editor.value).toBe("Alpha one two");
    await user.keyboard("{Escape}");
    expect(store.get("Root/Card 1")?.fields.text).toBe("Alpha one two");
  });
});

describe("Board: Cmd+Enter while typing", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const setup = () => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    stubLayout();
    const store = installFakeWiki();
    seedCard(store, "Root/Card 1", "Alpha", "Root", 1000);
    seedCard(store, "Root/Card 1a", "Alpha one", "Root/Card 1", 1000);
    seedCard(store, "Root/Card 1b", "Alpha two", "Root/Card 1", 2000);
    render(<Board rootTitle="Root" />);
    return { store, user: userEvent.setup() };
  };
  const editor = () => screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Card text" });
  const texts = () =>
    [...document.querySelectorAll<HTMLElement>('[data-group="Root/Card 1"] [data-card]')].map((card) =>
      card.querySelector("textarea") ? `[${card.querySelector("textarea")?.value}]` : card.textContent,
    );

  it.each(["Meta", "Control"])("saves the card and types in a new one directly below, with %s", async (key) => {
    const { user } = setup();
    await user.dblClick(screen.getByText("Alpha one"));
    await user.keyboard(`!{${key}>}{Enter}{/${key}}next`);
    expect(texts()).toEqual(["Alpha one!", "[next]", "Alpha two"]);
    await user.keyboard(`{${key}>}{Enter}{/${key}}last`);
    expect(texts()).toEqual(["Alpha one!", "next", "[last]", "Alpha two"]);
  });

  it("adds one card when the keys are held or pressed again without text", async () => {
    const { store, user } = setup();
    await user.dblClick(screen.getByText("Alpha one"));
    await user.keyboard("{Meta>}{Enter>5/}{Enter}{Enter}{/Meta}");
    expect(texts()).toEqual(["Alpha one", "[]", "Alpha two"]);
    expect(store.size).toBe(4);
    await user.keyboard("x");
    fireEvent.keyDown(editor(), { key: "Enter", metaKey: true, repeat: true });
    expect(store.size).toBe(4);
  });

  it.each([{ isComposing: true }, { keyCode: 229 }])("leaves the keys to an input method: %o", async (ime) => {
    const { store, user } = setup();
    await user.dblClick(screen.getByText("Alpha one"));
    await user.keyboard("か");
    fireEvent.keyDown(editor(), { key: "Enter", metaKey: true, ...ime });
    fireEvent.keyDown(editor(), { key: "Escape", ...ime });
    expect(editor().value).toBe("Alpha oneか");
    expect(store.size).toBe(3);
  });

  it("removes a new card without text when another card is clicked, unless text arrived from outside", async () => {
    const { store, user } = setup();
    await user.dblClick(screen.getByText("Alpha one"));
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await user.click(screen.getByText("Alpha two"));
    expect(texts()).toEqual(["Alpha one", "Alpha two"]);
    expect(document.querySelector<HTMLElement>("[aria-current]")?.dataset.card).toBe("Root/Card 1b");

    await user.dblClick(screen.getByText("Alpha one"));
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    const title = editor().closest<HTMLElement>("[data-card]")?.dataset.card ?? "";
    seedCard(store, title, "Outside", "Root/Card 1", 1500);
    await user.click(screen.getByText("Alpha two"));
    expect(texts()).toEqual(["Alpha one", "Outside", "Alpha two"]);
  });

  it("adds a card from its button while another card is being edited", async () => {
    const { store, user } = setup();
    const add = (group: string) =>
      document.querySelector<HTMLElement>(`[data-group="${group}"] > button:last-child`) as HTMLElement;
    await user.dblClick(screen.getByText("Alpha one"));
    await user.keyboard("!");
    expect(fireEvent.mouseDown(add("Root/Card 1"))).toBe(false);
    await user.click(add("Root/Card 1"));
    expect(texts()).toEqual(["Alpha one!", "Alpha two", "[]"]);
    await user.click(add("Root/Card 1"));
    expect(texts()).toEqual(["Alpha one!", "Alpha two", "[]"]);
    expect(document.activeElement).toBe(editor());
    const parent = editor().closest<HTMLElement>("[data-card]")?.dataset.card ?? "";
    await user.click(add(parent));
    const child = editor().closest<HTMLElement>("[data-card]")?.dataset.card ?? "";
    expect(store.get(child)?.fields[TREE_PARENT_FIELD]).toBe(parent);
    expect(store.has(parent)).toBe(true);
  });

  it("removes a new card without text on Escape and goes back, but keeps one with text", async () => {
    const { store, user } = setup();
    await user.dblClick(screen.getByText("Alpha one"));
    await user.keyboard("{Meta>}{Enter}{/Meta}{Escape}");
    expect(texts()).toEqual(["Alpha one", "Alpha two"]);
    expect(store.size).toBe(3);
    expect(document.querySelector<HTMLElement>("[aria-current]")?.dataset.card).toBe("Root/Card 1a");
    await user.keyboard("{Meta>}{Enter}{/Meta}kept{Escape}");
    expect(texts()).toEqual(["Alpha one", "kept", "Alpha two"]);
  });

  it("does not remove an older card that is emptied", async () => {
    const { store, user } = setup();
    await user.dblClick(screen.getByText("Alpha two"));
    await user.clear(editor());
    await user.keyboard("{Escape}");
    expect(store.get("Root/Card 1b")?.fields.text).toBe("");
  });

  it("shows the shortcut where a card can be added below", async () => {
    const { user } = setup();
    await user.dblClick(screen.getByText("Alpha one"));
    const hints = [...document.querySelectorAll<HTMLElement>("[data-group] kbd")];
    expect(hints.map((hint) => hint.closest<HTMLElement>("[data-group]")?.dataset.group)).toEqual(["Root/Card 1"]);
    await user.hover(screen.getByRole("button", { name: "Add card after" }));
    expect((await screen.findByRole("tooltip")).textContent).toBe("Add card after⌘Enter");
  });
});

describe("Board: inside a note", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const setup = () => {
    const store = installFakeWiki();
    seedCard(store, "Root/Card 1", "Alpha", "Root", 1000);
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(900);
    const { container } = render(
      <main style={{ overflowY: "auto" }}>
        <Board rootTitle="Root" />
      </main>,
    );
    return container.querySelector<HTMLElement>("main > div");
  };

  it("fills the height the note gives it and does not repeat the note's title", () => {
    expect(setup()?.style.height).toBe("");
    expect(screen.queryByText("Root")).toBeNull();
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
    render(<Board rootTitle="Root" />);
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

  it("returns the focus to the card when a key ends the edit", async () => {
    const { user, board, texts } = await setup(true);
    await user.keyboard("!{Escape}");
    expect(document.activeElement).toBe(board);
    expect(texts()).toEqual(["Alpha!", "Beta", "Gamma"]);
  });

  it("deletes one card for one press, however long the key is held", async () => {
    const { board, texts } = await setup();
    fireEvent.keyDown(board, { key: "Backspace" });
    fireEvent.keyDown(board, { key: "Backspace", repeat: true });
    fireEvent.click(await screen.findByRole("button", { name: "Delete card" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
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

describe("Board: damaged trees", () => {
  beforeEach(() => stubLayout());

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("shows cards that are each other's parent, and a tree that is its own parent only once", () => {
    const store = installFakeWiki();
    seedCard(store, "Root", "the tree itself", "Root", 1);
    seedCard(store, "Root/Card 1", "Alpha", "Root/Card 2", 1000);
    seedCard(store, "Root/Card 2", "Beta", "Root/Card 1", 1000);
    render(<Board rootTitle="Root" />);
    const columns = [...document.querySelectorAll("[data-column]")].map((column) =>
      [...column.querySelectorAll<HTMLElement>("[data-card]")].map((card) => card.dataset.card),
    );
    expect(columns).toEqual([["Root/Card 1"], ["Root/Card 2"]]);
  });
});

describe("Board: deleting cards", () => {
  beforeEach(() => stubLayout());

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const setup = (hasTrash: boolean) => {
    const store = installFakeWiki();
    seedCard(store, "Root/Card 1", "Alpha", "Root", 1000);
    seedCard(store, "Root/Card 1a", "Alpha one", "Root/Card 1", 1000);
    seedCard(store, "Root/Card 2", "Beta", "Root", 2000);
    const trashed: string[] = [];
    const trashedText: unknown[] = [];
    const { $tw } = globalThis as unknown as { $tw: { wiki: object; rootWidget?: object } };
    Object.assign($tw.wiki, { isShadowTiddler: () => hasTrash });
    $tw.rootWidget = {
      invokeActionString: (_actions: string, _widget: unknown, _event: unknown, { card }: { card: string }) => {
        trashed.push(card);
        trashedText.push(store.get(card)?.fields.text);
        for (const title of [card, ...cardsOf($tw.wiki as TreeWiki, card)]) store.delete(title);
        const items = Object.fromEntries(trashed.map((title) => [title, { fields: { title }, trashedAt: "" }]));
        store.set(
          TRASH_STORE_TITLE,
          new FakeTiddler({ title: TRASH_STORE_TITLE, text: serializeStore({ version: 1, items }) }),
        );
      },
    };
    render(<Board rootTitle="Root" />);
    return { store, trashed, trashedText, user: userEvent.setup() };
  };
  const remove = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
    await user.click(screen.getByText(text));
    await user.click(screen.getByRole("button", { name: "Delete card" }));
  };

  it("moves a card and its nested cards to Trash in one action", async () => {
    const { store, trashed, user } = setup(true);
    await remove(user, "Alpha");
    expect(trashed).toEqual([]);
    await user.click(await screen.findByRole("button", { name: "Move to Trash" }));
    await waitFor(() => expect(trashed).toEqual(["Root/Card 1"]));
    expect(store.has("Root/Card 1a")).toBe(false);
    expect(store.has("Root/Card 2")).toBe(true);
  });

  it("counts and deletes the cards of a tree inside the card too", async () => {
    const { store, user } = setup(false);
    const deep = { title: "Deep", text: "deep", [TREE_ROOT_FIELD]: "Root/Card 2", [TREE_PARENT_FIELD]: "Root/Card 2" };
    store.set("Deep", new FakeTiddler(deep));
    await remove(user, "Beta");
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Delete this card and its 1 nested card?");
    await user.click(within(dialog).getByRole("button", { name: "Delete cards" }));
    await waitFor(() => expect([...store.keys()]).toEqual(["Root/Card 1", "Root/Card 1a"]));
  });

  it.each([true, false])(
    "counts no drafts, and leaves the draft of a card that moved away (Trash: %s)",
    async (trash) => {
      const { store, trashed, user } = setup(trash);
      const draft = (of: string, text: string) => {
        const title = `Draft of '${of}'`;
        seedCard(store, title, text, "Root/Card 1", 1000);
        store.set(title, new FakeTiddler(store.get(title), { "draft.of": of }));
      };
      seedCard(store, "Moved", "moved", "Root/Card 2", 1000);
      draft("Moved", "typed in the moved card");
      draft("Root/Card 1a", "typed in the nested card");
      await remove(user, "Alpha");
      const dialog = await screen.findByRole("alertdialog");
      expect(dialog.textContent).toMatch(/this card and its 1 nested card( to Trash)?\?/);
      await user.click(within(dialog).getByRole("button", { name: trash ? "Move to Trash" : "Delete cards" }));
      await waitFor(() => expect(store.has("Root/Card 1")).toBe(false));
      const left = [...store.keys()].filter((title) => title !== TRASH_STORE_TITLE);
      expect(left).toEqual(["Root/Card 2", "Moved", "Draft of 'Moved'"]);
      expect(trashed).not.toContain("Draft of 'Moved'");
    },
  );

  it("does not leave the focus on the delete button, where Enter would delete the next card", async () => {
    const { trashed, user } = setup(true);
    await user.click(screen.getByText("Alpha"));
    act(() => screen.getByRole("button", { name: "Delete card" }).focus());
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("button", { name: "Move to Trash" }));
    const board = screen.getByText("Beta").closest<HTMLElement>("[tabindex]");
    await waitFor(() => expect(document.activeElement).toBe(board));
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(document.activeElement).toBe(board);
    expect(trashed).toEqual(["Root/Card 1"]);
  });

  it("uses the cards as they are after the answer, not as they were before the question", async () => {
    const { store, trashed, user } = setup(true);
    await remove(user, "Alpha");
    const confirm = await screen.findByRole("button", { name: "Move to Trash" });
    seedCard(store, "Root/Card 1a", "Alpha one", "Root/Card 2", 1000);
    await user.click(confirm);
    await waitFor(() => expect(trashed).toEqual(["Root/Card 1"]));
    expect(store.has("Root/Card 1a")).toBe(true);
  });

  it("deletes nothing when the card is gone by the time of the answer", async () => {
    const { store, trashed, user } = setup(true);
    await remove(user, "Alpha");
    const confirm = await screen.findByRole("button", { name: "Move to Trash" });
    store.delete("Root/Card 1");
    await user.click(confirm);
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(trashed).toEqual([]);
    expect(store.has("Root/Card 1a")).toBe(true);
  });

  it("never gives a new card the title of one in Trash, which it would replace there", async () => {
    const { store, trashed, user } = setup(true);
    await remove(user, "Beta");
    expect(trashed).toEqual(["Root/Card 2"]);
    const before = new Set(store.keys());
    await user.click(screen.getAllByRole("button", { name: "+ Add card" })[0]);
    expect([...store.keys()].filter((title) => !before.has(title))).not.toContain("Root/Card 2");
  });

  it("shows a card restored without its parent in the first column until the parent is back", async () => {
    const store = installFakeWiki();
    seedCard(store, "Root/Card 1a", "Alpha one", "Root/Card 1", 1000);
    seedCard(store, "Root/Card 1b", "Alpha two", "Root/Card 1a", 1000);
    seedCard(store, "Root/Card 2", "Beta", "Root", 2000);
    const groups = () =>
      [...document.querySelectorAll<HTMLElement>("[data-group]")].map((group) => [
        group.dataset.group,
        ...[...group.querySelectorAll<HTMLElement>("[data-card]")].map((card) => card.firstElementChild?.textContent),
      ]);
    const { rerender } = render(<Board rootTitle="Root" />);
    expect(groups()).toEqual([
      ["Root", "Alpha one", "Beta"],
      ["Root/Card 1a", "Alpha two"],
    ]);
    expect(store.get("Root/Card 1a")?.fields[TREE_PARENT_FIELD]).toBe("Root/Card 1");
    seedCard(store, "Root/Card 1", "Alpha", "Root", 1000);
    rerender(<Board rootTitle="Root" />);
    expect(groups()).toEqual([
      ["Root", "Alpha", "Beta"],
      ["Root/Card 1", "Alpha one"],
      ["Root/Card 1a", "Alpha two"],
    ]);
  });

  it("moves the typed text to Trash when the card is deleted during the edit", async () => {
    const { trashed, trashedText, user } = setup(true);
    await user.dblClick(screen.getByText("Beta"));
    await user.keyboard(" typed");
    await user.click(screen.getByRole("button", { name: "Delete card" }));
    await waitFor(() => expect(trashed).toEqual(["Root/Card 2"]));
    expect(trashedText).toEqual(["Beta typed"]);
  });

  it("asks before it deletes a card without nested cards when the Trash plugin is off", async () => {
    const { store, user } = setup(false);
    await user.click(screen.getByText("Beta"));
    await user.keyboard("{Backspace}");
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Delete this card?");
    expect(dialog.textContent).toContain("cannot be undone");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(store.has("Root/Card 2")).toBe(true);
    screen.getByText("Beta").closest<HTMLElement>("[data-card]")?.focus();
    await user.keyboard("{Backspace}");
    await user.click(await screen.findByRole("button", { name: "Delete card" }));
    await waitFor(() => expect(store.has("Root/Card 2")).toBe(false));
    await waitFor(() => expect((document.activeElement as HTMLElement).dataset.card).toBe("Root/Card 1"));
  });

  it("deletes for good, and says so, when the Trash plugin is off", async () => {
    const { store, trashed, user } = setup(false);
    await remove(user, "Alpha");
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("cannot be undone");
    await user.click(within(dialog).getByRole("button", { name: "Delete cards" }));
    await waitFor(() => expect(store.has("Root/Card 1")).toBe(false));
    expect(trashed).toEqual([]);
    expect([...store.keys()]).toEqual(["Root/Card 2"]);
  });
});

/** A note as the wiki draws it: title, body editor and board in roots of their own, all drawn again on a rename. */
describe("Board: the first card of a tree that is being named", () => {
  const roots: Array<ReturnType<typeof render>> = [];
  afterEach(() => {
    cleanup();
    roots.length = 0;
    document.body.replaceChildren();
  });

  const openNote = ({ note = "Untitled", tree = "", body = false, redrawn = true, atOnce = false } = {}) => {
    const store = installFakeWiki();
    const { wiki } = (globalThis as unknown as { $tw: { wiki: Record<string, unknown> } }).$tw;
    Object.assign(wiki, {
      tiddlerExists: (title: string) => store.has(title),
      relinkTiddler: () => {},
      getTiddlersWithTag: () => [...store.keys()],
    });
    const draw = (title: string, shown: string, toBody = false) => {
      store.set(title, store.get(title) ?? new FakeTiddler({ title }));
      store.set(shown, store.get(shown) ?? new FakeTiddler({ title: shown }));
      const frame = document.body.appendChild(document.createElement("div"));
      frame.className = "tc-tiddler-frame";
      frame.dataset.tiddlerTitle = title;
      const [titleRoot, bodyRoot, boardRoot] = [0, 1, 2].map(() => frame.appendChild(document.createElement("div")));
      if (body) {
        bodyRoot.className = "ProseMirror";
        bodyRoot.tabIndex = 0;
      }
      const redraw = (oldTitle: string, newTitle: string, toBody: boolean) => {
        if (!redrawn) return;
        const swap = () => {
          if (!atOnce) roots.splice(0).forEach((root) => root.unmount());
          frame.remove();
          draw(newTitle, shown === oldTitle ? newTitle : shown, toBody);
        };
        if (atOnce) swap();
        else setTimeout(swap);
      };
      roots.push(render(<TitleEditor tiddlerTitle={title} onRenamed={redraw} />, { container: titleRoot }));
      if (body && toBody) bodyRoot.focus();
      roots.push(render(<Board rootTitle={shown} />, { container: boardRoot }));
    };
    draw(note, tree || note);
    return { store, user: userEvent.setup() };
  };
  const openNewTree = () => openNote();
  const bodyEditor = () => document.querySelector<HTMLElement>(".ProseMirror");
  const cardText = () => screen.getByRole("textbox", { name: "Card text" });
  const later = (ms = 50) => act(() => new Promise<void>((done) => setTimeout(done, ms)));
  const titleField = () => screen.getByRole("textbox", { name: "Title" });
  const firstCard = () => screen.getByRole("button", { name: "+ Add first card" });
  const cardsIn = (store: Map<string, FakeTiddler>, root: string) =>
    [...store.values()].filter((t) => t.fields[TREE_ROOT_FIELD] === root);

  it("adds one card with an open editor on one click while the title box still has the name", async () => {
    const { store, user } = openNewTree();
    await user.click(titleField());
    await user.keyboard("Book");
    await user.click(firstCard());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Card text" })));
    expect(cardsIn(store, "Book")).toHaveLength(1);
    expect(store.has("Untitled")).toBe(false);
  });

  it("leaves no card under the old name on a double-click while the title box has a new name", async () => {
    const { store } = openNewTree();
    const user = userEvent.setup({ delay: null });
    await user.click(titleField());
    await user.keyboard("Book");
    await user.dblClick(firstCard());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Card text" })));
    expect(cardsIn(store, "Book")).toHaveLength(1);
    expect(cardsIn(store, "Untitled")).toHaveLength(0);
  });

  it("adds one card on one click when the title box was not changed", async () => {
    const { store, user } = openNewTree();
    await user.click(titleField());
    await user.click(firstCard());
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Card text" }));
    expect(cardsIn(store, "Untitled")).toHaveLength(1);
  });

  for (const [name, typed] of [
    ["a new name", "Book"],
    ["no name", ""],
  ]) {
    it(`moves the focus to the first card button on Enter after ${name}`, async () => {
      const { store, user } = openNewTree();
      await user.click(titleField());
      await user.keyboard(`${typed}{Enter}`);
      await waitFor(() => expect(document.activeElement).toBe(firstCard()));
      expect(store.has(typed || "Untitled")).toBe(true);
      expect(cardsIn(store, typed || "Untitled")).toHaveLength(0);
    });
  }

  for (const [name, options, typed] of [
    ["a tree note with text, not renamed", { note: "Trip", body: true }, ""],
    ["a tree note with text, renamed", { note: "Trip", body: true }, " two"],
    ["a note that embeds a tree, not renamed", { note: "Plan", tree: "Trip", body: true }, ""],
    ["a note that embeds a tree, renamed", { note: "Plan", tree: "Trip", body: true }, " two"],
  ] as const) {
    it(`leaves the cursor in the body on Enter in ${name}`, async () => {
      const { user } = openNote(options);
      await user.click(titleField());
      await user.keyboard(`${typed}{Enter}`);
      await later();
      expect(document.activeElement).toBe(bodyEditor());
    });
  }

  for (const [name, options] of [
    ["later", {}],
    ["during the blur", { atOnce: true }],
    ["later, beside a body editor", { body: true }],
  ] as const) {
    it(`adds one card with an open editor when a note that embeds a tree is renamed and drawn ${name}`, async () => {
      const { store, user } = openNote({ note: "Plan", tree: "Trip", ...options });
      await user.click(titleField());
      await user.keyboard(" two");
      await user.click(firstCard());
      await later();
      expect(document.activeElement).toBe(cardText());
      expect(cardsIn(store, "Trip")).toHaveLength(1);
    });
  }

  for (const typed of ["", " two"]) {
    it(`does not jump to an embedded board on Enter in the title of its note, after typing "${typed}"`, async () => {
      const { user } = openNote({ note: "Plan", tree: "Trip" });
      await user.click(titleField());
      await user.keyboard(`${typed}{Enter}`);
      await later();
      expect(document.activeElement).toBe(document.body);
    });
  }

  it("adds one card on a double-click in a renamed note that embeds a tree", async () => {
    const { store } = openNote({ note: "Plan", tree: "Trip" });
    const user = userEvent.setup({ delay: null });
    await user.click(titleField());
    await user.keyboard(" two");
    await user.dblClick(firstCard());
    await later();
    expect(document.activeElement).toBe(cardText());
    expect(cardsIn(store, "Trip")).toHaveLength(1);
  });

  it("keeps the click from the editor's embed block around the board", async () => {
    const { user } = openNote({ note: "Plan", tree: "Trip", redrawn: false });
    const clicked = vi.fn();
    document.querySelector(".tc-tiddler-frame")?.addEventListener("click", clicked);
    await user.click(titleField());
    clicked.mockClear();
    await user.keyboard(" two");
    await user.click(firstCard());
    expect(clicked).not.toHaveBeenCalled();
  });

  it("adds one card when the new name of the note is taken", async () => {
    const { store, user } = openNote({ note: "Plan", tree: "Trip" });
    store.set("Taken", new FakeTiddler({ title: "Taken" }));
    await user.click(titleField());
    await user.clear(titleField());
    await user.keyboard("Taken");
    await user.click(firstCard());
    expect(document.activeElement).toBe(cardText());
    expect(cardsIn(store, "Trip")).toHaveLength(1);
  });

  for (const click of ["click", "dblClick"] as const) {
    it(`opens the card in the renamed tree on a ${click} in a note that keeps the old name`, async () => {
      const { store } = openNote({ note: "Trip" });
      const user = userEvent.setup({ delay: null });
      const frame = document.body.appendChild(document.createElement("div"));
      frame.className = "tc-tiddler-frame";
      frame.dataset.tiddlerTitle = "Plan";
      const embed = render(<Board rootTitle="Trip" />, { container: frame });
      await user.clear(titleField());
      await user.keyboard("Trip two");
      await user[click](within(frame).getByRole("button", { name: "+ Add first card" }));
      await later();
      expect(document.activeElement).toBe(cardText());
      await user.keyboard("typed");
      embed.unmount();
      act(() => (document.activeElement as HTMLElement).blur());
      expect(cardsIn(store, "Trip two").map((card) => card.fields.text)).toEqual(["typed"]);
      expect(cardsIn(store, "Trip")).toHaveLength(0);
    });
  }

  it("does not add the card in a board of the same tree in another frame, or in one opened much later", async () => {
    const { store, user } = openNote({ note: "Plan", tree: "Trip", redrawn: false });
    await user.click(titleField());
    await user.keyboard(" two");
    await user.click(firstCard());
    const openBoard = (note: string) => {
      const frame = document.body.appendChild(document.createElement("div"));
      frame.className = "tc-tiddler-frame";
      frame.dataset.tiddlerTitle = note;
      roots.push(render(<Board rootTitle="Trip" />, { container: frame.appendChild(document.createElement("div")) }));
    };
    openBoard("Other note");
    await later(2100);
    openBoard("Plan two");
    await later();
    expect(cardsIn(store, "Trip")).toHaveLength(0);
  });
});

describe("Board: typed text is safe", () => {
  beforeEach(() => stubLayout());

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const setup = () => {
    const store = installFakeWiki();
    seedCard(store, "Root/Card 1", "Alpha", "Root", 1000);
    seedCard(store, "Root/Card 2", "- eggs\n- flour", "Root", 2000);
    Object.assign(store.get("Root/Card 2")?.fields ?? {}, { type: "text/x-markdown" });
    const view = render(<Board rootTitle="Root" />);
    return { store, view, user: userEvent.setup() };
  };
  const type = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.dblClick(screen.getByText("Alpha"));
    await user.keyboard(" typed");
  };

  it("is saved after a pause in typing", async () => {
    const { store, user } = setup();
    await type(user);
    await waitFor(() => expect(store.get("Root/Card 1")?.fields.text).toBe("Alpha typed"), { timeout: 2000 });
    expect(screen.getByRole("textbox")).toBe(document.activeElement);
  });

  it.each([SAVE_NOW_EVENT, "pagehide"])("is saved at once on %s", async (name) => {
    const { store, user } = setup();
    await type(user);
    window.dispatchEvent(new Event(name));
    expect(store.get("Root/Card 1")?.fields.text).toBe("Alpha typed");
  });

  it("is saved when the board goes away", async () => {
    const { store, view, user } = setup();
    await type(user);
    view.unmount();
    expect(store.get("Root/Card 1")?.fields.text).toBe("Alpha typed");
  });

  it("leaves no card when a new card is emptied after a save", async () => {
    const { store, user } = setup();
    await user.click(screen.getByRole("button", { name: "+ Add card" }));
    await user.keyboard("x");
    window.dispatchEvent(new Event(SAVE_NOW_EVENT));
    await user.keyboard("{Backspace}{Escape}");
    expect([...store.keys()]).toEqual(["Root/Card 1", "Root/Card 2"]);
  });

  it("keeps the type of a Markdown card when it moves, and in the copy of a text changed elsewhere", async () => {
    const { store, user } = setup();
    const card = () => store.get("Root/Card 2")?.fields;
    await user.click(screen.getByText(/eggs/, { selector: "[data-card] *" }));
    await user.click(screen.getByRole("button", { name: "Move up" }));
    expect(card()).toMatchObject({ type: "text/x-markdown", text: "- eggs\n- flour" });
    await user.dblClick(screen.getByText(/eggs/, { selector: "[data-card] *" }));
    await user.keyboard("!");
    Object.assign(card() ?? {}, { text: "- milk" });
    await user.keyboard("{Escape}");
    const copy = [...store.values()].find((tiddler) => tiddler.fields.text === "- milk");
    expect(copy?.fields.type).toBe("text/x-markdown");
  });

  it("keeps the lines of a new card: a Markdown note with hard breaks, plain lines on the board", async () => {
    const { store, user } = setup();
    await user.click(screen.getByRole("button", { name: "+ Add card" }));
    await user.keyboard("C1{Enter}C2{Enter}C3{Escape}");
    const added = store.get("Root/Card 3")?.fields;
    expect(added).toMatchObject({ type: "text/x-markdown", text: "C1  \nC2  \nC3" });
    await user.dblClick(screen.getByText(/C1/, { selector: "[data-card] *" }));
    expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe("C1\nC2\nC3");
  });

  it("leaves a wikitext card as it is", async () => {
    const { store, user } = setup();
    const card = () => store.get("Root/Card 1")?.fields;
    Object.assign(card() ?? {}, { type: "text/vnd.tiddlywiki", text: "C1\nC2" });
    await user.dblClick(screen.getByText("Alpha"));
    await user.keyboard("{Escape}");
    expect(card()?.text).toBe("C1\nC2");
    await user.dblClick(screen.getByText(/C1/, { selector: "[data-card] *" }));
    await user.keyboard("{Enter}C3{Escape}");
    expect(card()).toMatchObject({ type: "text/vnd.tiddlywiki", text: "C1\nC2\nC3" });
  });
});

describe("Board: a card shows its note", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const setup = () => {
    const store = installFakeWiki();
    seedCard(store, "Root/Card 1", "Alpha", "Root", 1000);
    seedCard(store, "Root/Card 2", "See [[Other]]", "Root", 2000);
    render(<Board rootTitle="Root" />);
    return { store, user: userEvent.setup() };
  };
  const selected = () => document.querySelector<HTMLElement>('[data-card][aria-current="true"]')?.dataset.card;

  it("lets a link be followed by mouse or keyboard, while a click elsewhere selects and a double-click edits", async () => {
    const { user } = setup();
    await user.click(screen.getByText("Alpha"));
    const followed = vi.fn((event: Event) => event.preventDefault());
    const link = screen.getByRole("link", { name: "Other" });
    link.addEventListener("click", followed);
    await user.click(link);
    fireEvent.click(link);
    expect(followed).toHaveBeenCalledTimes(2);
    expect(selected()).toBe("Root/Card 1");
    await user.click(screen.getByText("See", { exact: false, selector: "[data-card] *" }));
    expect(selected()).toBe("Root/Card 2");
    await user.dblClick(screen.getByText("See", { exact: false, selector: "[data-card] *" }));
    expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe("See [[Other]]");
  });

  it("keeps keys pressed on something inside a card away from the board", async () => {
    const { store, user } = setup();
    await user.click(screen.getByText("Alpha"));
    screen.getByRole("link", { name: "Other" }).focus();
    await user.keyboard("{Backspace}{Delete}");
    expect(store.has("Root/Card 1")).toBe(true);
  });

  it("leaves a click, a double-click and keys to what a widget in a card draws as clickable", async () => {
    const opened = vi.fn();
    const store = installFakeWiki();
    Object.assign((globalThis as unknown as { $tw: { wiki: object } }).$tw.wiki, {
      makeTranscludeWidget: () => ({
        render: (parent: Element) => {
          const item = Object.assign(document.createElement("div"), { textContent: "Note", tabIndex: 0 });
          item.style.cursor = "grab";
          item.addEventListener("click", opened);
          parent.append("Heading", item);
        },
        refresh: () => false,
      }),
    });
    seedCard(store, "Root/Card 1", "board", "Root", 1000);
    render(<Board rootTitle="Root" />);
    const user = userEvent.setup();
    await user.click(screen.getByText("Note"));
    expect(opened).toHaveBeenCalledTimes(1);
    expect(selected()).toBeUndefined();
    await user.dblClick(screen.getByText("Note"));
    await user.keyboard("{Backspace}{Enter}");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(store.has("Root/Card 1")).toBe(true);
    await user.click(screen.getByText("Heading", { exact: false }));
    expect(selected()).toBe("Root/Card 1");
    await user.dblClick(screen.getByText("Heading", { exact: false }));
    expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe("board");
  });

  it.each([
    ["a text editor", { contenteditable: "true" }],
    ["an event catcher", { class: "tc-eventcatcher" }],
  ])("leaves a click and a double-click to %s in a card", async (_, attributes: Record<string, string>) => {
    const clicked = vi.fn();
    const store = installFakeWiki();
    Object.assign((globalThis as unknown as { $tw: { wiki: object } }).$tw.wiki, {
      makeTranscludeWidget: () => ({
        render: (parent: Element) => {
          const widget = document.createElement("div");
          for (const [name, value] of Object.entries(attributes)) widget.setAttribute(name, value);
          const word = Object.assign(document.createElement("span"), { textContent: "Word" });
          widget.addEventListener("click", clicked);
          widget.append(word);
          parent.append(widget);
        },
        refresh: () => false,
      }),
    });
    seedCard(store, "Root/Card 1", "widget", "Root", 1000);
    render(<Board rootTitle="Root" />);
    const user = userEvent.setup();
    await user.dblClick(screen.getByText("Word"));
    expect(clicked).toHaveBeenCalledTimes(2);
    expect(selected()).toBeUndefined();
    expect(screen.queryByRole("textbox", { name: "Card text" })).toBeNull();
  });

  it("still selects and takes keys as a board that is itself in a card", async () => {
    const store = installFakeWiki();
    seedCard(store, "Root/Card 1", "Alpha", "Root", 1000);
    render(
      <div data-card-view>
        <Board rootTitle="Root" />
      </div>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByText("Alpha"));
    expect(selected()).toBe("Root/Card 1");
    await user.keyboard("{Escape}");
    expect(selected()).toBeUndefined();
  });

  it("sizes the editor to its text, when it opens and while typing", async () => {
    vi.spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get").mockImplementation(function (
      this: HTMLTextAreaElement,
    ) {
      return 20 * this.value.split("\n").length;
    });
    const { user } = setup();
    await user.dblClick(screen.getByText("Alpha"));
    const editor = screen.getByRole<HTMLTextAreaElement>("textbox");
    expect(editor.style.height).toBe("20px");
    await user.keyboard("{Enter}two{Enter}three");
    expect(editor.style.height).toBe("60px");
  });
});

describe("shownAbove", () => {
  it("finds the same tree further up, such as in a card that embeds its own tree", () => {
    const outer = { treeRoot: "Root" };
    const card = { parentWidget: outer };
    expect(shownAbove({ parentWidget: card }, "Root")).toBe(true);
    expect(shownAbove({ parentWidget: card }, "Other")).toBe(false);
  });
});

describe("alignColumns", () => {
  it("moves only the board's own columns, not those of a board drawn in a card", () => {
    const board = document.createElement("div");
    board.innerHTML = `<div data-column><div data-card="A"><div data-board><div data-column></div></div></div></div>
      <div data-column><div data-card="B"></div></div>`;
    const moved: Element[] = [];
    board.querySelectorAll("[data-column]").forEach((column) => {
      column.scrollTo = () => void moved.push(column);
    });
    alignColumns(board, ["A", "B"], 1);
    expect(moved).toEqual([...board.children]);
  });
});

describe("Board: which cards belong to which", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    Reflect.deleteProperty(Element.prototype, "scrollTo");
  });

  const setup = () => {
    const store = installFakeWiki();
    seedCard(store, "Root/Card 1", "Saturday", "Root", 1000);
    seedCard(store, "Root/Card 2", "\nSunday\nby the sea", "Root", 2000);
    seedCard(store, "Root/Card 2a", "Ferry", "Root/Card 2", 1000);
    seedCard(store, "Root/Card 2b", "Walk", "Root/Card 2", 2000);
    render(<Board rootTitle="Root" />);
    return userEvent.setup();
  };
  const selected = () => document.querySelector<HTMLElement>('[data-card][aria-current="true"]')?.dataset.card;

  it("shows the number of child cards on a card that has them", () => {
    setup();
    const card = (title: string) => document.querySelector<HTMLElement>(`[data-card="${title}"]`) as HTMLElement;
    expect(within(card("Root/Card 2")).getByText("2 child cards")).toBeTruthy();
    expect(within(card("Root/Card 1")).queryByText(/child card/)).toBeNull();
    expect(within(card("Root/Card 2a")).queryByText(/child card/)).toBeNull();
  });

  it("names the parent above a child group, and selects it from there", async () => {
    const user = setup();
    const lines = screen.getAllByRole("button", { name: /^Parent card:/ });
    expect(lines.map((line) => line.textContent)).toEqual(["‹ Sunday"]);
    await user.click(lines[0]);
    expect(selected()).toBe("Root/Card 2");
    expect((document.activeElement as HTMLElement).dataset.card).toBe("Root/Card 2");
  });

  it("selects the parent from the keyboard, not the card clicked last", async () => {
    const user = setup();
    await user.click(screen.getByText("Walk"));
    screen.getByRole("button", { name: "Parent card: Sunday" }).focus();
    await user.keyboard("{Enter}");
    expect(selected()).toBe("Root/Card 2");
  });

  it("puts the selected column at the left of a small board, so the next one shows", async () => {
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(330);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return this.hasAttribute("data-column") ? new DOMRect(336, 0, 220, 500) : new DOMRect(0, 0, 330, 500);
    });
    const scrollTo = vi.fn();
    Object.defineProperty(Element.prototype, "scrollTo", {
      value: scrollTo,
      configurable: true,
    });
    const user = setup();
    await user.click(screen.getByText("Ferry"));
    expect(scrollTo.mock.calls.map(([options]) => options).filter((options) => "left" in options)).toEqual([
      { left: 316, behavior: "smooth" },
    ]);
  });
});

describe("Board: parents, orders and titles that are not on the board", () => {
  beforeEach(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    stubLayout();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const texts = () => [...document.querySelectorAll<HTMLElement>("[data-card]")].map((card) => card.textContent);

  it("keeps the parent in Trash of a card that is moved up or down", async () => {
    const store = installFakeWiki();
    seedCard(store, "Root/Card 1a", "Orphan", "Root/Card 1", 1000);
    seedCard(store, "Root/Card 2", "Beta", "Root", 2000);
    const { rerender } = render(<Board rootTitle="Root" />);
    const redraw = () => rerender(<Board rootTitle="Root" />);
    const user = userEvent.setup();
    await user.click(screen.getByText("Orphan"));
    await user.click(action("Move down"));
    redraw();
    expect(texts()).toEqual(["Beta", "Orphan"]);
    await user.click(action("Move up"));
    redraw();
    expect(texts()).toEqual(["Orphan", "Beta"]);
    expect(store.get("Root/Card 1a")?.fields[TREE_PARENT_FIELD]).toBe("Root/Card 1");
  });

  it("numbers the group again when two cards share an order, and changes nothing else in them", async () => {
    const store = installFakeWiki();
    seedCard(store, "Root/Card 1", "Alpha", "Root", 1000);
    seedCard(store, "Root/Card 2", "Beta", "Root/Gone", 2000);
    seedCard(store, "Root/Card 3", "Gamma", "Root", 2000);
    const { rerender } = render(<Board rootTitle="Root" />);
    const user = userEvent.setup();
    await user.click(screen.getByText("Beta"));
    await user.click(action("Move down"));
    rerender(<Board rootTitle="Root" />);
    expect(texts()).toEqual(["Alpha", "Gamma", "Beta"]);
    await user.click(screen.getByText("Gamma"));
    await user.click(action("Add card after"));
    await user.keyboard("New");
    await user.keyboard("{Escape}");
    expect(texts()).toEqual(["Alpha", "Gamma", "New", "Beta"]);
    expect(store.get("Root/Card 2")?.fields[TREE_PARENT_FIELD]).toBe("Root/Gone");
  });

  it("leaves drafts of cards off the board", () => {
    const store = installFakeWiki();
    seedCard(store, "Root/Card 1", "Alpha", "Root", 1000);
    seedCard(store, "Draft of 'Root/Card 1'", "Alpha", "Root", 1000);
    Object.assign(store.get("Draft of 'Root/Card 1'")!.fields, { "draft.of": "Root/Card 1" });
    render(<Board rootTitle="Root" />);
    expect(texts()).toEqual(["Alpha"]);
  });

  it("never gives a new card the title of a nested card, or of a second entry, in Trash", async () => {
    const store = installFakeWiki();
    const items = {
      "Root/Card 1": { fields: { title: "Root/Card 1" }, trashedAt: "", cards: [{ title: "Root/Card 2" }] },
      "Root/Card 1 (from trash)": { fields: { title: "Root/Card 3" }, trashedAt: "" },
    };
    store.set(TRASH_STORE_TITLE, new FakeTiddler({ text: serializeStore({ version: 1, items }) }));
    render(<Board rootTitle="Root" />);
    await userEvent.setup().click(screen.getByRole("button", { name: "+ Add first card" }));
    expect(document.querySelector<HTMLElement>("[data-card]")?.dataset.card).toBe("Root/Card 4");
  });

  it("writes the new orders between two cards that share one, and keeps the text, type and parent", async () => {
    const store = installFakeWiki();
    seedCard(store, "Root/Card 1", "Alpha", "Root", 1000);
    seedCard(store, "Root/Card 2", "- eggs", "Root/Gone", 1000);
    Object.assign(store.get("Root/Card 2")!.fields, { type: "text/x-markdown" });
    render(<Board rootTitle="Root" />);
    const user = userEvent.setup();
    await user.dblClick(screen.getByText("Alpha"));
    await user.keyboard(" typed");
    await user.keyboard("{Control>}{Enter}{/Control}");
    await user.keyboard("New{Escape}");
    expect(texts()).toEqual(["Alpha typed", "New", "- eggs"]);
    expect(store.get("Root/Card 2")?.fields).toMatchObject({
      [TREE_ORDER_FIELD]: "3000",
      [TREE_PARENT_FIELD]: "Root/Gone",
      type: "text/x-markdown",
      text: "- eggs",
    });
  });
});
