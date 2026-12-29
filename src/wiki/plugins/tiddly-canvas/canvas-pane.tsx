import { XIcon } from "lucide-react";
import { useReducer, useRef, type ReactElement } from "react";

import { Button } from "../components/ui/button";
import { NativeSelect, NativeSelectOption } from "../components/ui/native-select";
import { type Notice, NOTICE_MS, showNotice } from "../lib/notice";
import {
  addCanvasLink,
  CANVAS_LOCATE_STATE_TITLE,
  parseLayout,
  placeNode,
  type Point,
  removeCanvasLink,
  removeNode,
} from "./canvas-core";
import { CanvasSurface } from "./canvas-surface";
import {
  createCanvas,
  listCanvases,
  openCanvas,
  readOpenCanvas,
  updateLayout,
  updateText,
  writeState,
} from "./canvas-wiki";

declare const $tw: {
  wiki: { getTiddlerText(title: string, defaultText?: string): string; tiddlerExists(title: string): boolean };
};

const positionOf = (canvas: string, title: string): Point | undefined => {
  const layout = parseLayout($tw.wiki.getTiddlerText(canvas, "{}"));
  return layout && Object.hasOwn(layout, title) ? layout[title] : undefined;
};

/** The canvas pane shown beside the story river while a canvas is open. */
export const CanvasPane = ({
  onOpen,
  onEdit,
}: {
  onOpen?: (title: string) => void;
  /** Called to edit a canvas note's data, when the pane cannot read it. */
  onEdit?: (title: string) => void;
}): ReactElement => {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const act = (action: () => void) => () => {
    action();
    rerender();
  };
  const open = readOpenCanvas();
  const paneRef = useRef<HTMLElement>(null);
  /** The arrow-key moves that one Undo takes back together. */
  const keyRun = useRef<{ canvas: string; title: string; from: Point; at: number } | null>(null);
  /**
   * Shows a notice above the zoom bar when that is at the window's bottom, as it is beside the river. The bar is
   * measured in a microtask: it runs after the render that is queued before it, which may make the bar taller.
   */
  const say = (notice: Notice) =>
    queueMicrotask(() => {
      const bar = paneRef.current?.querySelector('[aria-label="Zoom out"]')?.parentElement?.getBoundingClientRect();
      const low = bar && window.innerHeight - bar.bottom < 64;
      showNotice({ ...notice, bottom: low ? window.innerHeight - bar.top + 8 : undefined });
    });
  /** Says what changed. Its Undo takes back that change only, in the data of then. */
  const notify = (text: string, undo: () => void, ...linked: string[]) => {
    keyRun.current = null;
    // The notice keeps the titles of then. A note that never existed does not count as gone.
    const needed = [open, ...linked].filter((title) => $tw.wiki.tiddlerExists(title));
    const run = () => {
      keyRun.current = null;
      const gone = needed.find((title) => !$tw.wiki.tiddlerExists(title));
      if (!gone) undo();
      rerender();
      if (gone) say({ text: `“${gone}” was renamed or deleted, so the change was not undone.` });
      // The Undo button is gone with its notice, so the keys go back to the canvas.
      paneRef.current?.querySelector<HTMLElement>('[role="group"]')?.focus({ preventScroll: true });
    };
    rerender();
    say({ text, action: { label: "Undo", run } });
  };
  const place = (title: string, point: Point, byKey?: boolean) => {
    const before = positionOf(open, title);
    updateLayout(open, (layout) => placeNode(layout, title, point));
    const after = positionOf(open, title);
    if (!before || !after || (before.x === after.x && before.y === after.y)) return;
    const last = keyRun.current;
    const goesOn = byKey && last?.canvas === open && last.title === title && Date.now() - last.at < NOTICE_MS;
    const from = goesOn ? last.from : before;
    notify(`Moved “${title}”.`, () =>
      updateLayout(open, (layout) => (Object.hasOwn(layout, title) ? placeNode(layout, title, from) : layout)),
    );
    if (byKey) keyRun.current = { canvas: open, title, from, at: Date.now() };
  };
  const remove = (title: string) => {
    const from = positionOf(open, title);
    updateLayout(open, (layout) => removeNode(layout, title));
    if (!from || positionOf(open, title)) return;
    const kept = $tw.wiki.tiddlerExists(title) ? " The note is kept." : "";
    notify(`Removed “${title}” from this canvas.${kept}`, () =>
      updateLayout(open, (layout) => (Object.hasOwn(layout, title) ? layout : placeNode(layout, title, from))),
    );
  };
  const disconnect = (from: string, to: string) => {
    updateText(from, (text, type) => removeCanvasLink(text, open, to, type));
    const restore = () => updateText(from, (text, type) => addCanvasLink(text, open, to, type));
    notify(`Removed the link from “${from}” to “${to}”.`, restore, from, to);
  };
  const layout = parseLayout($tw.wiki.getTiddlerText(open, "{}"));
  const cardCount = layout && Object.keys(layout).length;

  return (
    <section ref={paneRef} aria-label="Canvas" className="flex h-full flex-col border-r border-border bg-background">
      <header className="flex min-h-12 shrink-0 items-center gap-2 border-b border-border bg-card px-3 py-0.5">
        <NativeSelect
          size="sm"
          aria-label="Canvas"
          value={open}
          onChange={(event) => {
            openCanvas(event.target.value);
            rerender();
          }}
        >
          {listCanvases().map((title) => (
            <NativeSelectOption key={title} value={title}>
              {title}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        {layout && <span className="text-xs text-muted-foreground">{cardCount} cards</span>}
        <div className="flex-1" />
        <Button onClick={act(() => openCanvas(createCanvas()))}>New canvas</Button>
        <Button variant="ghost" size="icon" aria-label="Close canvas" onClick={act(() => openCanvas(""))}>
          <XIcon aria-hidden />
        </Button>
      </header>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {!layout && (
          <div role="alert" className="flex flex-col items-center gap-3 p-6 text-center text-sm">
            <p>This canvas could not be read. Its data is unchanged.</p>
            <Button onClick={() => onEdit?.(open)}>Edit note</Button>
          </div>
        )}
        {open && layout && (
          <CanvasSurface
            key={open}
            canvas={open}
            onOpen={onOpen}
            locate={$tw.wiki.getTiddlerText(CANVAS_LOCATE_STATE_TITLE, "").trim()}
            onLocated={() => writeState(CANVAS_LOCATE_STATE_TITLE, "")}
            onPlace={place}
            onMove={place}
            onRemove={remove}
            onConnect={(from, to) => updateText(from, (text, type) => addCanvasLink(text, open, to, type))}
            onDisconnect={disconnect}
          />
        )}
        {cardCount === 0 && (
          <p className="pointer-events-none absolute inset-x-0 top-0 p-6 text-center text-sm text-muted-foreground">
            Drag a tiddler from the story river to place it on this canvas.
          </p>
        )}
      </div>
    </section>
  );
};
