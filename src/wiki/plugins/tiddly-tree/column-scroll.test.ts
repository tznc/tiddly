import { describe, expect, it, vi } from "vitest";

import { alignColumns, cardTop, toolbarGoesBelow } from "./column-scroll";

describe("toolbarGoesBelow", () => {
  it("is true on a board too narrow or too short for a column of buttons", () => {
    expect(toolbarGoesBelow(1000, 500, 8, 24)).toBe(false);
    expect(toolbarGoesBelow(319, 500, 8, 24)).toBe(true);
    expect(toolbarGoesBelow(1000, 221, 8, 24)).toBe(true);
    expect(toolbarGoesBelow(1000, 222, 8, 24)).toBe(false);
    const touchButton = 44;
    expect(toolbarGoesBelow(1000, 300, 8, touchButton)).toBe(true);
  });
});

describe("alignColumns after a move", () => {
  it("scrolls the card's column at once so the card stays where it was", () => {
    const board = document.createElement("div");
    board.innerHTML = '<div data-column><div data-card="A"></div></div>';
    const column = board.firstElementChild as HTMLElement;
    const card = column.firstElementChild as HTMLElement;
    let scrollTop = 200;
    Object.defineProperty(column, "scrollTop", {
      get: () => scrollTop,
      set: (top: number) => {
        scrollTop = top;
      },
    });
    column.scrollTo = vi.fn();
    let offsetInColumnContent = 500;
    card.getBoundingClientRect = () => new DOMRect(0, offsetInColumnContent - scrollTop, 100, 40);

    const before = cardTop(board, "A");
    offsetInColumnContent = 454;
    alignColumns(board, ["A"], 0, before);

    expect(cardTop(board, "A")).toBe(before);
    expect(column.scrollTo).not.toHaveBeenCalled();
  });

  it("adds room above a column that cannot scroll up enough, and takes it back once it is out of view", () => {
    const board = document.createElement("div");
    board.innerHTML = '<div data-column><div data-spacer></div><div data-card="A"></div></div>';
    const column = board.firstElementChild as HTMLElement;
    const [spacer, card] = [...column.children] as HTMLElement[];
    let scrollTop = 0;
    Object.defineProperty(column, "scrollTop", {
      get: () => scrollTop,
      set: (top: number) => {
        scrollTop = Math.max(0, top);
      },
    });
    let offsetInColumnContent = 500;
    const added = () => parseFloat(spacer.style.marginTop) || 0;
    card.getBoundingClientRect = () => new DOMRect(0, offsetInColumnContent + added() - scrollTop, 100, 40);

    const before = cardTop(board, "A");
    offsetInColumnContent = 454;
    alignColumns(board, ["A"], 0, before);
    expect(cardTop(board, "A")).toBe(before);

    scrollTop = 100;
    const scrolled = cardTop(board, "A");
    alignColumns(board, ["A"], 0);
    expect(added()).toBe(0);
    expect(cardTop(board, "A")).toBe(scrolled);
  });
});
