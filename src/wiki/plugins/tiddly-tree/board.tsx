import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MutableRefObject,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type Ref,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";

import { Button } from "../components/ui/button";
import { CardToolbar } from "./card-toolbar";
import {
  TREE_ORDER_FIELD,
  TREE_PARENT_FIELD,
  TREE_ROOT_FIELD,
  buildNodeMap,
  childrenOf,
  computeAddChild,
  computeAddSiblingAfter,
  computeIndent,
  computeMoveDown,
  computeMoveUp,
  computeOutdent,
  descendantsOf,
  nextCardTitle,
  nextSelectionAfterDelete,
  pathToRoot,
  type Placement,
  type TreeNodeMap,
} from "./tree-core";

declare const $tw: {
  wiki: {
    filterTiddlers(filter: string): string[];
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerText(title: string, defaultText?: string): string;
    addTiddler(tiddler: unknown): void;
    deleteTiddler(title: string): void;
  };
  Tiddler: new (...parts: unknown[]) => unknown;
};

function loadNodes(rootTitle: string): TreeNodeMap {
  const titles = $tw.wiki.filterTiddlers("[all[tiddlers]]");
  const tiddlers = titles
    .map((title) => ({ title, fields: $tw.wiki.getTiddler(title)?.fields ?? {} }))
    .filter((t) => String(t.fields[TREE_ROOT_FIELD] ?? "") === rootTitle);
  return buildNodeMap(tiddlers);
}

function writeNodeFields(title: string, changes: Partial<{ text: string; parent: string; order: number }>): void {
  const prev = $tw.wiki.getTiddler(title);
  const fields: Record<string, unknown> = {};
  if (changes.text !== undefined) fields.text = changes.text;
  if (changes.parent !== undefined) fields[TREE_PARENT_FIELD] = changes.parent;
  if (changes.order !== undefined) fields[TREE_ORDER_FIELD] = String(changes.order);
  $tw.wiki.addTiddler(new $tw.Tiddler(prev, { title, type: "text/vnd.tiddlywiki", ...fields }));
}

function createCard(rootTitle: string, placement: Placement, text = ""): string {
  const existing = new Set($tw.wiki.filterTiddlers("[all[tiddlers]]"));
  const title = nextCardTitle(rootTitle, existing);
  $tw.wiki.addTiddler(
    new $tw.Tiddler({
      title,
      type: "text/vnd.tiddlywiki",
      text,
      [TREE_ROOT_FIELD]: rootTitle,
      [TREE_PARENT_FIELD]: placement.parent,
      [TREE_ORDER_FIELD]: String(placement.order),
    }),
  );
  return title;
}

function deleteCardCascade(nodes: TreeNodeMap, title: string): void {
  for (const t of [title, ...descendantsOf(nodes, title)]) $tw.wiki.deleteTiddler(t);
}

function pathFor(nodes: TreeNodeMap, rootTitle: string, title: string): string[] {
  return [...pathToRoot(nodes, rootTitle, title), title];
}

/** Time for the pointer to cross other cards on its way to the toolbar, or to come back to it. */
const HOVER_DELAY_MS = 200;

type Cursor = { start: number; end: number };

export type CardAction = "edit" | "addChild" | "addAfter" | "outdent" | "indent" | "moveUp" | "moveDown" | "delete";

interface BoardProps {
  rootTitle: string;
  onBack: () => void;
}

export function Board({ rootTitle, onBack }: BoardProps): ReactElement {
  const [selectedPath, setSelectedPath] = useState<string[]>([]);
  const [editingTitle, setEditingTitle] = useState<string | null>(null);
  const [hoveredTitle, setHoveredTitle] = useState<string | null>(null);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const hoverTimerRef = useRef(0);
  const hoverNextRef = useRef<string | null>(null);
  // Kept out of state, so typing does not draw the board again.
  const draftRef = useRef("");
  // The card's text when the draft was opened or last saved. A different text in the wiki came from elsewhere.
  const savedTextRef = useRef("");
  // Where the cursor was, for an edited card that an action moves to another column. Null when editing starts.
  const cursorRef = useRef<Cursor | null>(null);
  // The card under the first press of a click or double-click. Closing an editor and selecting a card both move the
  // cards, so another card can be under the pointer by the release or the second click.
  const pressedCardRef = useRef<string | null>(null);

  const nodes = loadNodes(rootTitle);
  const topLevel = childrenOf(nodes, rootTitle);

  // Clamp the remembered selection against the tree as it exists right now,
  // so a card deleted elsewhere (or by another window) can't leave a dangling
  // selection.
  const activePath: string[] = [];
  let parent = rootTitle;
  for (const candidate of selectedPath) {
    const kids = childrenOf(nodes, parent);
    if (!kids.includes(candidate)) break;
    activePath.push(candidate);
    parent = candidate;
  }
  const columns: string[][] = [];
  {
    let colParent = rootTitle;
    for (let depth = 0; ; depth += 1) {
      const kids = childrenOf(nodes, colParent);
      if (kids.length === 0) break;
      columns.push(kids);
      const next = activePath[depth];
      if (!next) break;
      colParent = next;
    }
  }
  const selected = activePath[activePath.length - 1] ?? "";

  const focusBoard = (): void => {
    container?.focus();
  };

  const hover = (title: string | null): void => {
    if (hoverNextRef.current === title) return;
    hoverNextRef.current = title;
    window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = window.setTimeout(() => {
      // While the keyboard is in the toolbar, it stays on its card.
      if (!toolbarRef.current?.contains(document.activeElement)) setHoveredTitle(title);
    }, HOVER_DELAY_MS);
  };

  const select = (title: string): void => {
    setSelectedPath(pathFor(nodes, rootTitle, title));
  };

  // Opens the editor without touching selection — the caller already knows
  // the right selectedPath (e.g. a card just created via createCard(), which
  // the closed-over `nodes` snapshot predates and so can't recompute a path
  // for).
  const openEditor = (title: string, overrideText?: string): void => {
    cursorRef.current = null;
    setEditingTitle(title);
    savedTextRef.current = $tw.wiki.getTiddlerText(title, "");
    draftRef.current = overrideText ?? savedTextRef.current;
  };

  const beginEdit = (title: string, overrideText?: string): void => {
    select(title);
    openEditor(title, overrideText);
  };

  const saveDraft = (): void => {
    // A card deleted while it was being edited must not come back.
    if (!editingTitle || !$tw.wiki.getTiddler(editingTitle)) return;
    const stored = $tw.wiki.getTiddlerText(editingTitle, "");
    if (draftRef.current === savedTextRef.current || draftRef.current === stored) return;
    if (stored !== savedTextRef.current) {
      // The text also changed elsewhere, for example by a sync. Keep that version in a card below.
      const below = computeAddSiblingAfter(loadNodes(rootTitle), editingTitle);
      if (below) writeNodeFields(createCard(rootTitle, below), { text: stored });
    }
    writeNodeFields(editingTitle, { text: draftRef.current });
    savedTextRef.current = draftRef.current;
  };

  const commitEdit = (): void => {
    if (!editingTitle) return;
    saveDraft();
    setEditingTitle(null);
    focusBoard();
  };

  /** Ends the edit when focus leaves both the text and the toolbar. */
  const handleEditBlur = (event: ReactFocusEvent<HTMLElement>): void => {
    const next = event.relatedTarget;
    if (next && (next === editorRef.current || toolbarRef.current?.contains(next))) return;
    // The window lost focus, for example to a confirm dialog: the element gets focus back with the window.
    if (document.activeElement === event.target) saveDraft();
    else commitEdit();
  };

  const focusToolbar = (): void => {
    const toolbar = toolbarRef.current;
    (toolbar?.querySelector<HTMLElement>('button[tabindex="0"]') ?? toolbar?.querySelector("button"))?.focus();
  };

  const cancelEdit = (): void => {
    setEditingTitle(null);
    focusBoard();
  };

  const addSiblingAfter = (title: string): void => {
    const placement = computeAddSiblingAfter(nodes, title);
    if (!placement) return;
    saveDraft();
    const created = createCard(rootTitle, placement);
    setSelectedPath(pathFor(nodes, rootTitle, title).slice(0, -1).concat(created));
    openEditor(created, "");
  };

  const addChild = (parentTitle: string): void => {
    const placement = computeAddChild(nodes, parentTitle);
    saveDraft();
    const created = createCard(rootTitle, placement);
    const parentPath = parentTitle === rootTitle ? [] : pathFor(nodes, rootTitle, parentTitle);
    setSelectedPath([...parentPath, created]);
    openEditor(created, "");
  };

  const addFirstCard = (): void => {
    addChild(rootTitle);
  };

  const placeCard = (title: string, placement: Placement | null): void => {
    if (!placement) return;
    writeNodeFields(title, placement);
    setSelectedPath(pathFor(loadNodes(rootTitle), rootTitle, title));
  };

  const deleteCard = (title: string): void => {
    const descendantCount = descendantsOf(nodes, title).length;
    if (descendantCount > 0) {
      const ok = window.confirm(
        `Delete this card and its ${descendantCount} nested card${descendantCount === 1 ? "" : "s"}? This cannot be undone.`,
      );
      if (!ok) return;
    }
    const fallback = nextSelectionAfterDelete(nodes, title);
    deleteCardCascade(nodes, title);
    setEditingTitle(null);
    if (fallback) {
      setSelectedPath(pathFor(loadNodes(rootTitle), rootTitle, fallback));
    } else {
      setSelectedPath(pathToRoot(nodes, rootTitle, title));
    }
    focusBoard();
  };

  // The edited card keeps the toolbar, so passing over another card cannot take it away mid-edit.
  const shownTitles = [editingTitle, hoveredTitle, selected];
  const toolbarTitle = shownTitles.find((title) => title && columns.some((column) => column.includes(title)));

  const runAction = (title: string, action: CardAction): void => {
    if (action === "edit") beginEdit(title);
    else if (action === "addChild") addChild(title);
    else if (action === "addAfter") addSiblingAfter(title);
    else if (action === "outdent") placeCard(title, computeOutdent(nodes, title));
    else if (action === "indent") placeCard(title, computeIndent(nodes, title));
    else if (action === "moveUp") placeCard(title, computeMoveUp(nodes, title));
    else if (action === "moveDown") placeCard(title, computeMoveDown(nodes, title));
    else deleteCard(title);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (editingTitle) return;
    switch (event.key) {
      // Tab indents here, so the toolbar needs a key of its own.
      case "F10": {
        if (!event.altKey) break;
        event.preventDefault();
        // The pointer can rest on another card, but the keys act on the selected one.
        flushSync(() => setHoveredTitle(null));
        focusToolbar();
        break;
      }
      case "ArrowUp":
      case "ArrowDown": {
        event.preventDefault();
        if (!selected) {
          if (topLevel.length) setSelectedPath([topLevel[0]]);
          break;
        }
        const depth = activePath.length - 1;
        const sibs = childrenOf(nodes, depth === 0 ? rootTitle : activePath[depth - 1]);
        const idx = sibs.indexOf(selected);
        const nextIdx = event.key === "ArrowUp" ? idx - 1 : idx + 1;
        if (nextIdx >= 0 && nextIdx < sibs.length) {
          setSelectedPath([...activePath.slice(0, depth), sibs[nextIdx]]);
        }
        break;
      }
      case "ArrowLeft": {
        event.preventDefault();
        if (activePath.length <= 1) setSelectedPath([]);
        else setSelectedPath(activePath.slice(0, -1));
        break;
      }
      case "ArrowRight": {
        event.preventDefault();
        if (!selected) {
          if (topLevel.length) setSelectedPath([topLevel[0]]);
          break;
        }
        const kids = childrenOf(nodes, selected);
        if (kids.length) setSelectedPath([...activePath, kids[0]]);
        break;
      }
      case "Enter": {
        event.preventDefault();
        if (event.metaKey || event.ctrlKey) {
          if (selected) addSiblingAfter(selected);
          else addFirstCard();
        } else if (selected) {
          beginEdit(selected);
        } else {
          addFirstCard();
        }
        break;
      }
      // Without a selected card, Tab moves on to the next control on the page.
      case "Escape": {
        setSelectedPath([]);
        break;
      }
      case "Tab": {
        if (!selected) break;
        event.preventDefault();
        placeCard(selected, (event.shiftKey ? computeOutdent : computeIndent)(nodes, selected));
        break;
      }
      case "Backspace":
      case "Delete": {
        event.preventDefault();
        if (selected && !event.repeat) deleteCard(selected);
        break;
      }
      default:
        break;
    }
  };

  const handlers: CardHandlers = {
    commitEdit,
    cancelEdit,
    editBlur: handleEditBlur,
    leaveToToolbar: focusToolbar,
    hover,
    editorRef,
    cursorRef,
    draftRef,
  };
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex shrink-0 items-center gap-3 border-b border-border px-5 py-2.5">
        <Button type="button" variant="ghost" className="h-7 px-2 text-[12.5px]" onClick={onBack}>
          ← Trees
        </Button>
        <span className="truncate text-[13.5px] font-semibold text-foreground">{rootTitle}</span>
        <span className="ml-auto text-[11px] text-muted-foreground">
          ↑↓ move · →/Enter open/edit · ⌘Enter new card · Tab indent · ⇧Tab outdent · ⌥F10 actions
        </span>
      </div>
      <div
        ref={setContainer}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onMouseDownCapture={({ detail, target }) => {
          if (detail !== 1) return;
          const element = target as Element;
          const card = element.closest("button, textarea") ? null : element.closest<HTMLElement>("[data-card]");
          pressedCardRef.current = card?.dataset.card ?? null;
        }}
        onClickCapture={(event) => {
          if (pressedCardRef.current === null) return;
          event.stopPropagation();
          if (event.detail === 2) beginEdit(pressedCardRef.current);
          else select(pressedCardRef.current);
        }}
        className="flex min-h-0 flex-1 gap-[56px] overflow-x-auto overflow-y-hidden bg-muted/25 py-4 pl-5 pr-[56px] outline-none"
      >
        {columns.length === 0 ? (
          <div className="flex w-full items-center justify-center">
            <Button type="button" onClick={addFirstCard}>
              + Add first card
            </Button>
          </div>
        ) : (
          columns.map((columnTitles, depth) => (
            <Column
              key={depth}
              titles={columnTitles}
              selectedTitle={activePath[depth]}
              editingTitle={editingTitle}
              handlersRef={handlersRef}
              onAddSiblingAfter={addSiblingAfter}
              hasChildren={(title) => childrenOf(nodes, title).length > 0}
            />
          ))
        )}
      </div>
      {toolbarTitle && (
        <CardToolbar
          toolbarRef={toolbarRef}
          getCard={() =>
            [...(container?.querySelectorAll<HTMLElement>("[data-card]") ?? [])].find(
              (card) => card.dataset.card === toolbarTitle,
            ) ?? null
          }
          board={container}
          editing={toolbarTitle === editingTitle}
          disabled={{
            edit: toolbarTitle === editingTitle,
            outdent: !computeOutdent(nodes, toolbarTitle),
            indent: !computeIndent(nodes, toolbarTitle),
            moveUp: !computeMoveUp(nodes, toolbarTitle),
            moveDown: !computeMoveDown(nodes, toolbarTitle),
          }}
          onAction={(action) => runAction(toolbarTitle, action)}
          onEscape={() => (editingTitle ? editorRef.current?.focus() : focusBoard())}
          onHover={(inside) => hover(inside ? toolbarTitle : null)}
          onBlur={handleEditBlur}
        />
      )}
    </div>
  );
}

/** What a card needs from the board. */
interface CardHandlers {
  commitEdit: () => void;
  cancelEdit: () => void;
  editBlur: (event: ReactFocusEvent<HTMLElement>) => void;
  leaveToToolbar: () => void;
  hover: (title: string | null) => void;
  editorRef: RefObject<HTMLTextAreaElement>;
  cursorRef: MutableRefObject<Cursor | null>;
  draftRef: MutableRefObject<string>;
}

interface ColumnProps {
  titles: string[];
  selectedTitle: string | undefined;
  editingTitle: string | null;
  handlersRef: RefObject<CardHandlers>;
  onAddSiblingAfter: (title: string) => void;
  hasChildren: (title: string) => boolean;
}

function Column({
  titles,
  selectedTitle,
  editingTitle,
  handlersRef,
  onAddSiblingAfter,
  hasChildren,
}: ColumnProps): ReactElement {
  const selectedCardRef = useRef<HTMLDivElement | null>(null);

  // Gingko-style focus: whichever card is the spine of this column scrolls
  // to the vertical middle of the screen, same as every other selected card
  // down the row — so the active branch reads as one horizontal line. The
  // generous top/bottom padding below gives even the first/last card room
  // to reach true center instead of clamping at the scroll edge.
  useEffect(() => {
    selectedCardRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [selectedTitle]);

  return (
    <div className="flex w-[260px] shrink-0 flex-col gap-1.5 overflow-y-auto py-[35vh]">
      {titles.map((title) => (
        <Card
          key={title}
          handlersRef={handlersRef}
          text={$tw.wiki.getTiddlerText(title, "")}
          cardRef={title === selectedTitle ? selectedCardRef : undefined}
          title={title}
          selected={title === selectedTitle}
          editing={title === editingTitle}
          hasChildren={hasChildren(title)}
        />
      ))}
      <button
        type="button"
        className="rounded-md border border-dashed border-border px-3 py-2 text-left text-[12px] text-muted-foreground hover:border-foreground/30 hover:text-foreground"
        onClick={() => onAddSiblingAfter(titles[titles.length - 1])}
      >
        + Add card
      </button>
    </div>
  );
}

interface CardProps {
  title: string;
  text: string;
  selected: boolean;
  editing: boolean;
  hasChildren: boolean;
  cardRef?: Ref<HTMLDivElement>;
  handlersRef: RefObject<CardHandlers>;
}

/** Drawn again only when its own props change. `handlersRef` keeps the handlers current without a new prop. */
const Card = memo(function Card({
  title,
  text,
  selected,
  editing,
  hasChildren,
  cardRef,
  handlersRef,
}: CardProps): ReactElement {
  const board = () => handlersRef.current as CardHandlers;

  // Browsers focus a new textarea with the cursor at the start. Runs only when the textarea appears, so a later
  // click in the text puts the cursor where the user clicked.
  useLayoutEffect(() => {
    const editor = handlersRef.current?.editorRef.current;
    if (!editing || !editor) return;
    const cursor = handlersRef.current?.cursorRef.current;
    // An action from the keyboard moved the card: the focus stays on its toolbar button.
    if (!cursor || !document.activeElement?.closest('[role="toolbar"]')) editor.focus();
    editor.setSelectionRange(cursor?.start ?? editor.value.length, cursor?.end ?? editor.value.length);
    if (!cursor) editor.scrollTop = editor.scrollHeight;
  }, [editing, handlersRef]);

  return (
    <div
      ref={cardRef}
      data-card={title}
      className={
        "scroll-mx-[56px] rounded-lg border border-l-4 border-border bg-background px-3 py-2.5 text-[13px] leading-[1.45] text-foreground" +
        " transition-[opacity,box-shadow,border-color] duration-150 " +
        (selected || editing
          ? "border-l-primary opacity-100 shadow-md"
          : "border-l-transparent opacity-55 shadow-sm hover:opacity-90")
      }
      onPointerMove={({ pointerType, nativeEvent }: ReactPointerEvent) => {
        // Selecting a card scrolls the column. A card that slides under a still pointer is not hovered.
        if (pointerType !== "touch" && (nativeEvent.movementX !== 0 || nativeEvent.movementY !== 0))
          board().hover(title);
      }}
      onPointerLeave={() => board().hover(null)}
    >
      {editing ? (
        <textarea
          ref={board().editorRef}
          aria-label="Card text"
          defaultValue={board().draftRef.current}
          onChange={(event) => {
            board().draftRef.current = event.target.value;
          }}
          onClick={(event) => event.stopPropagation()}
          onSelect={({ currentTarget }) => {
            board().cursorRef.current = { start: currentTarget.selectionStart, end: currentTarget.selectionEnd };
          }}
          onKeyDown={(event) => {
            if (event.key === "Tab" && !event.shiftKey) {
              event.preventDefault();
              board().leaveToToolbar();
            } else if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              event.preventDefault();
              board().commitEdit();
            } else if (event.key === "Escape") {
              event.preventDefault();
              board().cancelEdit();
            }
          }}
          onBlur={(event) => board().editBlur(event)}
          rows={4}
          className="w-full resize-none border-0 bg-transparent p-0 text-[13px] leading-[1.45] text-foreground outline-none"
        />
      ) : text ? (
        <div className="whitespace-pre-wrap break-words">{text}</div>
      ) : (
        <div className="italic text-muted-foreground">Empty card</div>
      )}
      {hasChildren && !editing && <div className="mt-1 text-[10.5px] text-muted-foreground">has nested cards →</div>}
    </div>
  );
});
