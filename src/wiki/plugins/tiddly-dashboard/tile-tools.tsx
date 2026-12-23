import { GripVertical, X } from "lucide-react";
import type { ReactElement } from "react";

import { Button } from "../components/ui/button";
import { NativeSelect, NativeSelectOption } from "../components/ui/native-select";

export interface TileToolsProps {
  name: string;
  size: string;
  /** Moves the tile by this many places. */
  move: (by: number) => void;
  drag: (handle: HTMLElement, event: PointerEvent) => void;
  resize: (size: string) => void;
  remove: () => void;
}

const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };

/** The row of controls on a tile while its dashboard is being edited. */
export function TileTools({ name, size, move, drag, resize, remove }: TileToolsProps): ReactElement {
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
      <NativeSelect
        size="sm"
        data-tool="size"
        aria-label={`Size of ${name}`}
        value={size}
        onChange={(event) => resize(event.target.value)}
      >
        <NativeSelectOption value="">Normal</NativeSelectOption>
        <NativeSelectOption value="wide">Wide</NativeSelectOption>
        <NativeSelectOption value="full">Full width</NativeSelectOption>
      </NativeSelect>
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
