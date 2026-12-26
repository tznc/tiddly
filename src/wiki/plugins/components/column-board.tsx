import type { DragEvent, ReactNode } from "react";

import { Anchor } from "./anchor";

export type BoardColumn = {
  /** Slug used in `data-tiddly-part="board:column:<id>"`. */
  id: string;
  name: string;
  /** Whether cards may be dropped here. */
  droppable: boolean;
  count: number;
  /** Extra header controls, shown before the count. */
  actions?: ReactNode;
  cards: ReactNode;
};

/** Props that make a card draggable onto a {@link ColumnBoard} using the same `mime`. */
export const dragCardProps = (mime: string, key: string) => ({
  draggable: true,
  onDragStart: (event: DragEvent) => event.dataTransfer.setData(mime, key),
});

/** Kanban-style columns; dropping a card made with {@link dragCardProps} calls `onDrop`. */
export function ColumnBoard({
  columns,
  mime,
  onDrop,
  anchor,
}: {
  columns: BoardColumn[];
  mime: string;
  onDrop: (columnId: string, key: string) => void;
  /** Plugin anchor name rendered after the columns. */
  anchor?: string;
}) {
  return (
    <div className="grid auto-cols-[minmax(9rem,1fr)] grid-flow-col gap-3 overflow-x-auto pb-1">
      {columns.map((column) => (
        <section
          aria-label={column.name}
          className="min-w-0 space-y-2 rounded-md bg-muted/40 p-2"
          data-tiddly-part={`board:column:${column.id}`}
          key={column.id}
          onDragOver={(event) => column.droppable && event.preventDefault()}
          onDrop={(event) => {
            const dragged = event.dataTransfer.getData(mime);
            if (!column.droppable || !dragged) return;
            event.preventDefault();
            onDrop(column.id, dragged);
          }}
        >
          <h3 className="flex items-center gap-2 px-1 text-xs font-medium">
            <span className="flex-1">{column.name}</span>
            {column.actions}
            <span className="text-muted-foreground">{column.count}</span>
          </h3>
          {column.cards}
        </section>
      ))}
      {anchor && <Anchor name={anchor} />}
    </div>
  );
}
