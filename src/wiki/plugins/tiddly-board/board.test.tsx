import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { installConfirmDialog } from "../components/confirm-dialog";
import { BoardView, type BoardWiki } from "./board";
import { BOARD_TAG } from "./board-core";

const require = createRequire(import.meta.url);
type Fields = Record<string, unknown>;
type Tw = {
  boot: { argv: string[]; boot(done: () => void): void };
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: BoardWiki & {
    addTiddler(fields: unknown): void;
    deleteTiddler(title: string): void;
  };
};

let tw: Tw;
const navigate = vi.fn();
installConfirmDialog();
const text = () => String(tw.wiki.getTiddler("Plan")?.fields.text);
const add = (fields: Fields) => act(async () => tw.wiki.addTiddler(fields));

const START = "! Todo\n* [[Buy paint]]\n* [[Call Ana]]\n\n! Doing\n\n! Done\n* [[Gone]]\n";

const open = async (source = START) => {
  tw.wiki.addTiddler({ title: "Plan", tags: BOARD_TAG, text: source });
  render(
    <BoardView
      Tiddler={tw.Tiddler}
      navigate={navigate}
      renderText={(element, value) => element.append(value)}
      title="Plan"
      wiki={tw.wiki}
    />,
  );
  await act(async () => {});
  return userEvent.setup();
};
const column = (name: string) => within(screen.getByRole("region", { name }));
const cards = (name: string) =>
  column(name)
    .queryAllByRole("listitem")
    .map((card) => card.getAttribute("aria-label"));
const pick = async (user: ReturnType<typeof userEvent.setup>, menu: string, item: string) => {
  await user.click(screen.getByRole("button", { name: menu }));
  await user.click(await screen.findByRole("menuitem", { name: item }));
};

const focused = () => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent;

beforeEach(async () => {
  vi.stubGlobal("window", undefined);
  tw = require("tiddlywiki").TiddlyWiki() as Tw;
  tw.boot.argv = ["--version"];
  await new Promise<void>((resolve) => tw.boot.boot(resolve));
  vi.unstubAllGlobals();
  for (const title of ["Buy paint", "Call Ana", "Order wood"]) tw.wiki.addTiddler({ title, text: `About ${title}` });
  navigate.mockClear();
});
afterEach(() => cleanup());

describe("BoardView", () => {
  it.each([
    ["a missing note", undefined, "There is no note called “Plan”."],
    ["a drawing", { type: "application/vnd.excalidraw+json", text: "{}" }, "This note is not a board."],
    ["a picture", { type: "image/png", text: "iVBORw0KGgo=" }, "This note is not a board."],
  ])("offers no controls for %s, and follows it", async (_name, fields, message) => {
    if (fields) tw.wiki.addTiddler({ title: "Plan", ...fields });
    const source = tw.wiki.getTiddler("Plan");
    render(<BoardView Tiddler={tw.Tiddler} navigate={navigate} renderText={() => {}} title="Plan" wiki={tw.wiki} />);
    expect(screen.getByText(message)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(tw.wiki.getTiddler("Plan")).toBe(source);
    await add({ title: "Plan", text: "" });
    expect(await screen.findByRole("button", { name: "Add column" })).toBeTruthy();
    await act(async () => tw.wiki.deleteTiddler("Plan"));
    expect(await screen.findByText("There is no note called “Plan”.")).toBeTruthy();
  });

  it.each(["text/vnd.tiddlywiki", "text/x-markdown"])("adds a column to an empty %s note", async (type) => {
    tw.wiki.addTiddler({ title: "Plan", type, text: "" });
    render(<BoardView Tiddler={tw.Tiddler} navigate={navigate} renderText={() => {}} title="Plan" wiki={tw.wiki} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Add column" }));
    await user.type(screen.getByRole("textbox", { name: "Column name" }), "Todo{Enter}");
    expect(await screen.findByRole("region", { name: "Todo" })).toBeTruthy();
  });

  it("shows the board's columns, opens a card's note and marks a missing one", async () => {
    const user = await open(`Read me first.\n\n${START}`);
    expect(screen.getByText("Read me first.")).toBeTruthy();
    expect(cards("Todo")).toEqual(["Buy paint", "Call Ana"]);
    await user.click(screen.getByText("Call Ana"));
    expect(navigate).toHaveBeenCalledWith("Call Ana");
    expect(column("Todo").queryByText("No note yet")).toBeNull();
    expect(column("Done").getByText("No note yet")).toBeTruthy();
    await add({ title: "Gone", tags: BOARD_TAG });
    await waitFor(() => expect(column("Done").queryByText("No note yet")).toBeNull());
    expect(column("Done").getByText("Board")).toBeTruthy();
  });

  it("moves a card by its menu and undoes it, without touching the note", async () => {
    const user = await open();
    const note = tw.wiki.getTiddler("Call Ana");
    await pick(user, "Card actions for Call Ana", "Move to Doing");
    await waitFor(() => expect(cards("Doing")).toEqual(["Call Ana"]));
    await waitFor(() => expect(focused()).toBe("Call Ana"));
    expect(text()).toBe("! Todo\n* [[Buy paint]]\n\n! Doing\n* [[Call Ana]]\n\n! Done\n* [[Gone]]\n");
    expect(tw.wiki.getTiddler("Plan")?.fields.modified).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(text()).toBe(START);
    expect(tw.wiki.getTiddler("Call Ana")).toBe(note);
  });

  it("removes a card but keeps the note, and Ctrl+Z brings the card back", async () => {
    const user = await open();
    await pick(user, "Card actions for Buy paint", "Remove from board");
    await waitFor(() => expect(cards("Todo")).toEqual(["Call Ana"]));
    expect(tw.wiki.getTiddler("Buy paint")).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Undo"));
    await user.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(cards("Todo")).toEqual(["Buy paint", "Call Ana"]));
  });

  it("does not undo over a change that someone else made since", async () => {
    const user = await open();
    await pick(user, "Card actions for Call Ana", "Move to Doing");
    const undo = await screen.findByRole("button", { name: "Undo" });
    await add({
      ...tw.wiki.getTiddler("Plan")!.fields,
      text: `${text()}* [[Theirs]]\n`,
    });
    await waitFor(() => expect((undo as HTMLButtonElement).disabled).toBe(true));
    expect(text()).toContain("Theirs");
  });

  it("adds an existing note, or creates one from a new title", async () => {
    const user = await open();
    await user.click(column("Doing").getByRole("button", { name: "Add card" }));
    const input = column("Doing").getByRole("combobox");
    await user.type(input, "ORDER");
    expect(
      column("Doing")
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Order wood", "Create “ORDER”"]);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(cards("Doing")).toEqual(["Order wood"]));
    await user.type(input, "Sand  the door{Enter}");
    await waitFor(() => expect(cards("Doing")).toEqual(["Order wood", "Sand the door"]));
    expect(tw.wiki.getTiddler("Sand the door")?.fields.created).toBeTruthy();
    expect(tw.wiki.getTiddler("Order wood")?.fields.text).toBe("About Order wood");
    await user.type(input, "buy paint{Enter}");
    expect(await column("Doing").findByText("“Buy paint” is already on this board.")).toBeTruthy();
    expect(cards("Doing")).toHaveLength(2);
    await user.clear(input);
    await user.type(input, "plan");
    expect(column("Doing").getByText("A board cannot be a card on itself.")).toBeTruthy();
    await user.keyboard("{Enter}{Escape}");
    await waitFor(() => expect(focused()).toBe("Add card"));
    expect(cards("Doing")).toHaveLength(2);
  });

  it("undoes a new card together with its note, unless the note is in use by then", async () => {
    const user = await open();
    const addNew = async (title: string) => {
      await user.click(column("Doing").getByRole("button", { name: "Add card" }));
      await user.type(column("Doing").getByRole("combobox"), `${title}{Enter}{Escape}`);
      await waitFor(() => expect(cards("Doing")).toEqual([title]));
    };
    const undo = async () => {
      await user.click(screen.getByRole("button", { name: "Undo" }));
      await waitFor(() => expect(cards("Doing")).toEqual([]));
    };
    await addNew("Unused");
    await undo();
    expect(tw.wiki.tiddlerExists("Unused")).toBe(false);
    await addNew("Written");
    await add({ ...tw.wiki.getTiddler("Written")!.fields, text: "Words" });
    await undo();
    expect(tw.wiki.tiddlerExists("Written")).toBe(true);
    await addNew("Linked");
    await add({ title: "Other", text: "[[Linked]]" });
    await undo();
    expect(tw.wiki.tiddlerExists("Linked")).toBe(true);
    await addNew("Being edited");
    await add({
      title: "Draft of 'Being edited'",
      "draft.of": "Being edited",
      "draft.title": "Being edited",
    });
    await undo();
    expect(tw.wiki.tiddlerExists("Being edited")).toBe(true);
  });

  it("adds, renames and reorders columns", async () => {
    const user = await open("");
    for (const name of ["Todo", "Done"]) {
      await user.click(screen.getByRole("button", { name: "Add column" }));
      await user.type(screen.getByRole("textbox", { name: "Column name" }), `${name}{Enter}`);
      await screen.findByRole("region", { name });
      await waitFor(() => expect(focused()).toBe(`Column actions for ${name}`));
    }
    await user.click(screen.getByRole("button", { name: "Add column" }));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(focused()).toBe("Add column"));
    await pick(user, "Column actions for Done", "Rename");
    const input = await screen.findByRole("textbox", { name: "Column name" });
    await user.clear(input);
    await user.type(input, "Finished{Enter}");
    await screen.findByRole("region", { name: "Finished" });
    await waitFor(() => expect(focused()).toBe("Column actions for Finished"));
    await pick(user, "Column actions for Finished", "Move left");
    await waitFor(() => expect(text()).toBe("! Finished\n\n! Todo\n"));
  });

  it("deletes an empty column at once, asks first when it has cards, and keeps the notes", async () => {
    const user = await open();
    await pick(user, "Column actions for Doing", "Delete column");
    await waitFor(() => expect(screen.queryByRole("region", { name: "Doing" })).toBeNull());
    await pick(user, "Column actions for Todo", "Delete column");
    const dialog = within(await screen.findByRole("alertdialog", { name: "Delete “Todo”?" }));
    expect(text()).toContain("! Todo");
    await user.click(dialog.getByRole("button", { name: "Delete column" }));
    await waitFor(() => expect(text()).toBe("! Done\n* [[Gone]]\n"));
    expect(tw.wiki.getTiddler("Buy paint")).toBeTruthy();
  });

  it("says before deleting a column that its own text goes too", async () => {
    const user = await open("! Todo\nOne at a time.\n* [[Buy paint]]\n\n! Later\nIdeas.\n");
    const warning = async (name: string) => {
      await pick(user, `Column actions for ${name}`, "Delete column");
      const dialog = await screen.findByRole("alertdialog");
      const said = within(dialog).getByText(/deleted/).textContent;
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(focused()).toBe(`Column actions for ${name}`));
      return said;
    };
    expect(await warning("Later")).toBe("The text in this column is deleted.");
    expect(await warning("Todo")).toBe(
      "Its card leaves the board. The note stays in your wiki. The text in this column is deleted.",
    );
  });

  it("says before deleting a column that the text written on its cards goes too", async () => {
    const user = await open(
      "! Todo\n* [[Buy paint]] before Friday\n\n! Doing\n* [[Call Ana]]\n** about the fence\n* [[Gone]]\n",
    );
    for (const [name, said] of [
      ["Todo", "Its card leaves the board. The note stays in your wiki. Text written under its card is deleted."],
      ["Doing", "Its cards leave the board. The notes stay in your wiki. Text written under its cards is deleted."],
    ]) {
      await pick(user, `Column actions for ${name}`, "Delete column");
      const dialog = within(await screen.findByRole("alertdialog"));
      expect(dialog.getByText(/deleted/).textContent).toBe(said);
      await user.click(dialog.getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    }
  });

  const field = () => screen.getByRole("textbox", { name: "Column name" }) as HTMLInputElement;

  it.each([{ isComposing: true }, { keyCode: 229 }])("leaves Enter and Escape to an input method: %o", async (ime) => {
    const user = await open();
    await user.click(screen.getByRole("button", { name: "Add column" }));
    await user.type(field(), "にほ");
    fireEvent.keyDown(field(), { key: "Enter", ...ime });
    fireEvent.keyDown(field(), { key: "Escape", ...ime });
    expect(field().value).toBe("にほ");
    expect(text()).toBe(START);
    await user.keyboard("ん{Enter}");
    await screen.findByRole("region", { name: "にほん" });
  });

  it("refuses the name of another column, says why and keeps what was typed", async () => {
    const user = await open();
    const said = "Another column is already called “Done”.";
    await pick(user, "Column actions for Todo", "Rename");
    await user.clear(field());
    await user.type(field(), " Done {Enter}");
    expect(screen.getByRole("alert").textContent).toBe(said);
    expect(field().getAttribute("aria-invalid")).toBe("true");
    await user.tab();
    expect(field().value).toBe(" Done ");
    expect(text()).toBe(START);
    await user.type(field(), "!");
    expect(screen.queryByRole("alert")).toBeNull();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Add column" }));
    await user.type(field(), "Done{Enter}");
    expect(screen.getByRole("alert").textContent).toBe(said);
    expect(text()).toBe(START);
  });

  it("moves a card to either of two same-named columns, and lets one keep its name", async () => {
    const errors = vi.spyOn(console, "error");
    const source = "! Todo\n* [[Buy paint]]\n\n! Done\n\n! Done\n";
    const user = await open(source);
    for (const [at, moved] of [
      [0, "! Todo\n\n! Done\n* [[Buy paint]]\n\n! Done\n"],
      [1, "! Todo\n\n! Done\n\n! Done\n* [[Buy paint]]\n"],
    ] as const) {
      await user.click(screen.getByRole("button", { name: "Card actions for Buy paint" }));
      await user.click((await screen.findAllByRole("menuitem", { name: "Move to Done" }))[at]);
      await waitFor(() => expect(text()).toBe(moved));
      await user.click(screen.getByRole("button", { name: "Undo" }));
      expect(text()).toBe(source);
    }
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
    await user.click(screen.getAllByRole("button", { name: "Column actions for Done" })[0]);
    await user.click(await screen.findByRole("menuitem", { name: "Rename" }));
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  const TWICE = "! A\n* [[Plain note]] one\n\n! B\n* [[Plain note]] two\n";
  const twice = (first: string, second: string) => `! A\n${first}\n! B\n${second}`;
  const one = "* [[Plain note]] one\n";
  const two = "* [[Plain note]] two\n";
  const copy = (name: string, at = 0) => column(name).getAllByRole("listitem")[at];
  const holdsFocus = (note: string) =>
    waitFor(() => {
      expect(document.activeElement?.getAttribute("role")).toBe("listitem");
      expect(document.activeElement?.textContent).toContain(note);
    });

  it("keeps the focus on the card that Alt and the arrows move, when a note is listed twice", async () => {
    const user = await open(TWICE);
    copy("B").focus();
    for (const [key, moved] of [
      ["ArrowLeft", twice(`${two}${one}`, "")],
      ["ArrowDown", twice(`${one}${two}`, "")],
      ["ArrowUp", twice(`${two}${one}`, "")],
      ["ArrowRight", twice(one, two)],
    ]) {
      await user.keyboard(`{Alt>}{${key}}{/Alt}`);
      await waitFor(() => expect(text().trimEnd()).toBe(moved.trimEnd()));
      await holdsFocus("two");
    }
  });

  it("keeps the focus on the card moved from its menu, when a note is listed twice", async () => {
    const user = await open(TWICE);
    await user.click(within(copy("A")).getByRole("button", { name: "Card actions for Plain note" }));
    await user.click(await screen.findByRole("menuitem", { name: "Move to B" }));
    await waitFor(() => expect(cards("B")).toHaveLength(2));
    await holdsFocus("one");
  });

  const mouseDrag = async (card: Element, from: number[], to: number[]) => {
    vi.stubGlobal(
      "PointerEvent",
      class extends MouseEvent {
        pointerType = "mouse";
        isPrimary = true;
      },
    );
    const rects = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const at = [...document.querySelectorAll("[data-kanban-column]")].indexOf(this.closest("[data-kanban-column]")!);
      return at < 0 ? new DOMRect(0, 0, 200, 500) : new DOMRect(at * 100, 0, 100, 40);
    });
    fireEvent.pointerDown(card, { clientX: from[0], clientY: from[1], button: 0 });
    fireEvent.pointerMove(window, { clientX: to[0], clientY: to[1] });
    await act(async () => void fireEvent.pointerUp(window, { clientX: to[0], clientY: to[1] }));
    rects.mockRestore();
    vi.unstubAllGlobals();
  };

  it("keeps the focus on the dragged card, when a note is listed twice", async () => {
    await open(TWICE);
    await mouseDrag(copy("B"), [150, 10], [50, 5]);
    expect(cards("A")).toHaveLength(2);
    await holdsFocus("two");
  });

  const said = () => screen.getByRole("status").textContent;

  it("says what a menu move, a removal, a column change and an undo did", async () => {
    const user = await open();
    const undo = () => user.click(screen.getByRole("button", { name: "Undo" }));
    await pick(user, "Card actions for Call Ana", "Move to Doing");
    expect(said()).toBe("Call Ana moved to Doing, 1 of 1");
    await waitFor(() => expect(focused()).toBe("Call Ana"));
    await undo();
    expect(said()).toBe("Change undone");
    await pick(user, "Card actions for Buy paint", "Remove from board");
    await waitFor(() => expect(said()).toBe("Buy paint removed from the board"));
    await pick(user, "Column actions for Todo", "Move right");
    await waitFor(() => expect(said()).toBe("Column Todo moved to 2 of 3"));
    await pick(user, "Column actions for Todo", "Move left");
    await waitFor(() => expect(said()).toBe("Column Todo moved to 1 of 3"));
    await pick(user, "Column actions for Doing", "Delete column");
    await waitFor(() => expect(said()).toBe("Column Doing deleted"));
    await pick(user, "Column actions for Done", "Delete column");
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "Delete column" }));
    await waitFor(() => expect(said()).toBe("Column Done deleted"));
  });

  it("says the same thing again when it happens again", async () => {
    const user = await open();
    await pick(user, "Card actions for Call Ana", "Move to Doing");
    await pick(user, "Card actions for Buy paint", "Move to Doing");
    const undo = screen.getByRole("button", { name: "Undo" });
    await user.click(undo);
    const first = screen.getByText("Change undone");
    await user.click(undo);
    expect(said()).toBe("Change undone");
    expect(screen.getByText("Change undone")).not.toBe(first);
  });

  it("says nothing when nothing changed", async () => {
    const user = await open();
    await mouseDrag(column("Todo").getByRole("listitem", { name: "Buy paint" }), [50, 30], [50, 15]);
    await user.keyboard("{Control>}z{/Control}");
    await pick(user, "Column actions for Todo", "Delete column");
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(focused()).toBe("Column actions for Todo"));
    expect(text()).toBe(START);
    expect(said()).toBe("");
  });

  it("walks a menu with the arrow keys, with the destructive entry set apart at the end", async () => {
    const user = await open();
    screen.getByRole("button", { name: "Column actions for Doing" }).focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(focused()).toBe("Rename"));
    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}");
    expect(focused()).toBe("Move right");
    await user.keyboard("{ArrowDown}");
    const last = document.activeElement!;
    expect(last.textContent).toBe("Delete column");
    expect(last.className).toContain("text-destructive");
    expect(last.previousElementSibling?.getAttribute("role")).toBe("separator");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(focused()).toBe("Column actions for Doing"));
  });

  it("keeps the focus on the moved column's menu, where Ctrl+Z works at once", async () => {
    const user = await open();
    await pick(user, "Column actions for Doing", "Move left");
    await waitFor(() => expect(focused()).toBe("Column actions for Doing"));
    expect(text().startsWith("! Doing")).toBe(true);
    await user.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(text()).toBe(START));
  });

  it.each(["", START])("opens a column at once, with its name to type and its menu off, on %j", async (source) => {
    const user = await open(source);
    await user.click(screen.getByRole("button", { name: "Add column" }));
    const opened = within(screen.getByRole("region", { name: "New column" }));
    expect(document.activeElement).toBe(opened.getByRole("textbox", { name: "Column name" }));
    expect((opened.getByRole("button", { name: "Column actions" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText(/^No columns yet/)).toBeNull();
    expect(text()).toBe(source);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: "New column" })).toBeNull();
    expect(text()).toBe(source);
    await user.click(screen.getByRole("button", { name: "Add column" }));
    await user.type(field(), "Later");
    await user.click(screen.getByRole("button", { name: "Add column" }));
    expect(screen.getByRole("region", { name: "Later" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "New column" })).toBeTruthy();
  });

  it("leaves a menu open that was opened right after a column moved", async () => {
    const user = await open();
    const frames: FrameRequestCallback[] = [];
    const later = vi.spyOn(window, "requestAnimationFrame").mockImplementation((run) => frames.push(run));
    await pick(user, "Column actions for Todo", "Move right");
    await user.click(screen.getByRole("button", { name: "Column actions for Todo" }));
    expect(frames.length).toBeGreaterThan(0);
    act(() => frames.forEach((run) => run(0)));
    later.mockRestore();
    expect(await screen.findByRole("menuitem", { name: "Move left" })).toBeTruthy();
  });

  it.each([
    [false, "smooth"],
    [true, "instant"],
  ])("scrolls to a new column, with reduced motion %s: %s", async (reduced, behavior) => {
    const user = await open();
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    vi.stubGlobal("matchMedia", () => ({ matches: reduced }));
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    try {
      await user.click(screen.getByRole("button", { name: "Add column" }));
      expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ behavior }));
      expect(document.activeElement).toBe(field());
      expect(focus.mock.calls[focus.mock.contexts.indexOf(field())]).toEqual([{ preventScroll: true }]);
      scroll.mockClear();
      await user.type(field(), "L");
      expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ behavior: "instant" }));
    } finally {
      focus.mockRestore();
      vi.unstubAllGlobals();
      Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    }
  });

  it("says what to do on a board without columns", async () => {
    const user = await open("");
    const line = "No columns yet. Add a column, then add notes to it as cards.";
    expect(screen.getByText(line)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add column" }));
    await user.type(field(), "Todo{Enter}");
    await waitFor(() => expect(screen.queryByText(line)).toBeNull());
  });

  it("opens a menu on a finger tap, not when the finger only goes down to scroll", async () => {
    const user = await open();
    const trigger = screen.getByRole("button", {
      name: "Card actions for Call Ana",
    });
    await user.pointer({ keys: "[TouchA>]", target: trigger });
    expect(screen.queryByRole("menu")).toBeNull();
    await user.pointer({ keys: "[/TouchA]" });
    expect(await screen.findByRole("menu")).toBeTruthy();
    await user.pointer({ keys: "[TouchA]", target: trigger });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await user.pointer({ keys: "[MouseLeft>]", target: trigger });
    expect(await screen.findByRole("menu")).toBeTruthy();
    await user.pointer({ keys: "[/MouseLeft]" });
    expect(screen.getByRole("menu")).toBeTruthy();
  });

  const openField = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    await user.click(column(name).getByRole("button", { name: "Add card" }));
    return column(name).getByRole("combobox");
  };
  const selected = (name: string) =>
    column(name)
      .queryAllByRole("option")
      .find((option) => option.getAttribute("aria-selected") === "true")?.textContent;

  it.each(["東京\u3000メモ", "two  spaces"])("finds a note by its own title and adds that note: %j", async (title) => {
    tw.wiki.addTiddler({ title, text: "" });
    const user = await open();
    const input = await openField(user, "Doing");
    fireEvent.change(input, { target: { value: title } });
    expect(column("Doing").getAllByRole("option")).toHaveLength(1);
    expect(selected("Doing")).toBe(title);
    await user.type(input, "{Enter}");
    expect(text()).toContain(`[[${title}]]`);
  });

  it("ranks first the title that is exactly what was typed, a double space too", async () => {
    for (const title of ["two spaces", "two  spaces"]) tw.wiki.addTiddler({ title, text: "" });
    const user = await open();
    const input = await openField(user, "Doing");
    for (const title of ["two spaces", "two  spaces"]) {
      fireEvent.change(input, { target: { value: title } });
      expect(selected("Doing")).toBe(title);
    }
  });

  it("does not offer a board as its own card, whatever its spacing", async () => {
    tw.wiki.addTiddler({ title: "My  Board", tags: BOARD_TAG, text: START });
    render(
      <BoardView Tiddler={tw.Tiddler} navigate={navigate} renderText={() => {}} title="My  Board" wiki={tw.wiki} />,
    );
    await act(async () => {});
    const user = userEvent.setup();
    await user.type(await openField(user, "Doing"), "my board");
    expect(column("Doing").queryAllByRole("option")).toEqual([]);
    expect(column("Doing").getByRole("alert").textContent).toBe("A board cannot be a card on itself.");
  });

  it("preselects a note that starts with the typed text, else the Create row", async () => {
    tw.wiki.addTiddler({ title: "Travel plan", text: "" });
    const user = await open();
    const input = await openField(user, "Doing");
    await user.type(input, "wood");
    expect(selected("Doing")).toBe("Create “wood”");
    await user.clear(input);
    await user.type(input, "order");
    expect(selected("Doing")).toBe("Order wood");
    await user.clear(input);
    await user.type(input, "plan{Enter}");
    expect(selected("Doing")).toBeUndefined();
    expect(input.getAttribute("aria-activedescendant")).toBeNull();
    expect(cards("Doing")).toEqual([]);
    await user.keyboard("{ArrowUp}");
    expect(selected("Doing")).toBe("Travel plan");
    await user.clear(input);
    await user.type(input, "wood{Enter}");
    await waitFor(() => expect(cards("Doing")).toEqual(["wood"]));
  });

  it("prefers the title typed exactly over one that differs in case", async () => {
    tw.wiki.addTiddler({ title: "Paint", text: "" });
    tw.wiki.addTiddler({ title: "paint", text: "" });
    const user = await open();
    await user.type(await openField(user, "Doing"), "paint{Enter}");
    await waitFor(() => expect(cards("Doing")).toEqual(["paint"]));
  });

  it("leaves notes on the board out before it cuts the suggestions to six", async () => {
    const names = [1, 2, 3, 4, 5, 6, 7, 8].map((number) => `Item ${number}`);
    for (const title of names) tw.wiki.addTiddler({ title, text: "" });
    const user = await open("! Todo\n* [[Item 1]]\n\n! Doing\n* [[Item 2]]\n");
    await user.type(await openField(user, "Doing"), "item");
    expect(
      column("Doing")
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual([...names.slice(2), "Create “item”"]);
  });

  it.each([
    ["  buy   PAINT ", "Buy paint"],
    ["gone", "Gone"],
  ])("says at once that %j is on the board, and Enter adds nothing", async (typed, title) => {
    const user = await open();
    const input = await openField(user, "Doing");
    await user.type(input, typed);
    const said = `“${title}” is already on this board.`;
    expect(column("Doing").getByRole("alert").textContent).toBe(said);
    expect(column("Doing").queryAllByRole("option")).toEqual([]);
    await user.keyboard("{Enter}");
    expect(column("Doing").getByRole("alert").textContent).toBe(said);
    expect((input as HTMLInputElement).value).toBe(typed);
    expect(text()).toBe(START);
  });

  it("still suggests a note that only contains the typed text", async () => {
    tw.wiki.addTiddler({ title: "Buy paint brush", text: "" });
    const user = await open();
    await user.type(await openField(user, "Doing"), "buy paint");
    expect(
      column("Doing")
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Buy paint brush"]);
    expect(selected("Doing")).toBeUndefined();
  });

  it("adds a note that differs only in case from a card, when its title is typed", async () => {
    tw.wiki.addTiddler({ title: "buy paint", text: "" });
    const user = await open();
    const input = await openField(user, "Doing");
    await user.type(input, "buy paint");
    expect(column("Doing").queryByRole("alert")).toBeNull();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(cards("Doing")).toEqual(["buy paint"]));
  });

  it("keeps a note that differs only in case from a card within reach", async () => {
    tw.wiki.addTiddler({ title: "buy paint", text: "" });
    const user = await open();
    const input = await openField(user, "Doing");
    for (const typed of ["Buy paint", "BUY PAINT"]) {
      fireEvent.change(input, { target: { value: typed } });
      expect(column("Doing").getByRole("alert").textContent).toBe("“Buy paint” is already on this board.");
      expect(selected("Doing")).toBeUndefined();
    }
    await user.click(column("Doing").getByRole("option", { name: "buy paint" }));
    await waitFor(() => expect(cards("Doing")).toEqual(["buy paint"]));
  });

  it("does not create a card that reads like one put on the board meanwhile", async () => {
    const user = await open();
    const input = await openField(user, "Doing");
    await user.type(input, "sand");
    const changed = `${START}* [[Sand]]\n`;
    tw.wiki.addTiddler({ title: "Plan", tags: BOARD_TAG, text: changed });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(await column("Doing").findByText("“Sand” is already on this board.")).toBeTruthy();
    expect(text()).toBe(changed);
    expect(tw.wiki.tiddlerExists("sand")).toBe(false);
  });

  it("scrolls a new card into view without animation and says that it was added", async () => {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    const user = await open();
    const input = await openField(user, "Doing");
    await user.type(input, "Sand{Enter}");
    await waitFor(() => expect(scrolled).toHaveBeenCalled());
    expect(scrolled.mock.contexts[0]).toBe(column("Doing").getByRole("listitem", { name: "Sand" }));
    expect(scrolled.mock.calls[0][0]).toEqual({ behavior: "instant", block: "nearest", inline: "nearest" });
    expect(column("Doing").getByRole("status").textContent).toBe("“Sand” added.");
    expect(document.activeElement).toBe(input);
    await user.type(input, "x");
    expect(column("Doing").getByRole("status").textContent).toBe("");
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  });

  it.each([{ isComposing: true }, { keyCode: 229 }])("Add card leaves keys to an input method: %o", async (ime) => {
    const user = await open();
    const input = await openField(user, "Doing");
    await user.type(input, "にほ");
    fireEvent.keyDown(input, { key: "Enter", ...ime });
    fireEvent.keyDown(input, { key: "Escape", ...ime });
    expect(column("Doing").getByRole("combobox")).toBe(input);
    expect((input as HTMLInputElement).value).toBe("にほ");
    expect(text()).toBe(START);
  });

  it("makes the row under a moving mouse the one that Enter adds", async () => {
    const user = await open();
    const input = await openField(user, "Doing");
    await user.type(input, "o");
    const [first, second] = column("Doing").getAllByRole("option");
    expect(selected("Doing")).toBe(first.textContent);
    fireEvent.mouseOver(second);
    fireEvent.mouseEnter(second);
    expect(selected("Doing")).toBe(first.textContent);
    await user.hover(second);
    expect(selected("Doing")).toBe(second.textContent);
    expect(input.getAttribute("aria-activedescendant")).toBe(second.id);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(cards("Doing")).toEqual(["o"]));
  });

  it("does not scroll the suggestions under the mouse, but does for the arrow keys", async () => {
    for (const title of ["Row 1", "Row 2", "Row 3"]) tw.wiki.addTiddler({ title, text: "" });
    const user = await open();
    await user.type(await openField(user, "Doing"), "row");
    const list = column("Doing").getByRole("listbox");
    Object.defineProperties(list, { clientHeight: { value: 50 }, scrollTop: { value: 0, writable: true } });
    const rows = column("Doing").getAllByRole("option");
    rows.forEach((row, index) => {
      Object.defineProperties(row, { offsetHeight: { value: 30 }, offsetTop: { value: index * 30 } });
    });
    await user.hover(rows[1]);
    expect(selected("Doing")).toBe("Row 2");
    expect(list.scrollTop).toBe(0);
    await user.keyboard("{ArrowDown}");
    expect(selected("Doing")).toBe("Row 3");
    expect(list.scrollTop).toBe(40);
  });

  const trash = (value: unknown) =>
    add({
      title: "$:/TiddlyTrash",
      type: "application/json",
      text: typeof value === "string" ? value : JSON.stringify(value),
    });
  const item = (title: string) => ({ fields: { title, text: "old" }, trashedAt: "2026-01-01" });

  it("marks a card whose note is in Trash, and follows the Trash", async () => {
    await open();
    const done = column("Done");
    expect(done.getByText("No note yet")).toBeTruthy();
    await trash({ version: 1, items: { Gone: item("Gone") } });
    await waitFor(() => expect(done.getByText("In Trash")).toBeTruthy());
    expect(done.queryByText("No note yet")).toBeNull();
    await add({ title: "Gone" });
    await waitFor(() => expect(done.queryByText("In Trash")).toBeNull());
    await act(async () => tw.wiki.deleteTiddler("Gone"));
    await waitFor(() => expect(done.getByText("In Trash")).toBeTruthy());
    await trash({ version: 1, items: {} });
    await waitFor(() => expect(done.getByText("No note yet")).toBeTruthy());
  });

  it("refuses to add a title that is in Trash, also one kept under another key or as a tree card", async () => {
    const user = await open();
    await trash({
      version: 1,
      items: {
        "Sand (from trash)": item("Sand"),
        Tree: { ...item("Tree"), cards: [{ title: "Leaf" }] },
      },
    });
    const input = await openField(user, "Doing");
    for (const title of ["Sand", "Leaf"]) {
      await user.clear(input);
      await user.type(input, `${title}{Enter}`);
      expect(column("Doing").getByRole("alert").textContent).toBe(`“${title}” is in Trash. Restore it first.`);
      expect(tw.wiki.tiddlerExists(title)).toBe(false);
    }
    expect(text()).toBe(START);
    await add({ title: "Sand" });
    await user.clear(input);
    await user.type(input, "Sand{Enter}");
    await waitFor(() => expect(cards("Doing")).toEqual(["Sand"]));
  });

  it("refuses a title that differs only in case from one in Trash, and names that one", async () => {
    const user = await open();
    await trash({ version: 1, items: { Gamma: item("Gamma") } });
    await user.type(await openField(user, "Doing"), "gamma{Enter}");
    expect(column("Doing").getByRole("alert").textContent).toBe("“Gamma” is in Trash. Restore it first.");
    expect(tw.wiki.tiddlerExists("gamma")).toBe(false);
    expect(text()).toBe(START);
  });

  it("refuses a title that differs only in spacing from one in Trash, and names that one", async () => {
    const user = await open();
    await trash({ version: 1, items: { x: item("Two  spaces") } });
    await user.type(await openField(user, "Doing"), "two spaces{Enter}");
    expect(column("Doing").getByRole("alert").textContent).toBe("“Two  spaces” is in Trash. Restore it first.");
    expect(tw.wiki.tiddlerExists("two spaces")).toBe(false);
    expect(text()).toBe(START);
  });

  it.each([
    "{",
    "[]",
    '{"version":1,"items":{"Gone":null}}',
    '{"version":1,"items":{"Gone":{}}}',
    '{"version":1,"items":{"x":{"fields":{"title":"y"},"cards":{}}}}',
  ])("takes damaged Trash data for no trashed note: %s", async (data) => {
    await trash(data);
    await open();
    expect(column("Done").getByText("No note yet")).toBeTruthy();
  });

  it("ignores Trash while its plugin is off", async () => {
    await trash({ version: 1, items: { Gone: item("Gone") } });
    tw.wiki.addTiddler({ title: "$:/config/Plugins/Disabled/$:/plugins/tiddly-app-trash", text: "yes" });
    const user = await open();
    expect(column("Done").getByText("No note yet")).toBeTruthy();
    await user.type(await openField(user, "Doing"), "Gone{Enter}");
    expect(column("Doing").getByRole("alert").textContent).toBe("“Gone” is already on this board.");
  });
});
