import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Kanban, type KanbanColumn } from "./kanban";

type Lists = Record<string, string[]>;

const onOpen = vi.fn();
const onMove = vi.fn();

function Board({ start, locked, sorted }: { start: Lists; locked?: string; sorted?: boolean }) {
  const [lists, setLists] = useState(start);
  const columns: KanbanColumn[] = Object.entries(lists).map(([name, cards]) => ({
    id: name,
    part: name.toLowerCase(),
    name,
    droppable: name !== locked,
    cards: cards.map((title) => ({
      id: title,
      name: title,
      content: (
        <>
          {title}{" "}
          <button aria-haspopup="menu" type="button">
            Menu {title}
          </button>
        </>
      ),
      onOpen: () => onOpen(title),
    })),
  }));
  return (
    <Kanban
      columns={columns}
      onMove={(card, column, index) => {
        onMove(card, column, index);
        setLists((current) => {
          const next = Object.fromEntries(
            Object.entries(current).map(([name, cards]) => [name, cards.filter((title) => title !== card)]),
          );
          next[column].splice(index, 0, card);
          return next;
        });
      }}
      sorted={sorted}
    />
  );
}

const cards = (column: string) =>
  within(screen.getByRole("region", { name: column }))
    .queryAllByRole("listitem")
    .map((card) => card.getAttribute("aria-label"));
const card = (name: string) => screen.getByRole("listitem", { name });

const layOutColumns100WideCards40High = () =>
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const columns = [...document.querySelectorAll("[data-kanban-column]")];
    const column = columns.indexOf(this.closest("[data-kanban-column]")!);
    if (column < 0) return new DOMRect(0, 0, 100 * columns.length, 500);
    const self = this.closest("[data-kanban-card]");
    if (!self) return new DOMRect(column * 100, 0, 100, 500);
    const row = [...columns[column].querySelectorAll("[data-kanban-card]")].indexOf(self);
    return new DOMRect(column * 100, 20 + row * 40, 100, 40);
  });

class FakePointerEvent extends MouseEvent {
  pointerType: string;
  isPrimary: boolean;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerType = init.pointerType ?? "mouse";
    this.isPrimary = init.isPrimary ?? true;
  }
}

const at = (clientX: number, clientY: number, pointerType = "mouse") => ({
  clientX,
  clientY,
  pointerType,
  pointerId: 1,
  isPrimary: true,
  button: 0,
});

beforeEach(() => {
  onOpen.mockClear();
  onMove.mockClear();
  vi.stubGlobal("PointerEvent", FakePointerEvent);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Kanban", () => {
  const start = { Todo: ["a", "b", "c"], Doing: ["d"], Done: [] };

  it("opens a card on a click or Enter, but not from a control on the card", async () => {
    const user = userEvent.setup();
    render(<Board start={start} />);
    await user.click(card("a"));
    card("b").focus();
    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("button", { name: "Menu c" }));
    expect(onOpen.mock.calls).toEqual([["a"], ["b"]]);
  });

  it("moves the focused card with Alt and the arrow keys, keeps focus on it and says where it went", async () => {
    const user = userEvent.setup();
    render(<Board start={start} />);
    card("a").focus();
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(cards("Todo")).toEqual(["b", "a", "c"]);
    await user.keyboard("{Alt>}{ArrowRight}{/Alt}");
    expect(cards("Doing")).toEqual(["d", "a"]);
    expect(document.activeElement).toBe(card("a"));
    expect(screen.getByRole("status").textContent).toBe("a moved to Doing, 2 of 2");
    await user.keyboard("{Alt>}{ArrowRight}{ArrowRight}{ArrowDown}{/Alt}");
    expect(cards("Done")).toEqual(["a"]);
    expect(onMove).toHaveBeenCalledTimes(3);
  });

  it("walks between cards with the arrow keys", async () => {
    const user = userEvent.setup();
    render(<Board start={start} />);
    card("b").focus();
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(card("c"));
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(card("d"));
    await user.keyboard("{ArrowLeft}{ArrowUp}");
    expect(document.activeElement).toBe(card("a"));
    expect(onMove).not.toHaveBeenCalled();
  });

  it("skips a column that takes no cards", async () => {
    const user = userEvent.setup();
    render(<Board locked="Doing" start={start} />);
    card("b").focus();
    await user.keyboard("{Alt>}{ArrowRight}{/Alt}");
    expect(cards("Done")).toEqual(["b"]);
  });

  it("leaves the order alone on a sorted board", async () => {
    const user = userEvent.setup();
    render(<Board sorted start={start} />);
    card("a").focus();
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(onMove).not.toHaveBeenCalled();
  });

  it("drags with the mouse to a place between two cards, without opening the card", () => {
    render(<Board start={start} />);
    layOutColumns100WideCards40High();
    fireEvent.pointerDown(card("d"), at(150, 30));
    fireEvent.pointerMove(window, at(140, 40));
    fireEvent.pointerMove(window, at(50, 75));
    fireEvent.pointerUp(window, at(50, 75));
    fireEvent.click(card("d"), { detail: 1 });
    expect(cards("Todo")).toEqual(["a", "d", "b", "c"]);
    expect(document.activeElement).toBe(card("d"));
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(card("a"));
    expect(onOpen).toHaveBeenCalledWith("a");
  });

  it("leaves a key press alone after a drop that no click followed", async () => {
    const user = userEvent.setup();
    render(<Board start={start} />);
    layOutColumns100WideCards40High();
    fireEvent.pointerDown(card("d"), at(150, 30));
    fireEvent.pointerMove(window, at(50, 75));
    fireEvent.pointerUp(window, at(50, 75));
    const menu = screen.getByRole("button", { name: "Menu a" });
    const pressed = vi.fn();
    menu.addEventListener("click", pressed);
    menu.focus();
    await user.keyboard("{Enter}");
    expect(pressed).toHaveBeenCalledTimes(1);
    // The next pointer click is not taken for the end of that drag either.
    fireEvent.click(card("a"), { detail: 1 });
    expect(onOpen).toHaveBeenCalledWith("a");
  });

  it("leaves focus elsewhere on a redraw after a drag that kept the card's focus", () => {
    const view = (
      <>
        <input aria-label="Elsewhere" />
        <Board start={start} />
      </>
    );
    const { rerender } = render(view);
    layOutColumns100WideCards40High();
    card("c").focus();
    fireEvent.pointerDown(card("c"), at(50, 110));
    fireEvent.pointerMove(window, at(50, 25));
    fireEvent.pointerUp(window, at(50, 25));
    expect(cards("Todo")).toEqual(["c", "a", "b"]);
    const input = screen.getByRole("textbox", { name: "Elsewhere" });
    input.focus();
    rerender(
      <>
        <input aria-label="Elsewhere" />
        <Board start={start} />
      </>,
    );
    expect(document.activeElement).toBe(input);
  });

  it("does not drag a card by its menu button, which a press opens", () => {
    render(<Board start={start} />);
    layOutColumns100WideCards40High();
    const menu = screen.getByRole("button", { name: "Menu a" });
    fireEvent.pointerDown(menu, at(90, 30));
    fireEvent.pointerMove(window, at(150, 80));
    fireEvent.pointerUp(window, at(150, 80));
    expect(onMove).not.toHaveBeenCalled();
  });

  it("drops into the nearest column from the gaps and from the space after the last one", () => {
    render(<Board start={start} />);
    const layout = layOutColumns100WideCards40High().getMockImplementation()!;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const rect = layout.call(this);
      return this.closest("[data-kanban-column]")
        ? new DOMRect(rect.x, rect.y, 88, rect.height)
        : new DOMRect(0, 0, 450, 500);
    });
    const drag = (x: number) => {
      fireEvent.pointerDown(card("a"), at(50, 30));
      fireEvent.pointerMove(window, at(x, 30));
      fireEvent.pointerUp(window, at(x, 30));
    };
    drag(430);
    expect(onMove).toHaveBeenLastCalledWith("a", "Done", 0);
    drag(191);
    expect(onMove).toHaveBeenLastCalledWith("a", "Doing", 0);
  });

  it("drops nothing after Escape, outside the board, or when the pointer hardly moved", () => {
    render(<Board start={start} />);
    layOutColumns100WideCards40High();
    const drag = (end: () => void, x = 250) => {
      fireEvent.pointerDown(card("a"), at(50, 30));
      fireEvent.pointerMove(window, at(x, 30));
      end();
      fireEvent.pointerUp(window, at(x, 30));
    };
    drag(() => fireEvent.keyDown(window, { key: "Escape" }));
    drag(() => {}, 900);
    drag(() => {}, 52);
    expect(onMove).not.toHaveBeenCalled();
  });

  it("drags by touch only after a hold, so a swipe still scrolls", () => {
    vi.useFakeTimers();
    render(<Board start={start} />);
    layOutColumns100WideCards40High();
    const touch = (hold: number) => {
      fireEvent.pointerDown(card("a"), at(50, 30, "touch"));
      act(() => vi.advanceTimersByTime(hold));
      fireEvent.pointerMove(window, at(250, 30, "touch"));
      const scrolls = fireEvent.touchMove(card("a"));
      fireEvent.pointerUp(window, at(250, 30, "touch"));
      return scrolls;
    };
    expect(touch(50)).toBe(true);
    expect(onMove).not.toHaveBeenCalled();
    expect(touch(400)).toBe(false);
    expect(onMove).toHaveBeenCalledWith("a", "Done", 0);
  });
});
