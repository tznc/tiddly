import { LinkIcon, MinusIcon, PlusIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent, type PointerEvent, type ReactElement } from "react";

import { Button } from "../components/ui/button";
import { cardExcerpt, type Layout, parseLayout, type Point, readCanvasLinks } from "./canvas-core";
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
/** A card nearer the top of the pane than this, in screen px, has its buttons below it: no room above. */
const BUTTON_ROOM = 48;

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

type CardDrag = { pointerId: number; title: string; start: Point; origin: Point; moved: boolean };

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
  /** The pointers that pan and pinch the world, by id. */
  const fingers = useRef(new Map<number, Point>());
  const [selected, setSelected] = useState("");
  const [connectFrom, setConnectFrom] = useState("");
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

  // React's onWheel is passive, so it cannot keep a pinch from zooming the whole page.
  useEffect(() => {
    const surface = surfaceRef.current!;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        const rect = surface.getBoundingClientRect();
        const cursor = { x: event.clientX - rect.left, y: event.clientY - rect.top };
        // In proportion to a trackpad's small deltas; a mouse wheel notch is capped at one step.
        const delta = event.deltaY * (event.deltaMode ? 16 : 1);
        const factor = Math.min(ZOOM_STEP, Math.max(1 / ZOOM_STEP, Math.exp(-delta / 100)));
        setView((v) => zoomAt(v, cursor, factor));
      } else {
        setView((v) => ({ ...v, x: v.x - event.deltaX, y: v.y - event.deltaY }));
      }
    };
    surface.addEventListener("wheel", onWheel, { passive: false });
    return () => surface.removeEventListener("wheel", onWheel);
  }, []);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const background = event.target === event.currentTarget;
    let drag = cardDrag.current;
    // A card that left the layout mid-drag gets no release, and its drag must not block this press.
    if (drag && !(drag.title in layout)) {
      drag = cardDrag.current = null;
      setDragPos(null);
    }
    // A card that has moved keeps the gesture. Before that, a second finger turns it into a pinch.
    if (event.button > 1 || drag?.moved || drag?.pointerId === event.pointerId || fingers.current.size > 1) return;
    if (!background && !(event.target as Element).closest("[aria-pressed]")) return;
    if (drag) {
      event.currentTarget.setPointerCapture?.(drag.pointerId);
      fingers.current.set(drag.pointerId, drag.start);
      cardDrag.current = null;
    } else if (!background && fingers.current.size === 0) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const from = fingers.current.get(event.pointerId);
    if (!from) return;
    const to = { x: event.clientX, y: event.clientY };
    fingers.current.set(event.pointerId, to);
    const other = [...fingers.current].find(([id]) => id !== event.pointerId)?.[1];
    if (!other) return setView((v) => ({ ...v, x: v.x + to.x - from.x, y: v.y + to.y - from.y }));
    // Two fingers: the world follows their midpoint and scales with the distance between them.
    const rect = event.currentTarget.getBoundingClientRect();
    const middle = { x: (to.x + other.x) / 2 - rect.left, y: (to.y + other.y) / 2 - rect.top };
    const before = Math.hypot(from.x - other.x, from.y - other.y);
    const factor = before ? Math.hypot(to.x - other.x, to.y - other.y) / before : 1;
    setView((v) => zoomAt({ ...v, x: v.x + (to.x - from.x) / 2, y: v.y + (to.y - from.y) / 2 }, middle, factor));
  };
  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    // A card's lost capture bubbles here when the surface takes its finger over for a pinch.
    if (event.type === "lostpointercapture" && event.target !== event.currentTarget) return;
    fingers.current.delete(event.pointerId);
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
    // A primary pointer means that no other is down, so a drag still held then lost its release.
    if (event.button !== 0 || (!event.isPrimary && (cardDrag.current || fingers.current.size))) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const start = { x: event.clientX, y: event.clientY };
    cardDrag.current = { pointerId: event.pointerId, title, origin, start, moved: false };
  };
  const onCardPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = cardDrag.current;
    if (drag?.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.start.x;
    const dy = event.clientY - drag.start.y;
    if (!drag.moved && Math.hypot(dx, dy) < MOVE_THRESHOLD) return;
    drag.moved = true;
    setDragPos({ title: drag.title, point: { x: drag.origin.x + dx / view.zoom, y: drag.origin.y + dy / view.zoom } });
  };
  const onCardPointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = cardDrag.current;
    if (drag?.pointerId !== event.pointerId) return;
    if (drag.moved && dragPos) onMove?.(drag.title, dragPos.point);
    setDragPos(null);
    // Keep the drag until the click that follows this pointerup has been seen.
    setTimeout(() => {
      if (cardDrag.current === drag) cardDrag.current = null;
    });
  };
  const onCardPointerCancel = (event: PointerEvent<HTMLButtonElement>) => {
    if (cardDrag.current?.pointerId !== event.pointerId) return;
    cardDrag.current = null;
    setDragPos(null);
  };

  /**
   * Style for a button in the world that keeps its screen size at every zoom, above all cards.
   * `left` and `top` are CSS lengths on the pane. While `shown`, what it belongs to is in the pane,
   * and the button stays inside it too, between `min` and `max` from the left.
   */
  const pinned = (shown: boolean, left: string, top: string, min = "0px", max = "var(--icon-button)") => {
    const x = shown ? `clamp(${min}, ${left}, 100cqw - ${max})` : left;
    const y = shown ? `clamp(0px, ${top}, 100cqh - var(--icon-button))` : top;
    return {
      left: `calc((${x} - ${view.x}px) / ${view.zoom})`,
      top: `calc((${y} - ${view.y}px) / ${view.zoom})`,
      transform: `scale(${1 / view.zoom})`,
      zIndex: 3,
    };
  };
  /** Whether a box in screen px shows in the pane. */
  const inPane = (left: number, top: number, width = 0, height = 0) =>
    left < size().width && left + width > 0 && top < size().height && top + height > 0;

  const titleOnly = view.zoom < TITLE_ONLY_BELOW;
  const positions: Layout = dragPos ? { ...layout, [dragPos.title]: dragPos.point } : layout;
  const edges = edgesOf(canvas, layout);

  return (
    <div
      ref={surfaceRef}
      data-testid="canvas-background"
      className="relative h-full w-full cursor-grab touch-none select-none overflow-hidden bg-background bg-[radial-gradient(var(--border)_1px,transparent_1px)] bg-[length:24px_24px] [container-type:size] active:cursor-grabbing"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onLostPointerCapture={onPointerEnd}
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
            const x = view.x + ((ends.from.x + ends.to.x) / 2) * view.zoom;
            const y = view.y + ((ends.from.y + ends.to.y) / 2) * view.zoom;
            const half = "var(--icon-button) / 2";
            return (
              <Button
                key={`${from}→${to}-remove`}
                variant="ghost"
                aria-label={`Remove link from ${from} to ${to}`}
                size="icon"
                className="pointer-events-auto absolute origin-top-left rounded-full bg-card transition-colors"
                style={pinned(inPane(x, y), `${x}px - ${half}`, `${y}px - ${half}`)}
                onClick={() => onDisconnect?.(from, to)}
              >
                <XIcon aria-hidden />
              </Button>
            );
          })}
        {Object.entries(layout).map(([title, placed]) => {
          const exists = $tw.wiki.tiddlerExists(title);
          const { x, y } = positions[title];
          const left = view.x + x * view.zoom;
          const top = view.y + y * view.zoom;
          const [width, height] = [CARD_WIDTH * view.zoom, CARD_HEIGHT * view.zoom];
          const shown = inPane(left, top, width, height);
          const buttonTop = top < BUTTON_ROOM ? `${top + height + 4}px` : `${top - 4}px - var(--icon-button)`;
          return [
            <button
              key={title}
              type="button"
              aria-pressed={selected === title}
              onPointerDown={onCardPointerDown(title, placed)}
              onPointerMove={onCardPointerMove}
              onPointerUp={onCardPointerUp}
              onPointerCancel={onCardPointerCancel}
              onClick={() => {
                if (cardDrag.current?.moved) return;
                setSelected(title);
                if (connectFrom) {
                  if (connectFrom !== title) onConnect?.(connectFrom, title);
                  setConnectFrom("");
                  return;
                }
                onOpen?.(title);
              }}
              className="pointer-events-auto absolute flex flex-col gap-1 rounded-xl border border-border bg-card p-3 text-left wrap-anywhere shadow-sm aria-pressed:ring-2 aria-pressed:ring-ring"
              style={{
                left: `${x}px`,
                top: `${y}px`,
                width: `${CARD_WIDTH}px`,
                height: `${CARD_HEIGHT}px`,
                zIndex: dragPos?.title === title ? 2 : selected === title ? 1 : undefined,
              }}
            >
              <span className="truncate font-display text-[15px] leading-tight font-medium" title={title}>
                {title}
              </span>
              {!titleOnly && (
                <span className="line-clamp-2 text-xs leading-snug text-muted-foreground">
                  {exists
                    ? cardExcerpt({
                        type: $tw.wiki.getTiddler(title)?.fields.type,
                        tags: $tw.wiki.getTiddler(title)?.fields.tags,
                        text: $tw.wiki.getTiddlerText(title, ""),
                      })
                    : "Missing tiddler"}
                </span>
              )}
            </button>,
            selected === title && onRemove && (
              <Button
                key={`${title}-remove`}
                aria-label={`Remove ${title} from canvas`}
                size="icon"
                className="pointer-events-auto absolute origin-top-left transition-colors"
                style={pinned(shown, `${left + width}px - var(--icon-button)`, buttonTop, "var(--icon-button) + 4px")}
                onClick={() => {
                  setSelected("");
                  onRemove(title);
                }}
              >
                <XIcon aria-hidden />
              </Button>
            ),
            selected === title && onConnect && (
              <Button
                key={`${title}-connect`}
                aria-label={`Link ${title} to another card`}
                size="icon"
                className="pointer-events-auto absolute origin-top-left transition-colors"
                style={pinned(
                  shown,
                  `${left + width - 4}px - 2 * var(--icon-button)`,
                  buttonTop,
                  "0px",
                  "2 * var(--icon-button) - 4px",
                )}
                onClick={() => setConnectFrom(title)}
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
