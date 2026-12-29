import { XIcon } from "lucide-react";
import { useReducer, type ReactElement } from "react";

import { Button } from "../components/ui/button";
import { NativeSelect, NativeSelectOption } from "../components/ui/native-select";
import {
  addCanvasLink,
  CANVAS_LOCATE_STATE_TITLE,
  parseLayout,
  placeNode,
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

declare const $tw: { wiki: { getTiddlerText(title: string, defaultText?: string): string } };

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
  const place = (title: string, point: { x: number; y: number }) =>
    updateLayout(open, (layout) => placeNode(layout, title, point));
  const layout = parseLayout($tw.wiki.getTiddlerText(open, "{}"));
  const cardCount = layout && Object.keys(layout).length;

  return (
    <section aria-label="Canvas" className="flex h-full flex-col border-r border-border bg-background">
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
            onRemove={(title) => updateLayout(open, (layout) => removeNode(layout, title))}
            onConnect={(from, to) => updateText(from, (text, type) => addCanvasLink(text, open, to, type))}
            onDisconnect={(from, to) => updateText(from, (text, type) => removeCanvasLink(text, open, to, type))}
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
