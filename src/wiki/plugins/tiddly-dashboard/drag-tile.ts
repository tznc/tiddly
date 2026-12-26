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

/** Runs `change`, then lets each of `tiles` slide from where it was to where it is now. */
const slide = (tiles: HTMLElement[], change: () => void) => {
  const from = tiles.map((tile) => tile.getBoundingClientRect());
  change();
  tiles.forEach((tile, index) => {
    tile.style.transition = tile.style.transform = "";
    const to = tile.getBoundingClientRect();
    const x = from[index].left - to.left;
    const y = from[index].top - to.top;
    if (!x && !y) return;
    tile.style.transform = `translate(${x}px, ${y}px)`;
    // Reading the layout here makes the offset above the start of the transition.
    tile.getBoundingClientRect();
    // Under reduced motion the duration is 0.
    tile.style.transition = "transform var(--dur-2) var(--ease-out)";
    tile.style.transform = "";
  });
};

/**
 * Moves `card` among its siblings while the pointer (mouse, pen or finger) is down, and calls `drop`
 * with its new position, or without one when the card did not move. Escape puts it back. The card
 * follows the pointer. The tiles move with CSS `order`, because moving the element itself would end
 * the pointer capture.
 */
export const dragTile = (card: HTMLElement, handle: HTMLElement, start: PointerEvent, drop: (to?: number) => void) => {
  const grid = card.parentElement as HTMLElement;
  const tiles = [...grid.children] as HTMLElement[];
  const others = tiles.filter((tile) => tile !== card);
  const scroller = scrollerOf(grid);
  let order = tiles;
  let over: Element | undefined;
  let { clientX: x, clientY: y } = start;
  const held = card.getBoundingClientRect();
  const grab = { x: x - held.left, y: y - held.top };

  const arrange = (next: HTMLElement[], sliding: HTMLElement[]) => {
    order = next;
    slide(sliding, () => {
      for (const tile of tiles) tile.style.order = String(next.indexOf(tile));
    });
  };
  // Offsets ignore transforms, so they give the card's slot. The grid's box follows each scroll.
  // The card stays inside the grid: past its edge it would add room to scroll into, without end.
  const follow = () => {
    const box = grid.getBoundingClientRect();
    const left = card.offsetLeft - grid.offsetLeft;
    const top = card.offsetTop - grid.offsetTop;
    const within = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
    const dx = within(x - grab.x - box.left - left, -left, grid.offsetWidth - card.offsetWidth - left);
    const dy = within(y - grab.y - box.top - top, -top, grid.offsetHeight - card.offsetHeight - top);
    card.style.transform = `translate(${dx}px, ${dy}px)`;
  };
  const makeRoom = () => {
    const under = document
      .elementsFromPoint(x, y)
      .find((element) => element.parentElement === grid && element !== card);
    // A tile that is still sliding is not yet where the pointer meets it.
    if (under?.getAnimations?.().length) return;
    // After a swap the same tile can still be under the pointer. Swapping again would make both jump.
    if (under && under !== over) {
      arrange(moveItem(order, order.indexOf(card), order.indexOf(under as HTMLElement)), others);
    }
    over = under;
  };
  const step = () => {
    // The dashboard was replaced, for example because another device changed it.
    if (!card.isConnected) return listening.abort();
    if (y < EDGE * 2) scroller.scrollBy(0, -8);
    else if (y > window.innerHeight - EDGE) scroller.scrollBy(0, 8);
    makeRoom();
    follow();
    frame = requestAnimationFrame(step);
  };
  const move = (event: PointerEvent) => ({ clientX: x, clientY: y } = event);
  const end = (dropped: boolean) => {
    cancelAnimationFrame(frame);
    delete card.dataset.dragging;
    if (dropped && card.isConnected) {
      for (const tile of others) for (const sliding of tile.getAnimations?.() ?? []) sliding.finish();
      makeRoom();
    }
    const to = order.indexOf(card);
    if (dropped && card.isConnected && to !== tiles.indexOf(card)) {
      card.style.transform = "";
      return drop(to);
    }
    arrange(tiles, tiles);
    drop();
  };

  const listening = followPointer(handle, start, move, end);
  card.dataset.dragging = "";
  card.style.transition = "";
  let frame = requestAnimationFrame(step);
};
