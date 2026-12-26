import { useLayoutEffect, useRef, useState, type RefObject } from "react";

/** Room kept beside a column for the card toolbar, in px. */
const TOOLBAR_ROOM = 56;
/** A 260px card plus the toolbar. A narrower board has no room on either side of a card. */
export const MIN_BOARD_WIDTH = 320;
/** Below this, the selected column goes to the left, so the next one shows beside it. The parent line uses it too. */
const SMALL_BOARD_WIDTH = 560;
/** The board's left padding, in px. */
const BOARD_PADDING = 20;
const EDGE = 8;
/** The selected card stays above this part of the column, so there is room for its children below. */
const LOWEST_LINE = 0.6;
/** Room for the page around the board, in px. */
const PANE_MARGIN = 96;
const MIN_HEIGHT = 320;

/**
 * Scrolls every column so its card in `lineUp` is level with the selected card. The selected card's own column
 * moves only when the card is out of view.
 */
export function alignColumns(board: HTMLElement, lineUp: readonly (string | undefined)[], selectedDepth: number): void {
  const behavior = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  const columns = [...board.querySelectorAll<HTMLElement>("[data-column]")];
  const topOf = (column: HTMLElement, element: Element) =>
    element.getBoundingClientRect().top - column.getBoundingClientRect().top;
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
  // The line that names the parent stays in view above a child group. It takes no room on a wide board.
  const parentLine = board.querySelector<HTMLElement>("[data-parent-line]")?.offsetHeight ?? 0;
  const line = Math.min(Math.max(top, EDGE + parentLine), own.clientHeight * LOWEST_LINE);
  columns.forEach((column, depth) => {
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

/** Height for the board: the scrolling pane it is in, so the columns scroll and not the page. */
export function usePaneHeight(): { rootRef: RefObject<HTMLDivElement>; height: number | undefined } {
  const rootRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();
  useLayoutEffect(() => {
    let pane = rootRef.current?.parentElement;
    while (pane && !/auto|scroll/.test(getComputedStyle(pane).overflowY)) pane = pane.parentElement;
    if (!pane) return;
    const scroller = pane;
    const measure = () => setHeight(Math.max(MIN_HEIGHT, scroller.clientHeight - PANE_MARGIN));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, []);
  return { rootRef, height };
}
