import { Ellipsis, Plus, Undo2 } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";

import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/popover";
import { cn } from "../lib/utils";
import { AddCard } from "./add-card";
import {
  addCard,
  addColumn,
  BOARD_TAG,
  deleteColumn,
  moveCard,
  moveColumn,
  parseBoard,
  removeCard,
  renameColumn,
  type BoardCard,
  type BoardColumn,
  type BoardSource,
} from "./board-core";
import { findCardElement } from "./card-elements";
import { Kanban } from "./kanban";

type Fields = Record<string, unknown>;
type Listener = (changes: Record<string, unknown>) => void;

interface Note {
  fields: Fields;
  isEqual(other: unknown): boolean;
}

export interface BoardWiki {
  getTiddler(title: string): Note | undefined;
  tiddlerExists(title: string): boolean;
  isShadowTiddler(title: string): boolean;
  filterTiddlers(filter: string): string[];
  addTiddler(tiddler: unknown): void;
  deleteTiddler(title: string): void;
  findDraft(title: string): string | undefined;
  getTiddlerBacklinks(title: string): string[];
  getCreationFields(): Fields;
  getModificationFields(): Fields;
  addEventListener(type: "change", listener: Listener): void;
  removeEventListener(type: "change", listener: Listener): void;
}

interface BoardViewProps {
  title: string;
  wiki: BoardWiki;
  Tiddler: new (...parts: unknown[]) => unknown;
  navigate: (title: string) => void;
  /** Renders a board's own text, with working links. Returns a cleanup. */
  renderText: (element: HTMLElement, text: string, type: string) => (() => void) | void;
}

interface UndoStep {
  before: string;
  after: string;
  /** The empty note that this step made for its new card. */
  created?: Note;
}

const UNDO_MAX = 50;
/** Undo steps by board. Kept here because the view is built again each time the board opens. */
const undoSteps = new Map<string, UndoStep[]>();

const readSource = (wiki: BoardWiki, title: string): BoardSource => {
  const fields = wiki.getTiddler(title)?.fields ?? {};
  return { text: String(fields.text ?? ""), type: String(fields.type ?? "") };
};

interface BoardTextProps extends BoardSource {
  render: BoardViewProps["renderText"];
}

function BoardText({ text, type, render }: BoardTextProps): ReactElement | null {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(render);
  latest.current = render;
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const cleanup = latest.current(element, text, type);
    return () => {
      cleanup?.();
      element.replaceChildren();
    };
  }, [text, type]);
  return text ? <div className="break-words px-1 text-xs text-muted-foreground" ref={ref} /> : null;
}

function Menu({ label, items }: { label: string; items: [name: string, run: () => void][] }): ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger asChild>
        <Button aria-label={label} className="p-0.5" type="button" variant="ghost">
          <Ellipsis aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-72 w-48 overflow-y-auto p-1">
        {items.map(([name, run]) => (
          <Button
            className="w-full justify-start break-words px-2 py-1 text-left text-xs"
            key={name}
            onClick={() => {
              setOpen(false);
              run();
            }}
            type="button"
            variant="ghost"
          >
            {name}
          </Button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

function ColumnName({ value, onDone }: { value: string; onDone: (name: string | null) => void }): ReactElement {
  const [name, setName] = useState(value);
  return (
    <Input
      aria-label="Column name"
      autoFocus
      className="h-7 text-xs"
      onBlur={() => onDone(name)}
      onChange={(event) => setName(event.target.value)}
      onFocus={(event) => event.target.select()}
      onKeyDown={(event) => {
        if (event.key === "Enter") onDone(name);
        if (event.key === "Escape") onDone(null);
      }}
      placeholder="Column name"
      value={name}
    />
  );
}

/** Draws a board tiddler. Every edit changes only the board's text, never a card's note. */
export function BoardView({ title, wiki, Tiddler, navigate, renderText }: BoardViewProps): ReactElement {
  const [version, setVersion] = useState(0);
  /** The column whose name is being typed; "" for a new one. */
  const [naming, setNaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<BoardColumn | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  const addColumnButton = useRef<HTMLButtonElement>(null);
  /** The menu button of the column that the delete question is about. */
  const askedFrom = useRef<HTMLElement | null>(null);
  const source = readSource(wiki, title);
  const { text, type } = source;
  const board = useMemo(() => parseBoard({ text, type }), [text, type]);
  const steps = undoSteps.get(title) ?? [];
  const canUndo = steps[steps.length - 1]?.after === text;

  const shown = useRef(new Set<string>());
  shown.current = new Set([title, ...board.columns.flatMap((column) => column.cards.map((card) => card.title))]);
  useEffect(() => {
    const onChange: Listener = (changes) => {
      if (Object.keys(changes).some((changed) => shown.current.has(changed))) setVersion((count) => count + 1);
    };
    wiki.addEventListener("change", onChange);
    return () => wiki.removeEventListener("change", onChange);
  }, [wiki]);

  const write = (next: string) => {
    wiki.addTiddler(new Tiddler(wiki.getTiddler(title), { title, text: next }, wiki.getModificationFields()));
    setVersion((count) => count + 1);
  };
  /** Applies a change to the board's text as it is now, which may be newer than what is drawn. */
  const edit = (change: (current: BoardSource) => string, created?: Note) => {
    const current = readSource(wiki, title);
    const after = change(current);
    if (after === current.text) return;
    const valid = steps[steps.length - 1]?.after === current.text ? steps : [];
    undoSteps.set(title, [...valid, { before: current.text, after, created }].slice(-UNDO_MAX));
    write(after);
  };
  /** Moves focus to `target` if a redraw took it away. */
  const rescueFocus = (target: () => HTMLElement | null | undefined) =>
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) (target() ?? undoButton.current)?.focus();
    });
  const undo = () => {
    const last = steps[steps.length - 1];
    if (last?.after !== readSource(wiki, title).text) return;
    undoSteps.set(title, steps.slice(0, -1));
    const card = document.activeElement?.getAttribute("data-kanban-card");
    write(last.before);
    const name = String(last.created?.fields.title ?? "");
    const unused = name && !wiki.findDraft(name) && !wiki.getTiddlerBacklinks(name).length;
    if (unused && wiki.getTiddler(name)?.isEqual(last.created)) wiki.deleteTiddler(name);
    rescueFocus(() => (card ? findCardElement(root.current, card) : null));
  };
  const editAndOfferUndo = (change: (current: BoardSource) => string) => {
    edit(change);
    rescueFocus(() => null);
  };

  const add = (column: BoardColumn, name: string): string | null => {
    const now = parseBoard(readSource(wiki, title));
    if (now.columns.some((entry) => entry.cards.some((card) => card.title === name))) {
      return `“${name}” is already on this board.`;
    }
    const isNew = !wiki.tiddlerExists(name) && !wiki.isShadowTiddler(name);
    if (isNew) {
      wiki.addTiddler(new Tiddler(wiki.getCreationFields(), { title: name, text: "" }, wiki.getModificationFields()));
    }
    edit((current) => addCard(current, column.key, name), isNew ? wiki.getTiddler(name) : undefined);
    return null;
  };

  const cardContent = (card: BoardCard, column: BoardColumn): ReactNode => {
    const note = wiki.getTiddler(card.title);
    const tags = note?.fields.tags;
    return (
      <div className="flex items-start gap-1 p-2">
        <div className="min-w-0 flex-1 space-y-0.5 py-0.5">
          <p className="line-clamp-4 break-words font-medium" title={card.title}>
            {card.title}
          </p>
          {card.note && <p className="whitespace-pre-wrap break-words text-muted-foreground">{card.note}</p>}
          {!note && !wiki.isShadowTiddler(card.title) && <p className="text-muted-foreground">No note yet</p>}
          {Array.isArray(tags) && tags.includes(BOARD_TAG) && <p className="text-muted-foreground">Board</p>}
        </div>
        <Menu
          items={[
            ...board.columns
              .filter((entry) => entry !== column)
              .map((entry): [string, () => void] => [
                `Move to ${entry.name}`,
                () => {
                  edit((current) => moveCard(current, card.key, entry.key, entry.cards.length));
                  rescueFocus(() => findCardElement(root.current, card.key));
                },
              ]),
            ["Remove from board", () => editAndOfferUndo((current) => removeCard(current, card.key))],
          ]}
          label={`Card actions for ${card.title}`}
        />
      </div>
    );
  };

  const nameColumn = (name: string | null) => {
    const index = naming ? board.columns.findIndex((column) => column.key === naming) : board.columns.length;
    if (name !== null) edit((current) => (naming ? renameColumn(current, naming, name) : addColumn(current, name)));
    setNaming(null);
    rescueFocus(() => {
      const menus = root.current?.querySelectorAll<HTMLElement>('[aria-label^="Column actions for "]');
      return menus?.[index] ?? addColumnButton.current;
    });
  };
  const askToDelete = (column: BoardColumn, index: number) => {
    askedFrom.current =
      root.current?.querySelectorAll<HTMLElement>('[aria-label^="Column actions for "]')[index] ?? null;
    setDeleting(column);
  };
  const columnMenu = (column: BoardColumn, index: number): [string, () => void][] => [
    ["Rename", () => setNaming(column.key)],
    ...(index > 0
      ? [["Move left", () => edit((current) => moveColumn(current, column.key, index - 1))] as [string, () => void]]
      : []),
    ...(index < board.columns.length - 1
      ? [["Move right", () => edit((current) => moveColumn(current, column.key, index + 1))] as [string, () => void]]
      : []),
    [
      "Delete column",
      () =>
        column.cards.length || column.text
          ? askToDelete(column, index)
          : editAndOfferUndo((current) => deleteColumn(current, column.key)),
    ],
  ];

  // Dragging redraws the columns under the pointer only, so their contents are built once per change.
  const columns = useMemo(
    () =>
      board.columns.map((column, index) => ({
        id: column.key,
        part: column.name.toLowerCase().replace(/\s+/g, "-"),
        name: column.name,
        droppable: true,
        title: naming === column.key ? <ColumnName onDone={nameColumn} value={column.name} /> : undefined,
        actions: <Menu items={columnMenu(column, index)} label={`Column actions for ${column.name}`} />,
        intro: <BoardText render={renderText} text={column.text} type={type} />,
        footer: <AddCard board={title} onAdd={(name) => add(column, name)} wiki={wiki} />,
        cards: column.cards.map((card) => ({
          id: card.key,
          name: card.title,
          content: cardContent(card, column),
          onOpen: () => navigate(card.title),
        })),
      })),
    [board, version, naming, title],
  );

  return (
    <div
      className="tiddly-board tiddly-wide space-y-2"
      onKeyDown={(event) => {
        const typing = (event.target as Element).closest("input, textarea");
        if (typing || event.key.toLowerCase() !== "z" || !(event.metaKey || event.ctrlKey) || event.shiftKey) return;
        event.preventDefault();
        undo();
      }}
      ref={root}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <BoardText render={renderText} text={board.intro} type={type} />
        </div>
        <Button
          aria-disabled={!canUndo}
          className="gap-1 px-2 py-1 text-xs"
          disabled={!canUndo}
          onClick={undo}
          ref={undoButton}
          type="button"
          variant="ghost"
        >
          <Undo2 aria-hidden />
          Undo
        </Button>
      </div>
      <Kanban
        columns={columns}
        onMove={(card, column, index) => edit((current) => moveCard(current, card, column, index))}
      >
        <div className={cn("w-48 shrink-0", !board.columns.length && "w-64")}>
          {naming === "" ? (
            <ColumnName onDone={nameColumn} value="" />
          ) : (
            <Button
              className="w-full justify-start gap-1 px-2 py-1.5 text-xs"
              onClick={() => setNaming("")}
              ref={addColumnButton}
              type="button"
              variant="ghost"
            >
              <Plus aria-hidden />
              Add column
            </Button>
          )}
        </div>
      </Kanban>
      <Dialog onOpenChange={(open) => !open && setDeleting(null)} open={deleting !== null}>
        <DialogContent
          className="sm:max-w-md"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            (askedFrom.current?.isConnected ? askedFrom.current : undoButton.current)?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>Delete “{deleting?.name}”?</DialogTitle>
            <DialogDescription>
              {deleting?.cards.length === 1 && "Its card leaves the board. The note stays in your wiki. "}
              {deleting && deleting.cards.length > 1 && "Its cards leave the board. The notes stay in your wiki. "}
              {deleting?.text && "The text in this column is deleted."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="border-t-0 pt-0">
            <Button className="justify-center" onClick={() => setDeleting(null)} type="button">
              Cancel
            </Button>
            <Button
              className="justify-center text-destructive"
              onClick={() => {
                const key = deleting?.key ?? "";
                setDeleting(null);
                editAndOfferUndo((current) => deleteColumn(current, key));
              }}
              type="button"
            >
              Delete column
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
