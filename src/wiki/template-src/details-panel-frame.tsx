import { useEffect, useRef, useState, type ReactNode } from "react";

import { useResizableWidth } from "../plugins/hooks/use-resizable-width";
import { cn } from "../plugins/lib/utils";
import { useDetailsPanelOpen } from "./details-panel";

/** Local storage for the same reason as whether the panel is open: it belongs to this device. */
export const DETAILS_WIDTH_STORAGE_KEY = "tiddly-details-panel-width";
const DEFAULT_WIDTH = 304;
const MIN_WIDTH = 240;
const MAX_WIDTH = 560;
const MIN_NOTE_WIDTH = 400;

/** The main area holds the note and what is open beside it. On a narrow screen they are stacked. */
const columnsOf = (child: Element): Element[] =>
  child.classList.contains("tiddly-main") && getComputedStyle(child).flexDirection !== "column"
    ? [...child.children]
    : [child];

/** The widest the panel may be in its row: the note, and a canvas or PDF open beside it, share what is left. */
export const widestPanel = (row: Element, panel: Element): number => {
  const others = ([...row.children].flatMap(columnsOf) as HTMLElement[]).filter(
    (child) => child !== panel && child.offsetWidth > 0,
  );
  const taken = others.map((child) =>
    Number(getComputedStyle(child).flexGrow) > 0 ? MIN_NOTE_WIDTH : child.offsetWidth,
  );
  const room = row.clientWidth - taken.reduce((sum, width) => sum + width, 0);
  return Math.max(MIN_WIDTH, Math.min(room, MAX_WIDTH));
};

/** Gives the panel its width and the handle on its left edge. */
export const DetailsPanelFrame = ({ children }: { children: ReactNode }) => {
  const isOpen = useDetailsPanelOpen();
  const frame = useRef<HTMLDivElement>(null);
  const [max, setMax] = useState(MAX_WIDTH);
  const { width, handle } = useResizableWidth({
    label: "Resize details panel",
    storageKey: DETAILS_WIDTH_STORAGE_KEY,
    initial: DEFAULT_WIDTH,
    min: MIN_WIDTH,
    max,
    edge: "left",
  });

  useEffect(() => {
    const panel = frame.current?.parentElement;
    const row = panel?.parentElement;
    const main = row?.querySelector(":scope > main, :scope > .tiddly-main > main");
    if (!panel || !row || !main) return;
    // `main` too: a canvas or PDF pane opening beside it changes the room but not the row.
    const observer = new ResizeObserver(() => setMax(widestPanel(row, panel)));
    observer.observe(row);
    observer.observe(main);
    return () => observer.disconnect();
  }, []);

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
      {handle}
      {children}
    </div>
  );
};
