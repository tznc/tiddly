import { GripVertical, Pencil, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactElement } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { NativeSelect, NativeSelectOption } from "../components/ui/native-select";
import { HEIGHT_STEP, sizeChoices, tileHeight } from "./dashboard-core";
import type { TileShape } from "./drag-tile";

export interface TileToolsProps {
  name: string;
  /** The name in the tile's heading, or "". */
  heading: string;
  /** The name of the tile when nobody gave it one, or "". */
  ownName: string;
  /** Keeps the tiles as they are until `rename`, so that a change elsewhere does not end the typing. */
  startRename: () => void;
  /** `name` is null after Escape. `next` is the control that gets the focus, or undefined to stay on the name. */
  rename: (name: string | null, next?: Element | null) => void;
  size: string;
  /** The element that lays out the tiles. */
  grid: HTMLElement;
  /** Moves the tile by this many places. */
  move: (by: number) => void;
  drag: (handle: HTMLElement, event: PointerEvent) => void;
  /** `tool` is the control that keeps the focus. */
  resize: (shape: Partial<TileShape>, tool: string) => void;
  /** The height of the tile now, in pixels. */
  height: () => number;
  /** False when the tile is as high as its content. */
  hasHeight: boolean;
  /** Resizes the tile by its corner to one of `sizes` and any height. */
  dragCorner: (corner: HTMLElement, event: PointerEvent, sizes: string[]) => void;
  remove: () => void;
}

const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };

const SIZES: Record<string, string> = { "": "Normal", wide: "Wide", full: "Full width" };

const useColumns = (grid: HTMLElement): number => {
  const count = () => getComputedStyle(grid).gridTemplateColumns.split(" ").length;
  const [columns, setColumns] = useState(count);
  useEffect(() => {
    const observer = new ResizeObserver(() => setColumns(count()));
    observer.observe(grid);
    return () => observer.disconnect();
  }, [grid]);
  return columns;
};

function NameField({ heading, ownName, end }: { heading: string; ownName: string; end: TileToolsProps["rename"] }) {
  const pressed = useRef(false);
  const afterPress = useRef<() => void>(undefined);
  const ended = useRef(false);
  const endOnce: typeof end = (name, next) => {
    if (ended.current) return;
    ended.current = true;
    end(name, next);
  };
  useEffect(() => {
    const listening = new AbortController();
    const options = { capture: true, signal: listening.signal };
    const release = () => {
      pressed.current = false;
      afterPress.current?.();
    };
    window.addEventListener("pointerdown", () => (pressed.current = true), options);
    window.addEventListener("pointerup", release, options);
    window.addEventListener("pointercancel", release, options);
    return () => listening.abort();
  }, []);
  return (
    <form
      className="-ml-[9.5px] min-w-0 flex-1"
      onSubmit={(event) => {
        event.preventDefault();
        endOnce(new FormData(event.currentTarget).get("name") as string);
      }}
    >
      <Input
        name="name"
        aria-label="Tile name"
        autoComplete="off"
        autoFocus
        className="h-8 selection:bg-accent selection:text-accent-foreground"
        defaultValue={heading}
        placeholder={ownName || "No name"}
        onFocus={(event) => event.target.select()}
        onBlur={(event) => {
          const save = () => endOnce(event.target.value, event.relatedTarget ?? null);
          // Saving replaces the tiles. Doing that during a press would take away the button that was pressed.
          if (pressed.current) afterPress.current = save;
          else save();
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          endOnce(null);
        }}
      />
    </form>
  );
}

/** The row of controls on a tile while its dashboard is being edited. */
export function TileTools({
  name,
  heading,
  ownName,
  startRename,
  rename,
  size,
  grid,
  move,
  drag,
  resize,
  height,
  hasHeight,
  dragCorner,
  remove,
}: TileToolsProps): ReactElement {
  const [renaming, setRenaming] = useState(false);
  const sizes = sizeChoices(useColumns(grid), size);
  const fitContent = () => {
    if (hasHeight) resize({ height: "" }, "corner");
  };
  return (
    <>
      {/* In the space between the border and the name, so that the name lines up with the content. */}
      {!renaming && (
        <Button
          variant="ghost"
          data-tool="move"
          aria-label={`Move ${name}. Use the arrow keys or drag.`}
          title="Drag to move, or use the arrow keys"
          className="absolute -left-[8px] w-[16px] touch-none cursor-grab justify-center border-0 px-0 opacity-0 after:absolute after:inset-y-0 after:right-0 after:-left-2 hover:bg-transparent focus-visible:opacity-100 active:cursor-grabbing pointer-coarse:min-h-10 pointer-coarse:opacity-100 [.home-widget-card:hover_&]:opacity-100"
          onPointerDown={(event) => {
            if (event.button === 0) drag(event.currentTarget, event.nativeEvent);
          }}
          onKeyDown={(event) => {
            const by = STEPS[event.key];
            if (!by) return;
            event.preventDefault();
            move(by);
          }}
        >
          <GripVertical aria-hidden />
        </Button>
      )}
      {renaming ? (
        <NameField
          heading={heading}
          ownName={ownName}
          end={(value, next) => {
            setRenaming(false);
            rename(value, next);
          }}
        />
      ) : (
        <Button
          variant="ghost"
          data-tool="rename"
          aria-label={`Rename ${name}`}
          title="Rename"
          // The padding puts the first line where the tile's heading is, also when the name wraps.
          className="group/name -ml-[6px] min-w-0 flex-1 justify-start gap-1.5 px-1.5 py-[calc((var(--control-h)-20px)/2-1px)] text-left font-[family-name:var(--font-display)] text-[15px] leading-[20px] font-semibold"
          onClick={() => {
            startRename();
            setRenaming(true);
          }}
        >
          <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
          <Pencil
            aria-hidden
            className="shrink-0 text-muted-foreground opacity-0 group-hover/name:opacity-100 group-focus-visible/name:opacity-100 pointer-coarse:opacity-100"
          />
        </Button>
      )}
      {!renaming && sizes.length > 0 && (
        <NativeSelect
          size="sm"
          data-tool="size"
          aria-label={`Size of ${name}`}
          value={size}
          onChange={(event) => resize({ size: event.target.value }, "size")}
        >
          {sizes.map((value) => (
            <NativeSelectOption key={value} value={value}>
              {SIZES[value]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      )}
      <Button
        variant="ghost"
        data-tool="remove"
        aria-label={`Remove ${name}`}
        title="Remove"
        size="icon"
        onClick={remove}
      >
        <X aria-hidden />
      </Button>
      <Button
        variant="ghost"
        data-tool="corner"
        aria-label={`Resize ${name}. Use the arrow keys or drag. Press Enter to fit the content.`}
        title="Drag to resize. Double-click to fit the content."
        className="tiddly-tile-corner"
        onPointerDown={(event) => {
          if (event.button === 0) dragCorner(event.currentTarget, event.nativeEvent, sizes);
        }}
        onDoubleClick={fitContent}
        onKeyDown={(event) => {
          const by = STEPS[event.key];
          if (event.key !== "Enter" && !by) return;
          event.preventDefault();
          if (!by) return fitContent();
          if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            return resize({ height: String(tileHeight(height() + by * HEIGHT_STEP)) }, "corner");
          }
          const next = sizes[sizes.indexOf(size) + by];
          if (next !== undefined) resize({ size: next }, "corner");
        }}
      />
    </>
  );
}
