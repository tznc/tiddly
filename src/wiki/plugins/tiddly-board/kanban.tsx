import {
  memo,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from "react";

import { Anchor } from "../components/anchor";
import { cn } from "../lib/utils";
import { useCardDrag } from "./card-drag";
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
  className?: string;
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

export interface KanbanHandle {
  /** Moves a card as a drag does, and says where it went. */
  move: (card: string, drop: Drop) => void;
  /** Says a change in the board's status line. */
  say: (text: string) => void;
}

interface KanbanProps {
  handle?: Ref<KanbanHandle>;
  columns: KanbanColumn[];
  /**
   * `index` is the card's new place among the column's other cards. Return the card's new id if the
   * move changed it, or null if nothing moved.
   */
  onMove: (card: string, column: string, index: number) => string | null | void;
  /** The board keeps its cards in an order of its own, so they only move between columns. */
  sorted?: boolean;
  /** Plugin anchor rendered after the columns. */
  anchor?: string;
  /** Last item of the row, such as an "Add column" button. */
  children?: ReactNode;
}

const DropLine = () => (
  <div aria-hidden className="relative h-0" data-kanban-drop>
    <div className="absolute inset-x-0 -top-1 h-0.5 rounded-full bg-primary" />
  </div>
);

interface ColumnViewProps {
  column: KanbanColumn;
  /** Where the dragged card would land in this column. */
  dropIndex: number | null;
  dragged: string | null;
  sorted: boolean;
}

const ColumnView = memo(function ColumnView({ column, dropIndex, dragged, sorted }: ColumnViewProps) {
  let place = 0;
  return (
    <section
      aria-label={column.name}
      className={cn(
        "flex min-w-52 max-w-md flex-1 flex-col gap-2 rounded-md bg-muted/40 p-2",
        dropIndex !== null && "bg-accent",
        column.className,
      )}
      data-kanban-column={column.id}
      data-kanban-droppable={column.droppable}
      data-tiddly-part={`board:column:${column.part}`}
    >
      <div className="flex min-h-7 items-center gap-1 px-1 text-[14px] leading-snug">
        {column.title ?? <h3 className="min-w-0 flex-1 break-words font-medium">{column.name}</h3>}
        <span className="text-[12px] text-muted-foreground">{column.cards.length}</span>
        {column.actions}
      </div>
      {column.intro}
      <div
        className="min-h-2 max-h-[calc(100dvh-16rem)] space-y-2 overflow-y-auto px-0.5 py-1"
        data-kanban-list
        role="list"
      >
        {column.cards.map((card) => {
          const line = !sorted && card.id !== dragged && place++ === dropIndex;
          return (
            <div key={card.id} role="presentation">
              {line && <DropLine />}
              <div
                aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight"
                aria-label={card.name}
                className={cn(
                  "cursor-grab select-none rounded-lg border bg-card text-[14px] leading-snug text-card-foreground shadow-sm outline-none [-webkit-touch-callout:none] focus-visible:ring-2 focus-visible:ring-ring",
                  card.className,
                  card.id === dragged && "opacity-40",
                )}
                data-kanban-card={card.id}
                role="listitem"
                tabIndex={0}
                {...card.attributes}
              >
                {card.content}
              </div>
            </div>
          );
        })}
        {!sorted && dropIndex !== null && dropIndex >= place && <DropLine />}
      </div>
      {column.footer}
    </section>
  );
});

/**
 * Columns of cards that move by mouse, by touch (after a short hold) and by keyboard: arrow keys
 * walk between cards, and Alt with an arrow key moves the focused one.
 */
export function Kanban({ columns, onMove, handle, sorted = false, anchor, children }: KanbanProps) {
  const root = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState({ text: "", count: 0 });
  const say = (text: string) => setStatus(({ count }) => ({ text, count: count + 1 }));
  /** A moved card is a new element in its new column, so it needs its focus back. */
  const refocus = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (!refocus.current) return;
    const card = findCardElement(root.current, refocus.current);
    if (!card) return;
    // Done even if the card kept its focus, or a later redraw would take focus from wherever it is then.
    refocus.current = null;
    card.focus();
  });

  const move = (id: string, drop: Drop) => {
    const target = columns.find((column) => column.id === drop.column);
    const card = columns.flatMap((column) => column.cards).find((entry) => entry.id === id);
    if (!target || !card) return;
    const moved = onMove(id, drop.column, drop.index);
    if (moved === null) return;
    if (moved) refocus.current = moved;
    const total = target.cards.filter((entry) => entry.id !== id).length + 1;
    say(`${card.name} moved to ${target.name}${sorted ? "" : `, ${drop.index + 1} of ${total}`}`);
  };
  useImperativeHandle(handle, () => ({ move, say }));
  const { drag, onPointerDown, takeClick } = useCardDrag(root, (id, drop) => {
    refocus.current = id;
    move(id, drop);
  });

  const onClick = (event: MouseEvent) => {
    const target = event.target as Element;
    const card = target.closest(CARD);
    // A click from the keyboard has a detail of 0, and never ends a drag.
    if (takeClick() && event.detail !== 0) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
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
        className="flex items-stretch gap-3 overflow-x-auto p-0.5 pb-2 [&>[data-tiddly-anchor]>*]:min-w-52 [&>[data-tiddly-anchor]>*]:max-w-md [&>[data-tiddly-anchor]>*]:flex-1"
        onClickCapture={onClick}
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          refocus.current = null;
          onPointerDown(event);
        }}
        ref={root}
      >
        {columns.map((column) => (
          <ColumnView
            column={column}
            dragged={drag?.card ?? null}
            dropIndex={drag?.drop?.column === column.id ? drag.drop.index : null}
            key={column.id}
            sorted={sorted}
          />
        ))}
        {anchor && <Anchor name={anchor} />}
        {children}
      </div>
      <p className="sr-only" role="status">
        {/* A new element each time, so the same words are read out again. */}
        <span key={status.count}>{status.text}</span>
      </p>
    </div>
  );
}
