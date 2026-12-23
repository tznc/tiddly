import { GripVertical, X } from "lucide-react";
import { useEffect, useState, type ReactElement } from "react";

import { Button } from "../components/ui/button";
import { NativeSelect, NativeSelectOption } from "../components/ui/native-select";
import { sizeChoices } from "./dashboard-core";

export interface TileToolsProps {
  name: string;
  size: string;
  /** The element that lays out the tiles. */
  grid: HTMLElement;
  /** Moves the tile by this many places. */
  move: (by: number) => void;
  drag: (handle: HTMLElement, event: PointerEvent) => void;
  resize: (size: string) => void;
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

/** The row of controls on a tile while its dashboard is being edited. */
export function TileTools({ name, size, grid, move, drag, resize, remove }: TileToolsProps): ReactElement {
  const sizes = sizeChoices(useColumns(grid), size);
  return (
    <>
      <Button
        variant="ghost"
        data-tool="move"
        aria-label={`Move ${name}. Use the arrow keys or drag.`}
        title="Drag to move, or use the arrow keys"
        className="touch-none cursor-grab px-2 active:cursor-grabbing pointer-coarse:min-h-10 pointer-coarse:min-w-10"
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
      <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
      {sizes.length > 0 && (
        <NativeSelect
          size="sm"
          data-tool="size"
          aria-label={`Size of ${name}`}
          value={size}
          onChange={(event) => resize(event.target.value)}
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
        className="px-2 pointer-coarse:min-h-10 pointer-coarse:min-w-10"
        onClick={remove}
      >
        <X aria-hidden />
      </Button>
    </>
  );
}
