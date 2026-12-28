import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";

import { CARD, cardId, type Drop } from "./card-elements";

const COLUMN = "[data-kanban-column]";
const LIST = "[data-kanban-list]";
/** Touch: how long a finger rests on a card before it drags instead of scrolls. */
const HOLD_MS = 250;
const MOVE_PX = 5;
const EDGE_PX = 48;
const SCROLL_PX = 12;

/** The column nearest to a point, so a drop between columns or on "Add column" counts too. */
const columnAt = (root: Element, x: number): Element | null => {
  const board = root.getBoundingClientRect();
  if (x < board.left || x > board.right) return null;
  const distance = (column: Element) => {
    const rect = column.getBoundingClientRect();
    return Math.max(rect.left - x, x - rect.right, 0);
  };
  // A plugin's own column takes no cards, so a drop on it must not land in its neighbour.
  const [nearest] = [...root.querySelectorAll(`${COLUMN}, :scope > [data-tiddly-anchor] > *`)].sort(
    (a, b) => distance(a) - distance(b),
  );
  return nearest?.matches(COLUMN) ? nearest : null;
};

/** The place under a point, or null outside the board and over a column that takes no cards. */
const dropAt = (root: Element, dragged: string, x: number, y: number): Drop | null => {
  const board = root.getBoundingClientRect();
  if (y < board.top - EDGE_PX || y > board.bottom + EDGE_PX) return null;
  const column = columnAt(root, x);
  if (!column || column.getAttribute("data-kanban-droppable") !== "true") return null;
  const above = [...column.querySelectorAll(CARD)].filter((card) => {
    const rect = card.getBoundingClientRect();
    return cardId(card) !== dragged && rect.top + rect.height / 2 < y;
  });
  return { column: column.getAttribute("data-kanban-column")!, index: above.length };
};

const edgeSpeed = (at: number, start: number, end: number) =>
  at < start + EDGE_PX ? -SCROLL_PX : at > end - EDGE_PX ? SCROLL_PX : 0;

/** Scrolls the board, the column and the page while a card is held near their edges. */
const scrollEdges = (root: HTMLElement, x: number, y: number) => {
  const board = root.getBoundingClientRect();
  root.scrollLeft += edgeSpeed(x, board.left, board.right);
  const column = columnAt(root, x)?.querySelector(LIST);
  if (column) {
    const list = column.getBoundingClientRect();
    column.scrollTop += edgeSpeed(y, list.top, list.bottom);
  }
  const page = root.closest("main");
  if (page) {
    const rect = page.getBoundingClientRect();
    page.scrollTop += edgeSpeed(y, rect.top, rect.bottom);
  }
};

/**
 * Dragging cards with pointer events, which cover mouse and touch alike. HTML5 drag and drop
 * has no touch support. `takeClick` says whether a click only ended a drag.
 */
export function useCardDrag(root: RefObject<HTMLElement | null>, onDrop: (card: string, drop: Drop) => void) {
  const [drag, setDrag] = useState<{ card: string; drop: Drop | null } | null>(null);
  const cancelDrag = useRef<(() => void) | null>(null);
  const skipClick = useRef(false);
  const holding = useRef(false);
  const latestDrop = useRef(onDrop);
  latestDrop.current = onDrop;

  useEffect(() => {
    const board = root.current;
    // React adds touch listeners as passive, which cannot stop the page from scrolling.
    const stop = (event: Event) => holding.current && event.preventDefault();
    board?.addEventListener("touchmove", stop, { passive: false });
    return () => {
      board?.removeEventListener("touchmove", stop);
      cancelDrag.current?.();
    };
  }, [root]);

  const onPointerDown = (event: ReactPointerEvent) => {
    skipClick.current = false;
    const target = event.target as Element;
    const card = target.closest<HTMLElement>(CARD);
    if (!card || !root.current?.contains(card) || event.button !== 0 || !event.isPrimary) return;
    // A press on a menu button opens the menu, and the release can pick an entry.
    if (target.closest("input, textarea, select, [aria-haspopup]")) return;
    cancelDrag.current?.();

    const board = root.current;
    const id = cardId(card);
    const touch = event.pointerType !== "mouse";
    const from = { x: event.clientX, y: event.clientY };
    let point = from;
    let ghost: HTMLElement | null = null;
    let drop: Drop | null = null;
    let frame = 0;
    const box = card.getBoundingClientRect();

    const update = () => {
      if (!ghost) return;
      ghost.style.transform = `translate(${point.x - from.x}px, ${point.y - from.y}px)`;
      const next = dropAt(board, id, point.x, point.y);
      if (next?.column === drop?.column && next?.index === drop?.index) return;
      drop = next;
      setDrag({ card: id, drop });
    };
    const start = () => {
      holding.current = touch;
      ghost = card.cloneNode(true) as HTMLElement;
      ghost.setAttribute("aria-hidden", "true");
      ghost.removeAttribute("data-kanban-card");
      Object.assign(ghost.style, {
        position: "fixed",
        left: `${box.left}px`,
        top: `${box.top}px`,
        width: `${box.width}px`,
        zIndex: "1000",
        pointerEvents: "none",
      });
      document.body.append(ghost);
      setDrag({ card: id, drop });
      update();
      const tick = () => {
        scrollEdges(board, point.x, point.y);
        update();
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    };
    const hold = touch ? setTimeout(start, HOLD_MS) : undefined;
    const finish = () => {
      clearTimeout(hold);
      cancelAnimationFrame(frame);
      holding.current = false;
      if (ghost) {
        ghost.remove();
        skipClick.current = true;
        setDrag(null);
      }
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", finish);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("contextmenu", onContextMenu, true);
      cancelDrag.current = null;
    };
    const onPointerMove = (next: PointerEvent) => {
      point = { x: next.clientX, y: next.clientY };
      if (!ghost && Math.hypot(point.x - from.x, point.y - from.y) > MOVE_PX) {
        if (touch) return finish();
        start();
      }
      update();
    };
    const onPointerUp = () => {
      const target = ghost && drop;
      finish();
      if (target) latestDrop.current(id, target);
    };
    const onKey = (next: globalThis.KeyboardEvent) => {
      if (next.key !== "Escape" || !ghost) return;
      next.stopPropagation();
      finish();
    };
    // A long press on a touch screen would open a context menu under the finger.
    const onContextMenu = (next: Event) => touch && next.preventDefault();
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", finish);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("contextmenu", onContextMenu, true);
    cancelDrag.current = finish;
  };

  const takeClick = () => {
    const skip = skipClick.current;
    skipClick.current = false;
    return skip;
  };

  return { drag, onPointerDown, takeClick };
}
