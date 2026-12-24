import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";

import { cn } from "../plugins/lib/utils";
import { holdReadingPosition, useDetailsPanelOpen } from "./details-panel";

/** Local storage for the same reason as whether the panel is open: it belongs to this device. */
export const DETAILS_WIDTH_STORAGE_KEY = "tiddly-details-panel-width";
const DEFAULT_WIDTH = 304;
const MIN_WIDTH = 240;
const MAX_WIDTH = 560;
const MIN_NOTE_WIDTH = 400;
const KEY_STEP = 16;

const clamp = (width: number, max: number): number => Math.round(Math.max(MIN_WIDTH, Math.min(width, max)));

const readWidth = (): number => {
  try {
    return Number(localStorage.getItem(DETAILS_WIDTH_STORAGE_KEY)) || DEFAULT_WIDTH;
  } catch {
    return DEFAULT_WIDTH;
  }
};

const saveWidth = (width: number): void => {
  try {
    if (width === DEFAULT_WIDTH) localStorage.removeItem(DETAILS_WIDTH_STORAGE_KEY);
    else localStorage.setItem(DETAILS_WIDTH_STORAGE_KEY, String(width));
  } catch {
    // Storage is off: the width lasts until the wiki closes.
  }
};

/** The widest the panel may be in its row: the note, and a canvas or PDF open beside it, share what is left. */
export const widestPanel = (row: Element, panel: Element): number => {
  const others = ([...row.children] as HTMLElement[]).filter((child) => child !== panel && child.offsetWidth > 0);
  const taken = others.map((child) =>
    Number(getComputedStyle(child).flexGrow) > 0 ? MIN_NOTE_WIDTH : child.offsetWidth,
  );
  return clamp(row.clientWidth - taken.reduce((sum, width) => sum + width, 0), MAX_WIDTH);
};

/** Gives the panel its width and the handle on its left edge. */
export const DetailsPanelFrame = ({ children }: { children: ReactNode }) => {
  const isOpen = useDetailsPanelOpen();
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; width: number; chosen: number; restore: () => void } | null>(null);
  const [chosen, setChosen] = useState(readWidth);
  const [max, setMax] = useState(MAX_WIDTH);
  const width = clamp(chosen, max);

  useEffect(() => {
    const panel = frame.current?.parentElement;
    const row = panel?.parentElement;
    const main = row?.querySelector(":scope > main");
    if (!panel || !row || !main) return;
    // `main` too: a canvas or PDF pane opening beside it changes the room but not the row.
    const observer = new ResizeObserver(() => setMax(widestPanel(row, panel)));
    observer.observe(row);
    observer.observe(main);
    return () => observer.disconnect();
  }, []);

  const choose = (next: number, restore = holdReadingPosition()) => {
    flushSync(() => setChosen(next));
    restore();
  };
  /** Does nothing at a limit, so a wide choice survives a window too narrow to show it. */
  const resize = (next: number, restore?: () => void) => {
    const allowed = clamp(next, max);
    if (allowed !== width) choose(allowed, restore);
    return allowed;
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    // Keeps the drag when the pointer crosses the note, an embedded page or the window's edge.
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { x: event.clientX, width, chosen, restore: holdReadingPosition() };
  };
  const onPointerMove = (event: PointerEvent) => {
    if (drag.current) resize(drag.current.width + drag.current.x - event.clientX, drag.current.restore);
  };
  const endDrag = () => {
    if (drag.current?.width === width) setChosen(drag.current.chosen);
    else if (drag.current) saveWidth(width);
    drag.current = null;
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowLeft: KEY_STEP, ArrowRight: -KEY_STEP }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = resize(width + step);
    if (next !== width) saveWidth(next);
  };

  return (
    // Hidden, not unmounted, so the panel comes back on the tab it was on. No frame without a panel inside.
    // Only the panel moves: the note takes its new width at once, so it rewraps once and keeps the reading position.
    <div
      ref={frame}
      className={cn(
        "flex h-full shrink-0 transition-[translate,visibility] duration-200 ease-out not-has-[>aside]:hidden motion-reduce:transition-none [&>aside]:w-full",
        isOpen ? "relative" : "invisible absolute inset-y-0 right-0 translate-x-full",
      )}
      style={{ width }}
    >
      {max > MIN_WIDTH && (
        <div
          role="separator"
          aria-label="Resize details panel"
          aria-orientation="vertical"
          aria-valuemin={MIN_WIDTH}
          aria-valuemax={max}
          aria-valuenow={width}
          tabIndex={0}
          className="absolute inset-y-0 left-0 z-10 w-2 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:left-0 after:w-0.5 after:bg-primary after:opacity-0 after:transition-opacity hover:after:opacity-60 focus-visible:after:opacity-100 active:after:opacity-100"
          // Keeps the caret in the note, and does not select text while dragging.
          onMouseDown={(event) => event.preventDefault()}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onLostPointerCapture={endDrag}
          onDoubleClick={() => {
            choose(DEFAULT_WIDTH);
            saveWidth(DEFAULT_WIDTH);
          }}
          onKeyDown={onKeyDown}
        />
      )}
      {children}
    </div>
  );
};
