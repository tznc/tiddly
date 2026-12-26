import { LinkIcon, MinusIcon, PlusIcon, XIcon } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type PointerEvent,
  type ReactElement,
  type WheelEvent,
} from "react";

import { Button } from "../components/ui/button";
import {
  canHoldLinks,
  canLinkTo,
  cardExcerpt,
  type Layout,
  parseLayout,
  type Point,
  readCanvasLinks,
} from "./canvas-core";
import { CARD_HEIGHT, CARD_WIDTH, centreOn, edgeEnds, fitView, screenToWorld, type View, zoomAt } from "./viewport";

declare const $tw: {
  wiki: {
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerText(title: string, defaultText?: string): string;
    tiddlerExists(title: string): boolean;
    getTiddlerLinks(title: string): string[];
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

type Edge = { from: string; to: string; kind: "canvas" | "link" };

/** Canvas links drawn on this canvas, plus ordinary links, between cards on it. */
const edgesOf = (canvas: string, layout: Layout): Edge[] =>
  Object.keys(layout).flatMap((from) => {
    const drawn = readCanvasLinks($tw.wiki.getTiddlerText(from, ""), canvas).filter(
      (to) => to in layout && to !== from,
    );
    const linked = $tw.wiki.getTiddlerLinks(from).filter((to) => to in layout && to !== from && !drawn.includes(to));
    return [
      ...drawn.map((to): Edge => ({ from, to, kind: "canvas" })),
      ...[...new Set(linked)].map((to): Edge => ({ from, to, kind: "link" })),
    ];
  });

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
  /** Called to draw a canvas link from one card to another. */
  onConnect?: (from: string, to: string) => void;
  onDisconnect?: (from: string, to: string) => void;
};

/** Pannable, zoomable world of tiddler cards for one canvas. */
export const CanvasSurface = ({
  canvas,
  onOpen,
  locate,
  onLocated,
  onPlace,
  onMove,
  onRemove,
  onConnect,
  onDisconnect,
}: CanvasSurfaceProps): ReactElement => {
  const layout = parseLayout($tw.wiki.getTiddlerText(canvas, "{}")) ?? {};
  const [view, setView] = useState<View>({ x: 0, y: 0, zoom: 1 });
  const surfaceRef = useRef<HTMLDivElement>(null);
  const panFrom = useRef<{ x: number; y: number } | null>(null);
  const [selected, setSelected] = useState("");
  const [connectFrom, setConnectFrom] = useState("");
  const [refused, setRefused] = useState("");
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
  const positions: Layout = dragPos ? { ...layout, [dragPos.title]: dragPos.point } : layout;
  const edges = edgesOf(canvas, layout);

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
        <svg aria-hidden className="absolute top-0 left-0 overflow-visible" width="1" height="1">
          {edges.map(({ from, to, kind }) => {
            const ends = edgeEnds(positions[from], positions[to]);
            return (
              <line
                key={`${from}→${to}`}
                data-testid={`edge ${from}→${to}`}
                data-kind={kind}
                x1={ends.from.x}
                y1={ends.from.y}
                x2={ends.to.x}
                y2={ends.to.y}
                style={{ stroke: "var(--muted-foreground)" }}
                strokeWidth={kind === "canvas" ? 2 : 1.5}
                strokeDasharray={kind === "link" ? "4 5" : undefined}
                opacity={kind === "link" ? 0.7 : 1}
              />
            );
          })}
        </svg>
        {edges
          .filter((edge) => edge.kind === "canvas" && edge.from === selected && onDisconnect)
          .map(({ from, to }) => {
            const ends = edgeEnds(positions[from], positions[to]);
            return (
              <Button
                key={`${from}→${to}-remove`}
                variant="ghost"
                aria-label={`Remove link from ${from} to ${to}`}
                size="icon"
                className="pointer-events-auto absolute rounded-full bg-card"
                style={{
                  left: `calc(${(ends.from.x + ends.to.x) / 2}px - var(--icon-button) / 2)`,
                  top: `calc(${(ends.from.y + ends.to.y) / 2}px - var(--icon-button) / 2)`,
                }}
                onClick={() => onDisconnect?.(from, to)}
              >
                <XIcon aria-hidden />
              </Button>
            );
          })}
        {Object.entries(layout).map(([title, placed]) => {
          const exists = $tw.wiki.tiddlerExists(title);
          const { x, y } = positions[title];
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
                setRefused("");
                if (connectFrom) {
                  const type = $tw.wiki.getTiddler(connectFrom)?.fields.type;
                  if (connectFrom !== title && !canLinkTo(title, type)) setRefused(title);
                  else if (connectFrom !== title) onConnect?.(connectFrom, title);
                  setConnectFrom("");
                  return;
                }
                onOpen?.(title);
              }}
              className="pointer-events-auto absolute flex flex-col gap-1 rounded-xl border border-border bg-card p-3 text-left wrap-anywhere shadow-sm aria-pressed:ring-2 aria-pressed:ring-ring"
              style={{ left: `${x}px`, top: `${y}px`, width: `${CARD_WIDTH}px`, minHeight: `${CARD_HEIGHT}px` }}
            >
              <span className="font-display text-[15px] leading-tight font-medium">{title}</span>
              {!titleOnly && (
                <span className="text-xs leading-snug text-muted-foreground">
                  {exists
                    ? cardExcerpt({
                        type: $tw.wiki.getTiddler(title)?.fields.type,
                        text: $tw.wiki.getTiddlerText(title, ""),
                      })
                    : "Missing tiddler"}
                </span>
              )}
            </button>,
            selected === title && onRemove && (
              <Button
                key={`${title}-remove`}
                variant="ghost"
                aria-label={`Remove ${title} from canvas`}
                size="icon"
                className="pointer-events-auto absolute"
                style={{ left: `calc(${x + CARD_WIDTH - 4}px - var(--icon-button))`, top: `${y + 4}px` }}
                onClick={() => {
                  setSelected("");
                  onRemove(title);
                }}
              >
                <XIcon aria-hidden />
              </Button>
            ),
            selected === title && onConnect && exists && canHoldLinks($tw.wiki.getTiddler(title)?.fields.type) && (
              <Button
                key={`${title}-connect`}
                variant="ghost"
                aria-label={`Link ${title} to another card`}
                size="icon"
                className="pointer-events-auto absolute"
                style={{ left: `calc(${x + CARD_WIDTH - 8}px - 2 * var(--icon-button))`, top: `${y + 4}px` }}
                onClick={() => {
                  setRefused("");
                  setConnectFrom(title);
                }}
              >
                <LinkIcon aria-hidden />
              </Button>
            ),
          ];
        })}
      </div>
      {connectFrom && (
        <div className="absolute top-3 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-xs shadow-sm">
          <span>Click a card to link {connectFrom} to it</span>
          <Button variant="ghost" className="h-6 px-2" onClick={() => setConnectFrom("")}>
            Cancel
          </Button>
        </div>
      )}
      {refused && (
        <div
          role="alert"
          className="absolute top-3 left-1/2 flex w-max max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-2 rounded-xl border border-border bg-card px-3 py-1 text-xs shadow-sm"
        >
          <span className="min-w-0 break-words">
            Cannot link to {refused}. Rename it first: it must not hold [[, ]], | or &lt;, or end with ].
          </span>
          <Button variant="ghost" className="h-6 px-2" onClick={() => setRefused("")}>
            Dismiss
          </Button>
        </div>
      )}
      <div className="absolute bottom-3 left-3 flex items-center gap-1">
        <Button size="icon" aria-label="Zoom out" onClick={() => setView((v) => zoomAt(v, centre(), 1 / ZOOM_STEP))}>
          <MinusIcon aria-hidden />
        </Button>
        <span className="min-w-12 text-center font-mono text-xs">{Math.round(view.zoom * 100)}%</span>
        <Button size="icon" aria-label="Zoom in" onClick={() => setView((v) => zoomAt(v, centre(), ZOOM_STEP))}>
          <PlusIcon aria-hidden />
        </Button>
        <Button onClick={fit}>Fit</Button>
      </div>
    </div>
  );
};
