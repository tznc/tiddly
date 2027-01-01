import { Ellipsis, Plus, Undo2 } from "lucide-react";
import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui";
import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";

import { Button } from "../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { Input } from "../components/ui/input";
import { confirmInWiki } from "../lib/confirm";
import { SAVE_NOW_EVENT, sendOnLeave } from "../lib/save-now";
import { cn } from "../lib/utils";
import { parseStore, TRASH_STORE_TITLE } from "../tiddly-trash/trash-core";
import { AddCard, titleKey } from "./add-card";
import {
  addCard,
  addColumn,
  BOARD_TAG,
  deleteColumn,
  describeColumn,
  MARKDOWN,
  moveCard,
  moveColumn,
  parseBoard,
  removeCard,
  renameColumn,
  type Board,
  type BoardCard,
  type BoardColumn,
  type BoardSource,
} from "./board-core";
import { ColumnDescription } from "./column-description";
import { findCardElement } from "./card-elements";
import { Kanban, type KanbanHandle } from "./kanban";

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

export interface BoardViewProps {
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
const TRASH_OFF = "$:/config/Plugins/Disabled/$:/plugins/tiddly-app-trash";
/** Undo steps by board. Kept here because the view is built again each time the board opens. */
const undoSteps = new Map<string, UndoStep[]>();

const readSource = (wiki: BoardWiki, title: string): BoardSource => {
  const fields = wiki.getTiddler(title)?.fields ?? {};
  return { text: String(fields.text ?? ""), type: String(fields.type ?? "") };
};

/** The titles of the notes that Trash holds, tree cards included. None while the Trash plugin is off. */
const trashedTitles = (wiki: BoardWiki): Set<string> => {
  if (wiki.getTiddler(TRASH_OFF)?.fields.text === "yes") return new Set();
  const { items } = parseStore(String(wiki.getTiddler(TRASH_STORE_TITLE)?.fields.text ?? ""));
  return new Set(
    Object.entries(items).flatMap(([key, item]) => {
      // An entry without fields cannot be restored.
      if (!item?.fields) return [];
      const cards = Array.isArray(item.cards) ? item.cards : [];
      return [item.fields.title || key, ...cards.map((card) => card?.title)].filter(
        (title) => typeof title === "string",
      );
    }),
  );
};

const findColumnText = (board: Board, key: string) => board.columns.find((column) => column.key === key)?.text;

interface BoardTextProps extends BoardSource {
  render: BoardViewProps["renderText"];
}

// The page's styles take the marks off lists and links. Wide code and pictures stay in their column.
const TEXT_CLASS = [
  "break-words px-1 text-[12px] text-foreground [&_a]:underline [&_pre]:overflow-x-auto [&_:is(img,svg)]:max-w-full",
  "[&_:is(ul,ol)]:pl-5 [&_ul]:list-disc [&_ul_ul]:list-[circle] [&_ol]:list-decimal",
].join(" ");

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
  return text ? <div className={TEXT_CLASS} ref={ref} /> : null;
}

/** A menu whose last entry, the destructive one, is set apart. */
function Menu({ label, items }: { label: string; items: [name: string, run: () => void][] }): ReactElement {
  const trigger = useRef<HTMLButtonElement>(null);
  const picked = useRef<(() => void) | null>(null);
  const [open, setOpen] = useState(false);
  // Whether the menu was open when a finger or pen went down on the trigger; null for a mouse.
  const openAtTouch = useRef<boolean | null>(null);
  return (
    <DropdownMenu modal={false} onOpenChange={setOpen} open={open}>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label={label}
          // The trigger opens on pointerdown, which a finger also sends when it starts to scroll.
          // A finger or pen opens on click instead, which a scroll never sends.
          onClick={() => {
            if (openAtTouch.current !== null) setOpen(!openAtTouch.current);
            openAtTouch.current = null;
          }}
          onPointerDown={(event) => {
            openAtTouch.current = event.pointerType === "mouse" ? null : open;
            if (event.pointerType !== "mouse") event.preventDefault();
          }}
          ref={trigger}
          size="icon"
          type="button"
          variant="ghost"
        >
          <Ellipsis aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-48"
        collisionPadding={8}
        // The entry runs after the menu has closed, so the menu cannot take the focus back from
        // the field or dialog that the entry opens.
        onCloseAutoFocus={(event) => {
          const run = picked.current;
          picked.current = null;
          if (!run) return;
          event.preventDefault();
          trigger.current?.focus();
          flushSync(run);
        }}
      >
        {items.map(([name, run], index) => {
          const last = index === items.length - 1;
          return (
            // Two columns of a hand-written board can have the same name.
            <Fragment key={index}>
              {last && index > 0 && <DropdownMenuPrimitive.Separator className="-mx-1 my-1 h-px bg-border" />}
              <DropdownMenuItem
                className={cn(
                  "pointer-coarse:min-h-(--control-h) [overflow-wrap:anywhere]",
                  last && "text-destructive focus:text-destructive",
                )}
                onSelect={() => (picked.current = run)}
              >
                {name}
              </DropdownMenuItem>
            </Fragment>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface ColumnNameProps {
  value: string;
  /** The names of the other columns. */
  others: string[];
  onDone: (name: string | null) => void;
}

function ColumnName({ value, others, onDone }: ColumnNameProps): ReactElement {
  const [name, setName] = useState(value);
  const [problem, setProblem] = useState("");
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  // A new column is scrolled to smoothly. The browser would jump to its field first.
  useLayoutEffect(() => input.current?.focus({ preventScroll: !value }), []);
  const save = () => {
    const typed = name.replace(/\s+/g, " ").trim();
    if (typed === value || !others.includes(typed)) onDone(name);
    else setProblem(`Another column is already called “${typed}”.`);
  };
  return (
    <div className="min-w-0 flex-1">
      <Input
        aria-describedby={problem ? id : undefined}
        aria-invalid={Boolean(problem)}
        aria-label="Column name"
        className="h-7 text-[14px] pointer-coarse:h-(--control-h) md:text-[14px]"
        onBlur={save}
        onChange={(event) => {
          setName(event.target.value);
          setProblem("");
        }}
        onFocus={(event) => event.target.select()}
        onKeyDown={(event) => {
          // These keys belong to an input method while it converts what was typed.
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === "Enter") save();
          if (event.key === "Escape") onDone(null);
        }}
        placeholder="Column name"
        ref={input}
        value={name}
      />
      {problem && (
        <p className="px-1 pt-1 text-[12px] text-destructive" id={id} role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

const TEXT_TYPES = ["", "text/vnd.tiddlywiki", MARKDOWN, "text/markdown"];

/** Why `title` cannot be shown as a board, or null if it can. */
export const boardProblem = (wiki: BoardWiki, title: string): string | null => {
  const note = wiki.getTiddler(title);
  if (!note) return `There is no note called “${title}”.`;
  return TEXT_TYPES.includes(String(note.fields.type ?? "")) ? null : "This note is not a board.";
};

/** Draws a board tiddler, or says why there is none. */
export function BoardView(props: BoardViewProps): ReactElement {
  const { title, wiki } = props;
  const [, setChanges] = useState(0);
  useEffect(() => {
    const onChange: Listener = (changes) => {
      if (title in changes) setChanges((count) => count + 1);
    };
    wiki.addEventListener("change", onChange);
    return () => wiki.removeEventListener("change", onChange);
  }, [title, wiki]);
  const problem = boardProblem(wiki, title);
  if (!problem) return <BoardColumns {...props} />;
  return <p className="tiddly-board text-xs text-muted-foreground">{problem}</p>;
}

/** Every edit changes only the board's text, never a card's note. */
function BoardColumns({ title, wiki, Tiddler, navigate, renderText }: BoardViewProps): ReactElement {
  const [version, setVersion] = useState(0);
  /** The column whose name is being typed; "" for a new one. */
  const [naming, setNaming] = useState<string | null>(null);
  /** The column whose description is being typed. */
  const [describing, setDescribing] = useState<string | null>(null);
  /** The board's text after the last save of that description. */
  const described = useRef<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  const addColumnButton = useRef<HTMLButtonElement>(null);
  const kanban = useRef<KanbanHandle>(null);
  const source = readSource(wiki, title);
  const { text, type } = source;
  const board = useMemo(() => parseBoard({ text, type }), [text, type]);
  const steps = undoSteps.get(title) ?? [];
  const canUndo = steps[steps.length - 1]?.after === text;

  const shown = useRef(new Set<string>());
  shown.current = new Set([title, ...board.columns.flatMap((column) => column.cards.map((card) => card.title))]);
  useEffect(() => {
    const onChange: Listener = (changes) => {
      const redraws = (changed: string) =>
        shown.current.has(changed) || changed === TRASH_STORE_TITLE || changed === TRASH_OFF;
      if (Object.keys(changes).some(redraws)) setVersion((count) => count + 1);
    };
    wiki.addEventListener("change", onChange);
    return () => wiki.removeEventListener("change", onChange);
  }, [wiki]);

  const write = (next: string) => {
    wiki.addTiddler(new Tiddler(wiki.getTiddler(title), { title, text: next }, wiki.getModificationFields()));
    setVersion((count) => count + 1);
  };
  /**
   * Applies a change to the board's text as it is now, which may be newer than what is drawn.
   * Returns whether the text changed.
   */
  const edit = (change: (current: BoardSource) => string, created?: Note) => {
    const current = readSource(wiki, title);
    const after = change(current);
    if (after === current.text) return false;
    const all = undoSteps.get(title) ?? [];
    const valid = all[all.length - 1]?.after === current.text ? all : [];
    undoSteps.set(title, [...valid, { before: current.text, after, created }].slice(-UNDO_MAX));
    write(after);
    return true;
  };
  /** Returns the card's key at its new place: moving one of two cards for a note renumbers them. */
  const move = (key: string, column: string, index: number) => {
    if (!edit((current) => moveCard(current, key, column, index))) return null;
    const columns = parseBoard(readSource(wiki, title)).columns;
    return columns.find((entry) => entry.key === column)?.cards[index]?.key;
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
    kanban.current?.say("Change undone");
    const name = String(last.created?.fields.title ?? "");
    const unused = name && !wiki.findDraft(name) && !wiki.getTiddlerBacklinks(name).length;
    if (unused && wiki.getTiddler(name)?.isEqual(last.created)) wiki.deleteTiddler(name);
    rescueFocus(() => (card ? findCardElement(root.current, card) : null));
  };
  const editAndOfferUndo = (change: (current: BoardSource) => string, said: string) => {
    if (edit(change)) kanban.current?.say(said);
    rescueFocus(() => null);
  };

  const columnMenuButton = (index: number) =>
    root.current?.querySelectorAll<HTMLElement>('[aria-label^="Column actions for "]')[index];
  const shiftColumn = (column: BoardColumn, to: number) => {
    if (edit((current) => moveColumn(current, column.key, to))) {
      kanban.current?.say(`Column ${column.name} moved to ${to + 1} of ${board.columns.length}`);
    }
    rescueFocus(() => columnMenuButton(to));
  };

  const add = (column: BoardColumn, name: string): string | null => {
    const now = parseBoard(readSource(wiki, title));
    const isNew = !wiki.tiddlerExists(name) && !wiki.isShadowTiddler(name);
    // Titles that differ only in case would be the same file on most disks.
    const wanted = titleKey(name);
    const there = now.columns
      .flatMap((entry) => entry.cards)
      .find((card) => card.title === name || (isNew && titleKey(card.title) === wanted));
    if (there) return `“${there.title}” is already on this board.`;
    const trashed = isNew && [...trashedTitles(wiki)].find((entry) => titleKey(entry) === wanted);
    if (trashed) return `“${trashed}” is in Trash. Restore it first.`;
    if (isNew) {
      wiki.addTiddler(new Tiddler(wiki.getCreationFields(), { title: name, text: "" }, wiki.getModificationFields()));
    }
    edit((current) => addCard(current, column.key, name), isNew ? wiki.getTiddler(name) : undefined);
    const cards = parseBoard(readSource(wiki, title)).columns.flatMap((entry) => entry.cards);
    const key = cards.find((card) => card.title === name)?.key;
    // "instant" also where a stylesheet asks for smooth scrolling, so nothing moves under reduced motion.
    if (key) {
      requestAnimationFrame(() =>
        findCardElement(root.current, key)?.scrollIntoView?.({
          behavior: "instant",
          block: "nearest",
          inline: "nearest",
        }),
      );
    }
    return null;
  };

  const cardContent = (card: BoardCard, column: BoardColumn, trashed: Set<string>): ReactNode => {
    const note = wiki.getTiddler(card.title);
    const tags = note?.fields.tags;
    return (
      <div className="flex items-start gap-1 p-2">
        <div className="min-w-0 flex-1 space-y-0.5 py-0.5">
          <p className="line-clamp-4 break-words font-medium" title={card.title}>
            {card.title}
          </p>
          {card.note && (
            <p className="whitespace-pre-wrap break-words text-[12px] text-muted-foreground">{card.note}</p>
          )}
          {!note && !wiki.isShadowTiddler(card.title) && (
            <p className="text-[12px] text-muted-foreground">{trashed.has(card.title) ? "In Trash" : "No note yet"}</p>
          )}
          {Array.isArray(tags) && tags.includes(BOARD_TAG) && (
            <p className="text-[12px] text-muted-foreground">Board</p>
          )}
        </div>
        <Menu
          items={[
            ...board.columns
              .filter((entry) => entry !== column)
              .map((entry): [string, () => void] => [
                `Move to ${entry.name}`,
                () => kanban.current?.move(card.key, { column: entry.key, index: entry.cards.length }),
              ]),
            [
              "Remove from board",
              () =>
                editAndOfferUndo((current) => removeCard(current, card.key), `${card.title} removed from the board`),
            ],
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
    rescueFocus(() => columnMenuButton(index) ?? addColumnButton.current);
  };
  /** Returns whether the board's text changed. */
  const describe = (key: string, value: string) => {
    const again = described.current === readSource(wiki, title).text;
    if (!edit((current) => describeColumn(current, key, value))) return false;
    described.current = readSource(wiki, title).text;
    if (!again) return true;
    // The saves of one visit to the editor are one step for Undo.
    const all = undoSteps.get(title)!;
    const [first, last] = all.slice(-2);
    const whole = first.before === last.after ? [] : [{ ...last, before: first.before }];
    undoSteps.set(title, [...all.slice(0, -2), ...whole]);
    // Typed back to how it was: the next save starts a step of its own.
    if (!whole.length) described.current = null;
    return true;
  };
  /** Saves what is typed so far, unless the board would hold it in another way, such as a list line as a card. */
  const describeSoFar = (key: string, value: string) => {
    const current = readSource(wiki, title);
    const next = parseBoard({ ...current, text: describeColumn(current, key, value) });
    if (findColumnText(next, key) !== value.trim()) return false;
    describe(key, value);
    return true;
  };
  /**
   * Saves a description when a save is asked for or the page may be going. Returns the column's text
   * when the board keeps what was typed in another way, such as a list line as a card.
   */
  const describeOnTheWayOut = (event: Event, key: string, value: string | undefined) => {
    const wrote = value !== undefined && describe(key, value);
    if (event.type !== SAVE_NOW_EVENT) sendOnLeave(event, [title]);
    if (!wrote) return;
    const kept = findColumnText(parseBoard(readSource(wiki, title)), key);
    return kept === value.trim() ? undefined : kept;
  };
  const finishDescribing = (key: string, index: number, value: string | undefined) => {
    if (value !== undefined) describe(key, value);
    setDescribing(null);
    rescueFocus(() => columnMenuButton(index));
  };
  const deleteAndSay = ({ key, name }: BoardColumn) =>
    editAndOfferUndo((current) => deleteColumn(current, key), `Column ${name} deleted`);
  const askToDelete = async (column: BoardColumn, index: number) => {
    const { cards, name, text: own } = column;
    const lost = [
      cards.length === 1 && "Its card leaves the board. The note stays in your wiki.",
      cards.length > 1 && "Its cards leave the board. The notes stay in your wiki.",
      cards.some((card) => card.note) && `Text written under its ${cards.length > 1 ? "cards" : "card"} is deleted.`,
      own && "The text in this column is deleted.",
    ];
    const question = {
      title: `Delete “${name}”?`,
      text: lost.filter(Boolean).join(" "),
      action: "Delete column",
    };
    if (await confirmInWiki(question)) deleteAndSay(column);
    else rescueFocus(() => columnMenuButton(index));
  };
  const columnMenu = (column: BoardColumn, index: number): [string, () => void][] => [
    ["Rename", () => setNaming(column.key)],
    [
      column.text ? "Edit description" : "Add description",
      () => {
        described.current = null;
        setDescribing(column.key);
      },
    ],
    ...(index > 0 ? [["Move left", () => shiftColumn(column, index - 1)] as [string, () => void]] : []),
    ...(index < board.columns.length - 1
      ? [["Move right", () => shiftColumn(column, index + 1)] as [string, () => void]]
      : []),
    ["Delete column", () => (column.cards.length || column.text ? askToDelete(column, index) : deleteAndSay(column))],
  ];

  const otherNames = (column?: BoardColumn) =>
    board.columns.filter((entry) => entry !== column).map((entry) => entry.name);

  // Dragging redraws the columns under the pointer only, so their contents are built once per change.
  const columns = useMemo(() => {
    const trashed = trashedTitles(wiki);
    const onBoard = board.columns.flatMap((column) => column.cards.map((card) => card.title));
    return board.columns.map((column, index) => ({
      id: column.key,
      part: column.name.toLowerCase().replace(/\s+/g, "-"),
      name: column.name,
      droppable: true,
      title:
        naming === column.key ? (
          <ColumnName onDone={nameColumn} others={otherNames(column)} value={column.name} />
        ) : undefined,
      actions: <Menu items={columnMenu(column, index)} label={`Column actions for ${column.name}`} />,
      intro:
        describing === column.key ? (
          <ColumnDescription
            Tiddler={Tiddler}
            label={`Description of ${column.name}`}
            onDone={(value) => finishDescribing(column.key, index, value)}
            onLeave={(event, value) => describeOnTheWayOut(event, column.key, value)}
            onSave={(value) => describeSoFar(column.key, value)}
            renderText={renderText}
            text={column.text}
            type={type}
            wiki={wiki}
          />
        ) : (
          <BoardText render={renderText} text={column.text} type={type} />
        ),
      footer: (
        <AddCard
          board={title}
          onAdd={(name) => add(column, name)}
          onBoard={onBoard}
          titleNext={index ? undefined : title}
          wiki={wiki}
        />
      ),
      cards: column.cards.map((card) => ({
        id: card.key,
        name: card.title,
        content: cardContent(card, column, trashed),
        onOpen: () => navigate(card.title),
      })),
    }));
  }, [board, version, naming, describing, title]);

  const adding = naming === "";
  /** Drawn as a column at once, but only saved when it has a name. */
  const newColumn = {
    id: "",
    part: "new",
    name: "New column",
    className: "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-2 motion-safe:duration-150",
    droppable: false,
    title: <ColumnName onDone={nameColumn} others={otherNames()} value="" />,
    actions: (
      <Button aria-label="Column actions" disabled size="icon" type="button" variant="ghost">
        <Ellipsis aria-hidden />
      </Button>
    ),
    cards: [],
  };
  const isEmpty = !board.columns.length && !adding;
  const showNewColumn = (behavior: ScrollBehavior) => {
    if (adding) addColumnButton.current?.scrollIntoView?.({ behavior, block: "nearest", inline: "nearest" });
  };
  useLayoutEffect(() => {
    showNewColumn(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth");
  }, [adding]);

  return (
    <div
      className="tiddly-board tiddly-wide space-y-2"
      // The browser shows the caret at each key, which would stop a smooth scroll halfway. So a key ends it.
      onInput={() => showNewColumn("instant")}
      onKeyDown={(event) => {
        const typing = (event.target as Element).closest("input, textarea, [contenteditable=true]");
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
          className="gap-1 px-2 py-1 pointer-coarse:min-h-(--control-h)"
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
      {isEmpty && (
        <p className="px-1 text-[12px] text-muted-foreground">
          No columns yet. Add a column, then add notes to it as cards.
        </p>
      )}
      <Kanban columns={adding ? [...columns, newColumn] : columns} handle={kanban} onMove={move}>
        <div className="shrink-0">
          <Button
            aria-label="Add column"
            // In line with the menu buttons of the columns.
            className={isEmpty ? "gap-1 px-2 py-1.5 pointer-coarse:min-h-(--control-h)" : "mt-2"}
            data-title-next={isEmpty ? title : undefined}
            onClick={() => setNaming("")}
            ref={addColumnButton}
            size={isEmpty ? "default" : "icon"}
            title="Add column"
            type="button"
            variant="ghost"
          >
            <Plus aria-hidden />
            {isEmpty && "Add column"}
          </Button>
        </div>
      </Kanban>
    </div>
  );
}
