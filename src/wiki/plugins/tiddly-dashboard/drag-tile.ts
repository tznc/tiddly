import { HEIGHT_STEP, moveItem, tileHeight } from "./dashboard-core";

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

/** The width of a tile as its `size`, and its height in pixels. "" is the normal width, or as high as the content. */
export interface TileShape {
  size: string;
  height: string;
}

export const showShape = (card: HTMLElement, { size, height }: TileShape) => {
  if (size) card.dataset.size = size;
  else delete card.dataset.size;
  const pixels = parseFloat(height);
  if (pixels > 0) card.dataset.height = "";
  else delete card.dataset.height;
  card.style.height = pixels > 0 ? `${pixels}px` : "";
};

/**
 * Gives `card` the one of `sizes` and the height that are nearest to the pointer, and calls `drop` with them,
 * or without them when nothing changed. Escape puts the old shape back.
 */
export const dragCorner = (
  card: HTMLElement,
  corner: HTMLElement,
  start: PointerEvent,
  { before, sizes }: { before: TileShape; sizes: string[] },
  drop: (shape?: TileShape) => void,
) => {
  const { gridTemplateColumns, columnGap } = getComputedStyle(card.parentElement as HTMLElement);
  const columns = gridTemplateColumns.split(" ");
  const gap = parseFloat(columnGap) || 0;
  const widthOf = (size: string) => {
    const span = size === "full" ? columns.length : size === "wide" ? 2 : 1;
    return span * (parseFloat(columns[0]) + gap) - gap;
  };
  const heightBefore = card.offsetHeight;
  let shape = before;
  const move = ({ clientX, clientY }: PointerEvent) => {
    const width = widthOf(before.size) + clientX - start.clientX;
    const distance = (size: string) => Math.abs(widthOf(size) - width);
    const down = clientY - start.clientY;
    shape = {
      size: sizes.reduce((best, size) => (distance(size) < distance(best) ? size : best), before.size),
      // A sideways drag is never quite level. It must not fix the height.
      height: Math.abs(down) < HEIGHT_STEP / 2 ? before.height : String(tileHeight(heightBefore + down)),
    };
    showShape(card, shape);
  };
  card.dataset.resizing = "";
  followPointer(corner, start, move, (dropped) => {
    delete card.dataset.resizing;
    if (dropped && (shape.size !== before.size || shape.height !== before.height)) return drop(shape);
    showShape(card, before);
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
