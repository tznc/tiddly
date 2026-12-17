import { useEffect, useRef, useState, type PointerEvent, type ReactElement, type WheelEvent } from "react";

import { Button } from "../components/ui/button";
import { cardExcerpt, parseLayout } from "./canvas-core";
import { CARD_HEIGHT, CARD_WIDTH, centreOn, fitView, type View, zoomAt } from "./viewport";

declare const $tw: {
  wiki: {
    getTiddlerText(title: string, defaultText?: string): string;
    tiddlerExists(title: string): boolean;
  };
};

const ZOOM_STEP = 1.2;
const TITLE_ONLY_BELOW = 0.4;

type CanvasSurfaceProps = {
  canvas: string;
  /** Called with a card's title when it is clicked. */
  onOpen?: (title: string) => void;
  /** A title to centre on and select. */
  locate?: string;
  onLocated?: () => void;
};

/** Pannable, zoomable world of tiddler cards for one canvas. */
export const CanvasSurface = ({ canvas, onOpen, locate, onLocated }: CanvasSurfaceProps): ReactElement => {
  const layout = parseLayout($tw.wiki.getTiddlerText(canvas, "{}"));
  const [view, setView] = useState<View>({ x: 0, y: 0, zoom: 1 });
  const surfaceRef = useRef<HTMLDivElement>(null);
  const panFrom = useRef<{ x: number; y: number } | null>(null);
  const [selected, setSelected] = useState("");

  const size = () => ({ width: surfaceRef.current?.clientWidth ?? 0, height: surfaceRef.current?.clientHeight ?? 0 });
  const centre = () => ({ x: size().width / 2, y: size().height / 2 });
  const fit = () => setView(fitView(layout, size()));

  // Fit once per canvas, when the surface has a size to fit into.
  useEffect(() => {
    if (size().width > 0) fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refit only when the canvas changes.
  }, [canvas]);

  useEffect(() => {
    const card = locate ? layout[locate] : undefined;
    if (!locate || !card) return;
    setView((v) => centreOn(v, card, size()));
    setSelected(locate);
    onLocated?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once per locate request.
  }, [locate]);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    panFrom.current = { x: event.clientX, y: event.clientY };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const from = panFrom.current;
    if (!from) return;
    panFrom.current = { x: event.clientX, y: event.clientY };
    setView((v) => ({ ...v, x: v.x + event.clientX - from.x, y: v.y + event.clientY - from.y }));
  };
  const onWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey) {
      const rect = event.currentTarget.getBoundingClientRect();
      const cursor = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      setView((v) => zoomAt(v, cursor, event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP));
    } else {
      setView((v) => ({ ...v, x: v.x - event.deltaX, y: v.y - event.deltaY }));
    }
  };

  const titleOnly = view.zoom < TITLE_ONLY_BELOW;

  return (
    <div
      ref={surfaceRef}
      data-testid="canvas-background"
      className="relative h-full w-full cursor-grab touch-none overflow-hidden bg-background bg-[radial-gradient(var(--border)_1px,transparent_1px)] bg-[length:24px_24px]"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => {
        panFrom.current = null;
      }}
      onPointerLeave={() => {
        panFrom.current = null;
      }}
      onWheel={onWheel}
    >
      <div
        data-testid="canvas-world"
        className="pointer-events-none absolute top-0 left-0 origin-top-left"
        style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}
      >
        {Object.entries(layout).map(([title, { x, y }]) => {
          const exists = $tw.wiki.tiddlerExists(title);
          return (
            <button
              key={title}
              type="button"
              aria-pressed={selected === title}
              onClick={() => {
                setSelected(title);
                onOpen?.(title);
              }}
              className="pointer-events-auto absolute flex flex-col gap-1 rounded-xl border border-border bg-card p-3 text-left shadow-sm aria-pressed:ring-2 aria-pressed:ring-ring"
              style={{ left: `${x}px`, top: `${y}px`, width: `${CARD_WIDTH}px`, minHeight: `${CARD_HEIGHT}px` }}
            >
              <span className="font-display text-[15px] leading-tight font-medium">{title}</span>
              {!titleOnly && (
                <span className="text-xs leading-snug text-muted-foreground">
                  {exists ? cardExcerpt($tw.wiki.getTiddlerText(title, "")) : "Missing tiddler"}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div className="absolute bottom-3 left-3 flex items-center gap-1">
        <Button aria-label="Zoom out" onClick={() => setView((v) => zoomAt(v, centre(), 1 / ZOOM_STEP))}>
          −
        </Button>
        <span className="min-w-12 text-center font-mono text-xs">{Math.round(view.zoom * 100)}%</span>
        <Button aria-label="Zoom in" onClick={() => setView((v) => zoomAt(v, centre(), ZOOM_STEP))}>
          +
        </Button>
        <Button onClick={fit}>Fit</Button>
      </div>
    </div>
  );
};
