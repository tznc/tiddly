import { LinkIcon, MinusIcon, PlusIcon, UnlinkIcon, XIcon } from "lucide-react";
import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
} from "react";

import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../components/ui/dialog";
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
/** From the pointer to the remove button on a hovered link, in screen px. */
const HOVER_GAP = 28;
/** One arrow key press: a card moves in world px, the view pans in screen px. With Shift, five times as far. */
const MOVE_STEP = 10;
const PAN_STEP = 40;
/** The room that the bar with the zoom buttons takes at the bottom, in screen px. */
const BAR_ROOM = 60;
const ARROWS: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

/** How far an arrow key goes. Null for other keys, and for arrows with Ctrl, Cmd or Alt. */
const arrowBy = (event: KeyboardEvent, step: number): Point | null => {
  const way = event.ctrlKey || event.metaKey || event.altKey ? undefined : ARROWS[event.key];
  const by = step * (event.shiftKey ? 5 : 1);
  return way ? { x: way.x * by, y: way.y * by } : null;
};

/** Keeps a handled key from the page and from TiddlyWiki's shortcuts. */
const takeKey = (event: KeyboardEvent) => {
  event.preventDefault();
  event.stopPropagation();
};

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
  const [refused, setRefused] = useState("");
  const [linksOpen, setLinksOpen] = useState(false);
  /** The drawn link under the pointer, and how far along its line the remove button is, from 0 to 1. */
  const [hovered, setHovered] = useState<{ from: string; to: string; at: number } | null>(null);
  const unhover = useRef(0);
  const cardDrag = useRef<CardDrag | null>(null);
  const [dragPos, setDragPos] = useState<{ title: string; point: Point } | null>(null);

  const size = () => ({ width: surfaceRef.current?.clientWidth ?? 0, height: surfaceRef.current?.clientHeight ?? 0 });
  const centre = () => ({ x: size().width / 2, y: size().height / 2 });
  const fit = () => setView(fitView(layout, size()));
  const focusOn = (element?: HTMLElement | null) => element?.focus({ preventScroll: true });
  /** For a focused button that is about to leave: the selected card takes the focus, else the surface. */
  const keepFocus = () =>
    focusOn(surfaceRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? surfaceRef.current);
  // Its card can leave the canvas during link mode, and a link must not be written into it then.
  if (connectFrom && !(connectFrom in layout)) setConnectFrom("");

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
    const background = event.target === event.currentTarget || (event.target as Element).matches("line");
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
    if (drag.moved && dragPos) {
      onMove?.(drag.title, dragPos.point);
      setSelected(drag.title); // A dropped card stays on top of the one under it.
    }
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

  /** Centres a card that is not wholly in the pane above the bottom bar. */
  const reveal = (card: Point, height = CARD_HEIGHT) => {
    if (!size().width) return; // No size yet, so nothing to judge by.
    setView((v) => {
      const [left, top] = [v.x + card.x * v.zoom, v.y + card.y * v.zoom];
      const [right, bottom] = [left + CARD_WIDTH * v.zoom, top + height * v.zoom];
      const shown = left >= 0 && top >= 0 && right <= size().width && bottom <= size().height - BAR_ROOM;
      return shown ? v : centreOn(v, card, size());
    });
  };
  const onCardKeyDown = (title: string, from: Point) => (event: KeyboardEvent<HTMLElement>) => {
    const by = arrowBy(event, MOVE_STEP);
    if (!by || !onMove) return;
    takeKey(event);
    const to = { x: from.x + by.x, y: from.y + by.y };
    onMove(title, to);
    setSelected(title);
    reveal(to, event.currentTarget.offsetHeight);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && (connectFrom || selected)) {
      takeKey(event);
      // Cancel and the selected card's buttons leave on this key.
      if ((event.target as Element).closest("[data-leaves]")) keepFocus();
      if (connectFrom) setConnectFrom("");
      else setSelected("");
      return;
    }
    const by = event.target === event.currentTarget ? arrowBy(event, PAN_STEP) : null;
    if (!by) return;
    takeKey(event);
    setView((v) => ({ ...v, x: v.x - by.x, y: v.y - by.y }));
  };

  const titleOnly = view.zoom < TITLE_ONLY_BELOW;
  const positions: Layout = dragPos ? { ...layout, [dragPos.title]: dragPos.point } : layout;
  const edges = edgesOf(canvas, layout);

  const links = edges.filter(
    (edge) => edge.kind === "canvas" && edge.from === selected && onDisconnect && !connectFrom,
  );
  if (linksOpen && !links.length) setLinksOpen(false);

  const canDisconnect = onDisconnect && !connectFrom;
  const onLinkEnter = (from: string, to: string) => (event: PointerEvent) => {
    if (event.pointerType === "touch") return; // Touch has the Links button.
    clearTimeout(unhover.current);
    const rect = surfaceRef.current!.getBoundingClientRect();
    const point = screenToWorld(view, { x: event.clientX - rect.left, y: event.clientY - rect.top });
    const ends = edgeEnds(positions[from], positions[to]);
    const [dx, dy] = [ends.to.x - ends.from.x, ends.to.y - ends.from.y];
    const length = Math.hypot(dx, dy) || 1;
    const pointer = ((point.x - ends.from.x) * dx + (point.y - ends.from.y) * dy) / length ** 2;
    // Beside the pointer, towards the longer part of the line, so that a click meant for the line removes nothing.
    const at = pointer + ((pointer < 0.5 ? 1 : -1) * HOVER_GAP) / view.zoom / length;
    setHovered({ from, to, at: Math.min(1, Math.max(0, at)) });
  };
  /** Waits a moment, so that the pointer can go from the line to the button. */
  const onLinkLeave = () => {
    clearTimeout(unhover.current);
    unhover.current = window.setTimeout(() => setHovered(null), 300);
  };
  const removable = edges.find(
    ({ from, to, kind }) => canDisconnect && kind === "canvas" && from === hovered?.from && to === hovered.to,
  );
  const removableEnds = removable && edgeEnds(positions[removable.from], positions[removable.to]);

  const surface = (
    <div
      ref={surfaceRef}
      data-testid="canvas-background"
      role="group"
      aria-label="Canvas cards"
      tabIndex={0}
      className="relative h-full w-full cursor-grab touch-none select-none overflow-clip focus-visible:outline-none bg-background bg-[radial-gradient(var(--border)_1px,transparent_1px)] bg-[length:24px_24px] active:cursor-grabbing"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onLostPointerCapture={onPointerEnd}
      onDragOver={(event) => event.preventDefault()}
      onDrop={onDrop}
      onKeyDown={onKeyDown}
    >
      <div
        data-testid="canvas-world"
        className="pointer-events-none absolute top-0 left-0 origin-top-left [&>button:not([aria-pressed])]:z-3"
        style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}
      >
        <svg aria-hidden className="absolute top-0 left-0 overflow-visible" width="1" height="1">
          {edges.map(({ from, to, kind }) => {
            const ends = edgeEnds(positions[from], positions[to]);
            return (
              <Fragment key={`${from}→${to}`}>
                <line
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
                {canDisconnect && kind === "canvas" && (
                  <line
                    data-testid={`hover ${from}→${to}`}
                    x1={ends.from.x}
                    y1={ends.from.y}
                    x2={ends.to.x}
                    y2={ends.to.y}
                    pointerEvents="stroke"
                    strokeWidth={16 / view.zoom}
                    onPointerEnter={onLinkEnter(from, to)}
                    onPointerLeave={onLinkLeave}
                  />
                )}
              </Fragment>
            );
          })}
        </svg>
        {hovered && removable && removableEnds && (
          <Button
            variant="ghost"
            aria-label={`Remove link from ${removable.from} to ${removable.to}`}
            title={`Remove link to ${removable.to}`}
            data-leaves
            size="icon"
            className="pointer-events-auto absolute rounded-full bg-card shadow-sm transition-colors"
            style={{
              left: `${removableEnds.from.x + (removableEnds.to.x - removableEnds.from.x) * hovered.at}px`,
              top: `${removableEnds.from.y + (removableEnds.to.y - removableEnds.from.y) * hovered.at}px`,
              transform: `translate(-50%, -50%) scale(${1 / view.zoom})`,
            }}
            onPointerEnter={() => clearTimeout(unhover.current)}
            onPointerLeave={onLinkLeave}
            onClick={() => {
              keepFocus();
              onDisconnect?.(removable.from, removable.to);
            }}
          >
            <XIcon aria-hidden />
          </Button>
        )}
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
              onPointerCancel={onCardPointerCancel}
              onKeyDown={onCardKeyDown(title, placed)}
              onFocus={({ currentTarget: card }) => card.matches(":focus-visible") && reveal(placed, card.offsetHeight)}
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
              style={{
                left: `${x}px`,
                top: `${y}px`,
                width: `${CARD_WIDTH}px`,
                minHeight: `${CARD_HEIGHT}px`,
                zIndex: dragPos?.title === title ? 2 : selected === title ? 1 : undefined,
              }}
            >
              <span className="font-display text-[15px] leading-tight font-medium">{title}</span>
              {!titleOnly && (
                <span className="text-xs leading-snug text-muted-foreground">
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
                variant="ghost"
                aria-label={`Remove ${title} from canvas`}
                data-leaves
                size="icon"
                className="pointer-events-auto absolute"
                style={{ left: `calc(${x + CARD_WIDTH - 4}px - var(--icon-button))`, top: `${y + 4}px` }}
                onClick={() => {
                  setSelected("");
                  focusOn(surfaceRef.current);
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
                data-leaves
                size="icon"
                className="pointer-events-auto absolute"
                style={{ left: `calc(${x + CARD_WIDTH - 8}px - 2 * var(--icon-button))`, top: `${y + 4}px` }}
                onClick={() => {
                  setRefused("");
                  setConnectFrom(title);
                  // This button leaves with link mode, and the keys must stay on the canvas.
                  keepFocus();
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
          <Button
            variant="ghost"
            className="h-6 px-2"
            data-leaves
            onClick={() => {
              keepFocus();
              setConnectFrom("");
            }}
          >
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
        {links.length > 0 && (
          <DialogTrigger asChild>
            <Button data-leaves>Links ({links.length})</Button>
          </DialogTrigger>
        )}
      </div>
    </div>
  );

  return (
    <Dialog open={linksOpen} onOpenChange={setLinksOpen}>
      {surface}
      {/* Beside the surface, not in it, so that no press or key in the dialog reaches the canvas. */}
      <DialogContent
        aria-describedby={undefined}
        // Without links the Links button is gone, so the focus cannot go back to it.
        onCloseAutoFocus={() => !links.length && keepFocus()}
        className="max-md:top-auto max-md:bottom-0 max-md:max-w-none max-md:rounded-b-none max-md:pb-[calc(1.5rem+env(safe-area-inset-bottom))] md:max-w-md"
      >
        <DialogHeader className="flex items-center justify-between gap-2 space-y-0 text-left">
          <DialogTitle className="wrap-anywhere">Links from {selected}</DialogTitle>
          <DialogClose asChild>
            <Button variant="ghost" size="icon" aria-label="Close">
              <XIcon aria-hidden />
            </Button>
          </DialogClose>
        </DialogHeader>
        <DialogBody>
          <ul>
            {links.map(({ from, to }) => (
              <li key={to} className="flex items-center justify-between gap-3 border-t border-border py-2 text-sm">
                <span className="min-w-0 wrap-anywhere">{to}</span>
                <Button aria-label={`Remove link from ${from} to ${to}`} onClick={() => onDisconnect?.(from, to)}>
                  <UnlinkIcon aria-hidden />
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
};
