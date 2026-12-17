import { XIcon } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent, type PointerEvent, type ReactElement, type WheelEvent } from "react";

import { Button } from "../components/ui/button";
import { cardExcerpt, parseLayout, type Point } from "./canvas-core";
import { CARD_HEIGHT, CARD_WIDTH, centreOn, fitView, screenToWorld, type View, zoomAt } from "./viewport";

declare const $tw: {
  wiki: {
    getTiddlerText(title: string, defaultText?: string): string;
    tiddlerExists(title: string): boolean;
  };
};

const ZOOM_STEP = 1.2;
const TITLE_ONLY_BELOW = 0.4;
/** Pointer travel, in screen px, before a press on a card becomes a move instead of a click. */
const MOVE_THRESHOLD = 3;

/** The title in TiddlyWiki's drag data (`text/vnd.tiddler`), else the plain text. */
const droppedTitle = (data: DataTransfer): string => {
  try {
    const title = JSON.parse(data.getData("text/vnd.tiddler"))?.title;
    if (typeof title === "string" && title.trim()) return title.trim();
  } catch {
    // Not TiddlyWiki drag data.
  }
  return data.getData("text/plain").trim();
};

type CardDrag = { title: string; start: Point; origin: Point; moved: boolean };

type CanvasSurfaceProps = {
  canvas: string;
  /** Called with a card's title when it is clicked. */
  onOpen?: (title: string) => void;
  /** A title to centre on and select. */
  locate?: string;
  onLocated?: () => void;
  /** Called when a tiddler is dropped on the canvas, with the card's top-left in world space. */
  onPlace?: (title: string, point: Point) => void;
  onMove?: (title: string, point: Point) => void;
  onRemove?: (title: string) => void;
};

/** Pannable, zoomable world of tiddler cards for one canvas. */
export const CanvasSurface = ({ canvas, onOpen, locate, onLocated, onPlace, onMove, onRemove }: CanvasSurfaceProps): ReactElement => {
  const layout = parseLayout($tw.wiki.getTiddlerText(canvas, "{}"));
  const [view, setView] = useState<View>({ x: 0, y: 0, zoom: 1 });
  const surfaceRef = useRef<HTMLDivElement>(null);
  const panFrom = useRef<{ x: number; y: number } | null>(null);
  const [selected, setSelected] = useState("");
  const cardDrag = useRef<CardDrag | null>(null);
  const [dragPos, setDragPos] = useState<{ title: string; point: Point } | null>(null);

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

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    const title = droppedTitle(event.dataTransfer);
    if (!title) return;
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    const world = screenToWorld(view, { x: event.clientX - rect.left, y: event.clientY - rect.top });
    onPlace?.(title, { x: world.x - CARD_WIDTH / 2, y: world.y - CARD_HEIGHT / 2 });
  };

  const onCardPointerDown = (title: string, origin: Point) => (event: PointerEvent<HTMLButtonElement>) => {
    event.currentTarget.setPointerCapture?.(event.pointerId);
    cardDrag.current = { title, origin, start: { x: event.clientX, y: event.clientY }, moved: false };
  };
  const onCardPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = cardDrag.current;
    if (!drag) return;
    const dx = event.clientX - drag.start.x;
    const dy = event.clientY - drag.start.y;
    if (!drag.moved && Math.hypot(dx, dy) < MOVE_THRESHOLD) return;
    drag.moved = true;
    setDragPos({ title: drag.title, point: { x: drag.origin.x + dx / view.zoom, y: drag.origin.y + dy / view.zoom } });
  };
  const onCardPointerUp = () => {
    const drag = cardDrag.current;
    if (drag?.moved && dragPos) onMove?.(drag.title, dragPos.point);
    setDragPos(null);
    // Keep the drag until the click that follows this pointerup has been seen.
    setTimeout(() => {
      cardDrag.current = null;
    });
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
      onDragOver={(event) => event.preventDefault()}
      onDrop={onDrop}
    >
      <div
        data-testid="canvas-world"
        className="pointer-events-none absolute top-0 left-0 origin-top-left"
        style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}
      >
        {Object.entries(layout).map(([title, placed]) => {
          const exists = $tw.wiki.tiddlerExists(title);
          const { x, y } = dragPos?.title === title ? dragPos.point : placed;
          return [
            <button
              key={title}
              type="button"
              aria-pressed={selected === title}
              onPointerDown={onCardPointerDown(title, placed)}
              onPointerMove={onCardPointerMove}
              onPointerUp={onCardPointerUp}
              onClick={() => {
                if (cardDrag.current?.moved) return;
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
            </button>,
            selected === title && onRemove && (
              <Button
                key={`${title}-remove`}
                variant="ghost"
                aria-label={`Remove ${title} from canvas`}
                className="pointer-events-auto absolute h-6 w-6 p-0"
                style={{ left: `${x + CARD_WIDTH - 28}px`, top: `${y + 4}px` }}
                onClick={() => {
                  setSelected("");
                  onRemove(title);
                }}
              >
                <XIcon aria-hidden className="size-3.5" />
              </Button>
            ),
          ];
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
