import { type KeyboardEvent, type PointerEvent, type ReactElement, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { holdReadingPosition } from "../../template-src/details-panel";
import { cn } from "../lib/utils";

const KEY_STEP = 16;

type Options = {
  label: string;
  /** Local storage, not a tiddler: a width belongs to this device. */
  storageKey: string;
  initial: number;
  min: number;
  max: number;
  /** The edge that the handle moves. */
  edge: "left" | "right";
  /** Where the handle is, inside a positioned parent. */
  className?: string;
};

const read = (key: string, initial: number): number => {
  try {
    return Number(localStorage.getItem(key)) || initial;
  } catch {
    return initial;
  }
};

/** A width that a handle changes: drag it, use the arrow keys, or double-click it to go back. */
export const useResizableWidth = ({
  label,
  storageKey,
  initial,
  min,
  max,
  edge,
  className,
}: Options): { width: number; isInitial: boolean; handle: ReactElement | null } => {
  const drag = useRef<{ x: number; width: number; chosen: number; restore: () => void } | null>(null);
  const [chosen, setChosen] = useState(() => read(storageKey, initial));
  const clamp = (value: number) => Math.round(Math.max(min, Math.min(value, max)));
  const width = clamp(chosen);
  const grows = edge === "right" ? 1 : -1;

  const save = (next: number) => {
    try {
      if (next === initial) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, String(next));
    } catch {
      // Storage is off: the width lasts until the wiki closes.
    }
  };
  const choose = (next: number, restore = holdReadingPosition()) => {
    flushSync(() => setChosen(next));
    restore();
  };
  /** Does nothing at a limit, so a wide choice survives a window too narrow to show it. */
  const resize = (next: number, restore?: () => void) => {
    const allowed = clamp(next);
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
    const { current } = drag;
    if (current) resize(current.width + (event.clientX - current.x) * grows, current.restore);
  };
  const endDrag = () => {
    if (drag.current?.width === width) setChosen(drag.current.chosen);
    else if (drag.current) save(width);
    drag.current = null;
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -KEY_STEP, ArrowRight: KEY_STEP }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = resize(width + step * grows);
    if (next !== width) save(next);
  };

  const handle =
    max > min ? (
      <div
        role="separator"
        aria-label={label}
        aria-orientation="vertical"
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={width}
        tabIndex={0}
        className={cn(
          "absolute inset-y-0 z-10 w-2 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:w-0.5 after:bg-primary after:opacity-0 after:transition-opacity hover:after:opacity-60 focus-visible:after:opacity-100 active:after:opacity-100",
          edge === "left" ? "left-0 after:left-0" : "right-0 after:right-0",
          className,
        )}
        // Keeps the caret in the note, and does not select text while dragging.
        onMouseDown={(event) => event.preventDefault()}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onLostPointerCapture={endDrag}
        onDoubleClick={() => {
          choose(initial);
          save(initial);
        }}
        onKeyDown={onKeyDown}
      />
    ) : null;

  return { width, isInitial: chosen === initial, handle };
};
