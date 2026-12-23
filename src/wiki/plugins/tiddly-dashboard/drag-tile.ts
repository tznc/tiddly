import { moveItem } from "./dashboard-core";

const EDGE = 64;

const scrollerOf = (element: HTMLElement): HTMLElement => {
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight) return node;
  }
  return document.documentElement;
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
  const end = (event: Event) => {
    if (event instanceof KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.stopPropagation();
    }
    cancelAnimationFrame(frame);
    listening.abort();
    delete card.dataset.dragging;
    const to = order.indexOf(card);
    if (event.type === "pointerup" && card.isConnected && to !== tiles.indexOf(card)) return drop(to);
    arrange(tiles);
    drop();
  };

  const listening = new AbortController();
  const { signal } = listening;
  handle.setPointerCapture(start.pointerId);
  handle.addEventListener("pointermove", move, { signal });
  handle.addEventListener("pointerup", end, { signal });
  handle.addEventListener("pointercancel", end, { signal });
  window.addEventListener("keydown", end, { signal, capture: true });
  card.dataset.dragging = "";
  let frame = requestAnimationFrame(step);
};
