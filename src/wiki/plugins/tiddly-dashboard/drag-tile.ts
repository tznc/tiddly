import { moveItem } from "./dashboard-core";

const EDGE = 64;

const scrollerOf = (element: HTMLElement): HTMLElement => {
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight) return node;
  }
  return document.documentElement;
};

/** Follows the pointer from `start` until it is up, or until a cancel or Escape. Returns a way to stop early. */
const followPointer = (
  handle: HTMLElement,
  start: PointerEvent,
  move: (event: PointerEvent) => void,
  end: (dropped: boolean) => void,
): AbortController => {
  const listening = new AbortController();
  const { signal } = listening;
  const finish = (event: Event) => {
    if (event instanceof KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.stopPropagation();
    }
    listening.abort();
    end(event.type === "pointerup");
  };
  handle.setPointerCapture(start.pointerId);
  handle.addEventListener("pointermove", move, { signal });
  handle.addEventListener("pointerup", finish, { signal });
  handle.addEventListener("pointercancel", finish, { signal });
  window.addEventListener("keydown", finish, { signal, capture: true });
  return listening;
};

/**
 * Gives `card` the one of `sizes` that is nearest to the pointer, and calls `drop` with the new size,
 * or without one when it did not change. Escape puts the old size back.
 */
export const dragEdge = (
  card: HTMLElement,
  edge: HTMLElement,
  start: PointerEvent,
  sizes: string[],
  drop: (size?: string) => void,
) => {
  const { gridTemplateColumns, columnGap } = getComputedStyle(card.parentElement as HTMLElement);
  const columns = gridTemplateColumns.split(" ");
  const gap = parseFloat(columnGap) || 0;
  const widthOf = (size: string) => {
    const span = size === "full" ? columns.length : size === "wide" ? 2 : 1;
    return span * (parseFloat(columns[0]) + gap) - gap;
  };
  const before = card.dataset.size ?? "";
  let size = before;
  const show = (next: string) => {
    size = next;
    if (next) card.dataset.size = next;
    else delete card.dataset.size;
  };
  const move = ({ clientX }: PointerEvent) => {
    const width = widthOf(before) + clientX - start.clientX;
    const distance = (candidate: string) => Math.abs(widthOf(candidate) - width);
    show(sizes.reduce((best, candidate) => (distance(candidate) < distance(best) ? candidate : best)));
  };
  card.dataset.resizing = "";
  followPointer(edge, start, move, (dropped) => {
    delete card.dataset.resizing;
    if (dropped && size !== before) return drop(size);
    show(before);
    drop();
  });
};

/**
 * Moves `card` among its siblings while the pointer (mouse, pen or finger) is down, and calls `drop`
 * with its new position, or without one when the card did not move. Escape puts it back. The tiles move with CSS `order`, because moving the
 * element itself would end the pointer capture.
 */
export const dragTile = (card: HTMLElement, handle: HTMLElement, start: PointerEvent, drop: (to?: number) => void) => {
  const grid = card.parentElement as HTMLElement;
  const tiles = [...grid.children] as HTMLElement[];
  const scroller = scrollerOf(grid);
  let order = tiles;
  let over: Element | undefined;
  let { clientX: x, clientY: y } = start;

  const arrange = (next: HTMLElement[]) => {
    order = next;
    for (const tile of tiles) tile.style.order = String(next.indexOf(tile));
  };
  const step = () => {
    // The dashboard was replaced, for example because another device changed it.
    if (!card.isConnected) return listening.abort();
    if (y < EDGE * 2) scroller.scrollBy(0, -8);
    else if (y > window.innerHeight - EDGE) scroller.scrollBy(0, 8);
    const under = document.elementsFromPoint(x, y).find((element) => element.parentElement === grid);
    // After a swap the same tile can still be under the pointer. Swapping again would make both jump.
    if (under && under !== over && under !== card) {
      arrange(moveItem(order, order.indexOf(card), order.indexOf(under as HTMLElement)));
    }
    over = under;
    frame = requestAnimationFrame(step);
  };
  const move = (event: PointerEvent) => ({ clientX: x, clientY: y } = event);
  const end = (dropped: boolean) => {
    cancelAnimationFrame(frame);
    delete card.dataset.dragging;
    const to = order.indexOf(card);
    if (dropped && card.isConnected && to !== tiles.indexOf(card)) return drop(to);
    arrange(tiles);
    drop();
  };

  const listening = followPointer(handle, start, move, end);
  card.dataset.dragging = "";
  let frame = requestAnimationFrame(step);
};
