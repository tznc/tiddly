import { cleanup, render, screen, within } from "@testing-library/react";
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
          {title} <button type="button">Menu {title}</button>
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

beforeEach(() => {
  onOpen.mockClear();
  onMove.mockClear();
});
afterEach(() => {
  cleanup();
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
});
