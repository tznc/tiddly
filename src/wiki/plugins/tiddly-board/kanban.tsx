import { memo, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";

import { Anchor } from "../components/anchor";
import { cn } from "../lib/utils";
import { CARD, cardId, findCardElement, type Drop } from "./card-elements";

export interface KanbanCard {
  id: string;
  name: string;
  content: ReactNode;
  className?: string;
  /** Extra attributes, such as `data-tiddly-part`. */
  attributes?: Record<string, string>;
  /** A click on the card, or Enter while it has focus. */
  onOpen: () => void;
}

export interface KanbanColumn {
  id: string;
  /** Slug used in `data-tiddly-part="board:column:<part>"`. */
  part: string;
  name: string;
  /** Whether cards may be dropped here. */
  droppable: boolean;
  cards: KanbanCard[];
  /** Shown in place of the name. */
  title?: ReactNode;
  /** Header controls after the count. */
  actions?: ReactNode;
  /** Between the header and the cards. */
  intro?: ReactNode;
  /** After the cards. */
  footer?: ReactNode;
}

interface KanbanProps {
  columns: KanbanColumn[];
  /** `index` is the card's new place among the column's other cards. */
  onMove: (card: string, column: string, index: number) => void;
  /** The board keeps its cards in an order of its own, so they only move between columns. */
  sorted?: boolean;
  /** Plugin anchor rendered after the columns. */
  anchor?: string;
  /** Last item of the row, such as an "Add column" button. */
  children?: ReactNode;
}

const ColumnView = memo(function ColumnView({ column }: { column: KanbanColumn }) {
  return (
    <section
      aria-label={column.name}
      className="flex min-w-64 max-w-md flex-1 flex-col gap-2 rounded-md bg-muted/40 p-2"
      data-kanban-column={column.id}
      data-kanban-droppable={column.droppable}
      data-tiddly-part={`board:column:${column.part}`}
    >
      <div className="flex min-h-7 items-center gap-1 px-1 text-xs">
        {column.title ?? <h3 className="min-w-0 flex-1 break-words font-medium">{column.name}</h3>}
        <span className="text-muted-foreground">{column.cards.length}</span>
        {column.actions}
      </div>
      {column.intro}
      <div className="min-h-2 max-h-[calc(100dvh-16rem)] space-y-2 overflow-y-auto p-0.5" data-kanban-list role="list">
        {column.cards.map((card) => (
          <div key={card.id} role="presentation">
            <div
              aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight"
              aria-label={card.name}
              className={cn(
                "rounded-lg border bg-card text-xs text-card-foreground shadow-sm outline-none [-webkit-touch-callout:none] focus-visible:ring-2 focus-visible:ring-ring",
                card.className,
              )}
              data-kanban-card={card.id}
              role="listitem"
              tabIndex={0}
              {...card.attributes}
            >
              {card.content}
            </div>
          </div>
        ))}
      </div>
      {column.footer}
    </section>
  );
});

/**
 * Columns of cards that move by keyboard: arrow keys walk between cards, and Alt with an arrow
 * key moves the focused one.
 */
export function Kanban({ columns, onMove, sorted = false, anchor, children }: KanbanProps) {
  const root = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState("");
  /** A moved card is a new element in its new column, so it needs its focus back. */
  const refocus = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (!refocus.current) return;
    const card = findCardElement(root.current, refocus.current);
    if (!card || card === document.activeElement) return;
    refocus.current = null;
    card.focus();
  });

  const move = (id: string, drop: Drop) => {
    const target = columns.find((column) => column.id === drop.column);
    const card = columns.flatMap((column) => column.cards).find((entry) => entry.id === id);
    if (!target || !card) return;
    onMove(id, drop.column, drop.index);
    const total = target.cards.filter((entry) => entry.id !== id).length + 1;
    setStatus(`${card.name} moved to ${target.name}${sorted ? "" : `, ${drop.index + 1} of ${total}`}`);
  };

  const onClick = (event: MouseEvent) => {
    const target = event.target as Element;
    const card = target.closest(CARD);
    if (!card || !root.current?.contains(card) || target.closest("button, a, input, textarea")) return;
    columns
      .flatMap((column) => column.cards)
      .find((entry) => entry.id === cardId(card))
      ?.onOpen();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const element = event.target as HTMLElement;
    refocus.current = null;
    if (!element.matches(CARD)) return;
    const id = cardId(element);
    const at = columns.findIndex((column) => column.cards.some((card) => card.id === id));
    const row = columns[at]?.cards.findIndex((card) => card.id === id) ?? -1;
    if (row < 0) return;
    if (event.key === "Enter") return columns[at].cards[row].onOpen();

    const sideways = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    const vertical = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (!sideways && !vertical) return;
    event.preventDefault();
    const usable = (column: KanbanColumn) => (event.altKey ? column.droppable : column.cards.length > 0);
    let next = at;
    if (sideways) {
      do next += sideways;
      while (columns[next] && !usable(columns[next]));
    }
    const target = columns[next];
    if (!target) return;
    const index = row + (vertical ?? 0);
    if (!event.altKey) {
      const card = target.cards[Math.min(index, target.cards.length - 1)];
      if (card) findCardElement(root.current, card.id)?.focus();
      return;
    }
    if (vertical && (sorted || index < 0 || index >= target.cards.length)) return;
    refocus.current = id;
    move(id, { column: target.id, index: Math.min(index, target.cards.length) });
  };

  return (
    <div className="relative">
      <div
        className="flex items-stretch gap-3 overflow-x-auto p-0.5 pb-2 [&>[data-tiddly-anchor]>*]:min-w-64 [&>[data-tiddly-anchor]>*]:max-w-md [&>[data-tiddly-anchor]>*]:flex-1"
        onClickCapture={onClick}
        onKeyDown={onKeyDown}
        onPointerDown={() => (refocus.current = null)}
        ref={root}
      >
        {columns.map((column) => (
          <ColumnView column={column} key={column.id} />
        ))}
        {anchor && <Anchor name={anchor} />}
        {children}
      </div>
      <p className="sr-only" role="status">
        {status}
      </p>
    </div>
  );
}
