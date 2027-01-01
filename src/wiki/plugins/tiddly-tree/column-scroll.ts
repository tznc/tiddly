import { useLayoutEffect, useRef, useState, type RefObject } from "react";

/** Room kept beside a column for the card toolbar, in px. */
const TOOLBAR_ROOM = 56;
/** A 260px card plus the toolbar. A narrower board has no room on either side of a card. */
export const MIN_BOARD_WIDTH = 320;
/** What a column of toolbar buttons needs besides the buttons: 4 separators, the border and 4px off each edge. */
const TOOLBAR_EXTRA = 30;
/** Below this, the selected column goes to the left, so the next one shows beside it. The parent line uses it too. */
const SMALL_BOARD_WIDTH = 560;
/** The board's left padding, in px. */
const BOARD_PADDING = 20;
const EDGE = 8;
/** The selected card stays above this part of the column, so there is room for its children below. */
const LOWEST_LINE = 0.6;

/** True when the board has no room for a column of `buttons` beside a card, so the toolbar is a row below it. */
export function toolbarGoesBelow(width: number, height: number, buttons: number, buttonSize: number): boolean {
  return width < MIN_BOARD_WIDTH || height < buttons * buttonSize + TOOLBAR_EXTRA;
}

const topOf = (column: Element, element: Element) =>
  element.getBoundingClientRect().top - column.getBoundingClientRect().top;

/** Room that a move added above a column's cards, in px. */
const roomAbove = (spacer: HTMLElement) => parseFloat(spacer.style.marginTop) || 0;

/** How far below the top of its column a card shows. */
export function cardTop(board: HTMLElement | null, title: string): number | undefined {
  const card = [...(board?.querySelectorAll<HTMLElement>("[data-card]") ?? [])].find((el) => el.dataset.card === title);
  const column = card?.closest("[data-column]");
  return card && column ? topOf(column, card) : undefined;
}

/**
 * Scrolls every column so its card in `lineUp` is level with the selected card. The selected card's own column
 * moves only when the card is out of view. With `keepTop`, the selected card instead stays that far down, so the
 * toolbar stays under the pointer after a move. `atOnce` scrolls without motion.
 */
export function alignColumns(
  board: HTMLElement,
  lineUp: readonly (string | undefined)[],
  selectedDepth: number,
  keepTop?: number,
  atOnce = false,
): void {
  const behavior = atOnce || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  // A board drawn inside a card has columns of its own.
  const columns = [...board.querySelectorAll<HTMLElement>(":scope > [data-column]")];
  const find = (column: HTMLElement, name: "card" | "group", title: string | undefined) =>
    [...column.querySelectorAll<HTMLElement>(`[data-${name}]`)].find((element) => element.dataset[name] === title);

  const own = columns[selectedDepth];
  const selected = own && find(own, "card", lineUp[selectedDepth]);
  if (!own || !selected) {
    // Starts past the spacer. A column that is already scrolled stays where the user left it.
    for (const column of columns.filter(({ scrollTop }) => scrollTop === 0)) {
      const spacer = column.querySelector<HTMLElement>("[data-spacer]")?.offsetHeight ?? 0;
      column.scrollTop = Math.max(0, spacer - EDGE);
    }
    return;
  }

  const top = topOf(own, selected);
  if (keepTop !== undefined) {
    // At once, not smoothly: a second click can follow before an animation ends.
    const to = own.scrollTop + top - keepTop;
    own.scrollTop = to;
    // A column at its start cannot scroll further up, so the rest becomes room above its cards.
    const spacer = own.querySelector<HTMLElement>("[data-spacer]");
    if (to < 0 && spacer) spacer.style.marginTop = `${roomAbove(spacer) - to}px`;
  } else {
    // Takes that room back, as far as nothing on screen moves.
    for (const column of columns) {
      const spacer = column.querySelector<HTMLElement>("[data-spacer]");
      const from = column.scrollTop;
      const back = spacer ? Math.min(roomAbove(spacer), from) : 0;
      if (!spacer || !back) continue;
      spacer.style.marginTop = `${roomAbove(spacer) - back}px`;
      column.scrollTop = from - back;
    }
  }
  // The line that names the parent stays in view above a child group. It takes no room on a wide board.
  const parentLine = board.querySelector<HTMLElement>("[data-parent-line]")?.offsetHeight ?? 0;
  const line = keepTop ?? Math.min(Math.max(top, EDGE + parentLine), own.clientHeight * LOWEST_LINE);
  columns.forEach((column, depth) => {
    if (column === own && keepTop !== undefined) return;
    const target =
      find(column, "card", lineUp[depth]) ??
      (depth === selectedDepth + 1 ? find(column, "group", lineUp[selectedDepth]) : undefined);
    if (!target) return;
    column.scrollTo?.({ top: column.scrollTop + topOf(column, target) - line, behavior });
  });

  const view = board.getBoundingClientRect();
  const { left, right } = own.getBoundingClientRect();
  const narrow = board.clientWidth < MIN_BOARD_WIDTH;
  const past = Math.max(0, right + TOOLBAR_ROOM - view.right);
  const before = Math.min(0, left - TOOLBAR_ROOM - view.left);
  const move =
    board.clientWidth < SMALL_BOARD_WIDTH ? left - view.left - (narrow ? EDGE : BOARD_PADDING) : past || before;
  board.scrollTo?.({ left: board.scrollLeft + move, behavior });
}

/** The height of the scrolling pane around the board. The columns line up again when it changes. */
export function usePaneHeight(): { rootRef: RefObject<HTMLDivElement>; height: number | undefined } {
  const rootRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();
  useLayoutEffect(() => {
    let pane = rootRef.current?.parentElement;
    while (pane && !/auto|scroll/.test(getComputedStyle(pane).overflowY)) pane = pane.parentElement;
    if (!pane) return;
    const scroller = pane;
    const measure = () => setHeight(scroller.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, []);
  return { rootRef, height };
}
