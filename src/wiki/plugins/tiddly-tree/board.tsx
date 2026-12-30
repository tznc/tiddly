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
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import { ChevronRight } from "lucide-react";

import { Button } from "../components/ui/button";
import { confirmInWiki } from "../lib/confirm";
import { SAVE_NOW_EVENT } from "../lib/save-now";
import { cardsOf, savedCardsOf } from "../lib/tree-family";
import { TRASH_STORE_TITLE, TRASH_VIEW_TITLE, parseStore } from "../tiddly-trash/trash-core";
import { fromBoard, toBoard } from "./card-text";
import { CardToolbar } from "./card-toolbar";
import { CardView } from "./card-view";
import { alignColumns, cardTop, usePaneHeight } from "./column-scroll";
import {
  TREE_ORDER_FIELD,
  TREE_PARENT_FIELD,
  TREE_ROOT_FIELD,
  TREE_ROOT_TAG,
  buildNodeMap,
  childrenOf,
  computeAddChild,
  computeAddSiblingAfter,
  computeIndent,
  computeMoveDown,
  computeMoveUp,
  computeOutdent,
  descendantsOf,
  groupedColumns,
  nextCardTitle,
  nextSelectionAfterDelete,
  rehomeLost,
  pathToRoot,
  type CardGroup,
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
    isShadowTiddler(title: string): boolean;
    getTiddlersWithTag(tag: string): string[];
    getCreationFields(): Record<string, unknown>;
    getModificationFields(): Record<string, unknown>;
  };
  rootWidget: {
    invokeActionString(actions: string, widget: null, event: null, variables: Record<string, string>): void;
  };
  Tiddler: new (...parts: unknown[]) => unknown;
};

function loadNodes(rootTitle: string): TreeNodeMap {
  const titles = $tw.wiki.filterTiddlers("[all[tiddlers]]");
  const tiddlers = titles
    .map((title) => ({ title, fields: $tw.wiki.getTiddler(title)?.fields ?? {} }))
    // A draft of a card has the card's tree fields, but it is not a second card.
    .filter((t) => String(t.fields[TREE_ROOT_FIELD] ?? "") === rootTitle && t.fields["draft.of"] === undefined);
  const nodes = buildNodeMap(tiddlers);
  rehomeLost(nodes, rootTitle);
  return nodes;
}

function writeNodeFields(title: string, changes: Partial<{ text: string; parent: string; order: number }>): void {
  const prev = $tw.wiki.getTiddler(title);
  const fields: Record<string, unknown> = {};
  if (changes.text !== undefined) fields.text = changes.text;
  if (changes.parent !== undefined) fields[TREE_PARENT_FIELD] = changes.parent;
  if (changes.order !== undefined) fields[TREE_ORDER_FIELD] = String(changes.order);
  // The card keeps its type: a Markdown card read as wikitext would be damaged.
  $tw.wiki.addTiddler(
    new $tw.Tiddler({ type: "text/vnd.tiddlywiki" }, prev, { title, ...fields }, $tw.wiki.getModificationFields()),
  );
}

/** Writes only the order, so a sibling keeps its parent (which can be in Trash) and its type. */
function renumberSiblings({ renumber = [] }: Placement): void {
  for (const { title, order } of renumber) {
    $tw.wiki.addTiddler(new $tw.Tiddler($tw.wiki.getTiddler(title), { [TREE_ORDER_FIELD]: String(order) }));
  }
}

function createCard(rootTitle: string, placement: Placement, text = "", type: unknown = "text/x-markdown"): string {
  // Trash keeps one entry for each title, so a new card must not take the title of a card in there.
  // That includes the nested cards of an entry: they come back under their titles too.
  const trashed = Object.entries(parseStore($tw.wiki.getTiddlerText(TRASH_STORE_TITLE, "")).items).flatMap(
    ([key, { fields, cards = [] }]) => [key, ...[fields, ...cards].map((card) => String(card.title))],
  );
  const title = nextCardTitle(rootTitle, new Set([...$tw.wiki.filterTiddlers("[all[tiddlers]]"), ...trashed]));
  renumberSiblings(placement);
  $tw.wiki.addTiddler(
    new $tw.Tiddler(
      $tw.wiki.getCreationFields(),
      {
        title,
        type,
        text,
        [TREE_ROOT_FIELD]: rootTitle,
        [TREE_PARENT_FIELD]: placement.parent,
        [TREE_ORDER_FIELD]: String(placement.order),
      },
      $tw.wiki.getModificationFields(),
    ),
  );
  return title;
}

/** False when the Trash plugin is off. */
const hasTrash = (): boolean => $tw.wiki.isShadowTiddler(TRASH_VIEW_TITLE);

function deleteCardCascade(title: string): void {
  // Trash takes the nested cards along.
  if (hasTrash()) {
    $tw.rootWidget.invokeActionString("<$action-movetotrash $tiddler=<<card>>/>", null, null, { card: title });
  } else for (const card of [title, ...cardsOf($tw.wiki, title)]) $tw.wiki.deleteTiddler(card);
}

/** Time for the pointer to cross other cards on its way to the toolbar, or to come back to it. */
const HOVER_DELAY_MS = 200;
/** A pause in typing this long saves the card. */
const SAVE_DELAY_MS = 800;
/** What takes a click for itself: in a card, a click anywhere else selects the card. */
const CONTROLS = [
  "a, button, input, select, textarea, label, summary, audio, video",
  "[contenteditable]:not([contenteditable=false]), .tc-eventcatcher, [data-card-view] [data-board]",
].join();

/** A board that is itself in a card still takes its own clicks: only what is inside it counts. */
const inside = (board: Element, element: Element, selector: string): boolean => {
  const match = element.closest(selector);
  return !!match && match !== board && board.contains(match);
};

/** A widget's own cursor marks what takes clicks there: a kanban card, a canvas to pan, a row that opens. */
const showsPointer = (element: Element): boolean => {
  const card = element.closest("[data-card]");
  if (!card) return false;
  const { cursor } = getComputedStyle(element);
  return /^(pointer|grab)$/.test(cursor) && cursor !== getComputedStyle(card).cursor;
};

const takesClick = (board: Element, element: Element): boolean =>
  inside(board, element, CONTROLS) || showsPointer(element);

const fitHeight = (editor: HTMLTextAreaElement): void => {
  const column = editor.closest<HTMLElement>("[data-column]");
  const top = column?.scrollTop ?? 0;
  editor.style.height = "auto";
  editor.style.height = `${editor.scrollHeight}px`;
  // While it was one line high, the column could not stay scrolled this far.
  if (column) column.scrollTop = top;
};

type Cursor = { start: number; end: number };
type NewCard = { title: string; from: string };

export type CardAction = "edit" | "addChild" | "addAfter" | "outdent" | "indent" | "moveUp" | "moveDown" | "delete";

// A new name in a title box draws that note and its board again. What the user asked for waits here for the new
// board of this tree in the note with this title.
type HandOff = { tree: string; note: string; addCard: boolean };
let handOff: HandOff | undefined;

const handOver = (next: HandOff): void => {
  handOff = next;
  // A board opened much later must not take it.
  setTimeout(() => {
    if (handOff === next) handOff = undefined;
  }, 2000);
};

const noteTitleOf = (board: Element | null): string =>
  board?.closest<HTMLElement>(".tc-tiddler-frame")?.dataset.tiddlerTitle ?? "";

const titleBoxOf = (board: Element | null): HTMLElement | null =>
  board?.closest(".tc-tiddler-frame")?.querySelector<HTMLElement>(".tc-title[contenteditable]") ?? null;

/** The card that Tab stops at, or "+ Add first card". The board itself takes no focus. */
const focusStart = (board: HTMLElement): void =>
  board
    .querySelector<HTMLElement>(':scope > div > button, :scope > [data-column] [data-card][tabindex="0"]')
    // The columns scroll by themselves.
    ?.focus({ preventScroll: true });

interface BoardProps {
  rootTitle: string;
}

export function Board({ rootTitle }: BoardProps): ReactElement {
  const [selectedTitle, setSelectedTitle] = useState("");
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
  // The card made by the current edit, and the card to go back to when it is left without text.
  const newCardRef = useRef<NewCard | null>(null);
  // The card under the first press of a click or double-click. Closing an editor and selecting a card both move the
  // cards, so another card can be under the pointer by the release or the second click.
  const pressedCardRef = useRef<string | null>(null);
  const pressingRef = useRef(false);
  // Where a card was before a toolbar button moved it up or down.
  const keepTopRef = useRef<number>();
  // An arrow key is held down: a smooth scroll cannot keep up with it.
  const heldRef = useRef(false);
  // Counts those moves. Selecting the selected card again commits nothing, so the effect below would not run.
  const [moves, setMoves] = useState(0);

  // This board asked a new one to add the card.
  const handedOverRef = useRef(false);

  const nodes = loadNodes(rootTitle);
  // A note can name a tree that is renamed or in Trash. A card added there would be in no tree.
  const isTree = $tw.wiki.getTiddlersWithTag(TREE_ROOT_TAG).includes(rootTitle);
  // A card deleted elsewhere (or by another window) cannot stay selected.
  const selected = nodes[selectedTitle] ? selectedTitle : "";
  const columns = groupedColumns(nodes, rootTitle, selected);
  const cardColumns = columns.map((groups) => groups.flatMap((group) => group.cards));
  const path = selected ? [...pathToRoot(nodes, rootTitle, selected), selected] : [];
  const branch = new Set(selected ? [...path, ...descendantsOf(nodes, selected)] : []);
  const childCounts = new Map(columns.flat().map(({ parent, cards }) => [parent, cards.length]));

  // The card of each column that lines up with the selected one: its ancestors, then its first descendants.
  const lineUp = columns.map((_, depth) => path[depth] ?? cardColumns[depth].find((title) => branch.has(title)));
  // Tab stops at one card: the selected one, or else the last one that was.
  const lastSelectedRef = useRef("");
  if (selected) lastSelectedRef.current = selected;
  const tabStop = selected || (nodes[lastSelectedRef.current] ? lastSelectedRef.current : (cardColumns[0]?.[0] ?? ""));
  const { rootRef, height } = usePaneHeight();
  const lastChildRef = useRef(new Map<string, string>());
  const position = selected ? `${path.join("\n")}\n${childrenOf(nodes, nodes[selected].parent).indexOf(selected)}` : "";
  useLayoutEffect(() => {
    for (const title of path) lastChildRef.current.set(nodes[title].parent, title);
    if (container) alignColumns(container, lineUp, path.length - 1, keepTopRef.current, heldRef.current);
    keepTopRef.current = undefined;
    heldRef.current = false;
    // Runs when the selected card changes or moves, never while typing or when a sync changes other cards.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [container, height, position, moves]);

  // The focus goes to the card once the board is drawn with the new selection.
  const [focusRequest, setFocusRequest] = useState(0);
  const focusBoard = (): void => {
    // Leaving the text ends the edit.
    editorRef.current?.closest<HTMLElement>("[data-card]")?.focus({ preventScroll: true });
    setFocusRequest((count) => count + 1);
  };
  useLayoutEffect(() => {
    if (container && focusRequest) focusStart(container);
    // Only when asked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest]);

  // The focus follows the selection, also when the focused card is drawn again in another column or goes away.
  const hadFocus =
    document.activeElement?.closest("[data-board]") === container && document.activeElement?.matches("[data-card]");
  const shownRef = useRef("");
  useLayoutEffect(() => {
    const changed = selected !== "" && selected !== shownRef.current;
    shownRef.current = selected;
    // An editor that opens takes the focus itself.
    if (container && hadFocus && !editingTitle && (changed || document.activeElement === document.body))
      focusStart(container);
  });

  useEffect(() => () => window.clearTimeout(hoverTimerRef.current), []);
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
    setSelectedTitle(title);
  };

  const openEditor = (title: string, overrideText?: string): void => {
    cursorRef.current = null;
    newCardRef.current = null;
    setEditingTitle(title);
    savedTextRef.current = $tw.wiki.getTiddlerText(title, "");
    draftRef.current = overrideText ?? toBoard(savedTextRef.current, $tw.wiki.getTiddler(title)?.fields.type);
  };

  const beginEdit = (title: string, overrideText?: string): void => {
    select(title);
    openEditor(title, overrideText);
  };

  const saveDraft = (): void => {
    // A card deleted while it was being edited must not come back.
    if (!editingTitle || !$tw.wiki.getTiddler(editingTitle)) return;
    const stored = $tw.wiki.getTiddlerText(editingTitle, "");
    const type = $tw.wiki.getTiddler(editingTitle)?.fields.type;
    const text = fromBoard(draftRef.current, type);
    // Without typing, the card's text stays in whatever form it has.
    if (draftRef.current === toBoard(savedTextRef.current, type) || text === stored) return;
    if (stored !== savedTextRef.current) {
      // The text also changed elsewhere, for example by a sync. Keep that version in a card below.
      const below = computeAddSiblingAfter(loadNodes(rootTitle), editingTitle);
      if (below) createCard(rootTitle, below, stored, type ?? "text/vnd.tiddlywiki");
    }
    writeNodeFields(editingTitle, { text });
    savedTextRef.current = text;
  };

  // Typed text must not wait for the editor to close: a reload, a wiki switch or a quit can come first.
  const saveDraftRef = useRef(saveDraft);
  saveDraftRef.current = saveDraft;
  const saveTimerRef = useRef(0);
  const saveLater = (): void => {
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => saveDraftRef.current(), SAVE_DELAY_MS);
  };
  useEffect(() => {
    const save = (): void => saveDraftRef.current();
    window.addEventListener(SAVE_NOW_EVENT, save);
    window.addEventListener("pagehide", save);
    return () => {
      window.removeEventListener(SAVE_NOW_EVENT, save);
      window.removeEventListener("pagehide", save);
      window.clearTimeout(saveTimerRef.current);
      save();
    };
  }, []);

  /** The card made by the current edit, when it has no text and can go. */
  const unusedNewCard = (): NewCard | null => {
    const card = newCardRef.current;
    if (!card || card.title !== editingTitle) return null;
    const stored = $tw.wiki.getTiddlerText(card.title, "");
    // Text that this editor did not save came from elsewhere.
    return draftRef.current.trim() || (stored !== savedTextRef.current && stored.trim()) ? null : card;
  };

  /** Runs when the text loses focus. The focus stays where it went, so the next keys do not reach the board. */
  const commitEdit = (): void => {
    if (!editingTitle) return;
    const unused = unusedNewCard();
    if (unused) {
      $tw.wiki.deleteTiddler(unused.title);
      select(unused.from);
    } else saveDraft();
    setEditingTitle(null);
  };

  /** Ends the edit when focus leaves both the text and the toolbar. */
  const handleEditBlur = (event: ReactFocusEvent<HTMLElement>): void => {
    const next = event.relatedTarget;
    if (next && (next === editorRef.current || toolbarRef.current?.contains(next))) return;
    // The question before a deletion gives the focus back, so the edit goes on if the answer is no.
    if (next?.closest('[role="alertdialog"]')) saveDraft();
    // The window lost focus: the element gets focus back with the window.
    else if (document.activeElement === event.target) saveDraft();
    else commitEdit();
  };

  const focusToolbar = (): void => {
    const toolbar = toolbarRef.current;
    (toolbar?.querySelector<HTMLElement>('button[tabindex="0"]') ?? toolbar?.querySelector("button"))?.focus();
  };

  const startNewCard = (placement: Placement): void => {
    if (!isTree) return;
    const unused = placement.parent === editingTitle ? null : unusedNewCard();
    if (!unused) saveDraft();
    const created = createCard(rootTitle, placement);
    if (unused) $tw.wiki.deleteTiddler(unused.title);
    select(created);
    openEditor(created, "");
    newCardRef.current = { title: created, from: unused?.from ?? selected };
  };

  const addSiblingAfter = (title: string): void => {
    const placement = computeAddSiblingAfter(nodes, title);
    if (placement) startNewCard(placement);
  };

  const addChild = (parentTitle: string): void => {
    startNewCard(computeAddChild(nodes, parentTitle));
  };

  const addFirstCard = (): void => {
    addChild(rootTitle);
  };

  /** A click while the title box has the cursor: the name is saved first, and the card goes under that name. */
  const clickFirstCard = (): void => {
    // The second click of a double-click can reach this board before the new one is drawn.
    if (handedOverRef.current) return;
    const box = document.activeElement as HTMLElement;
    const note = noteTitleOf(box);
    // The title of this note, or of the tree itself in its own note. A new tree name moves the card to that note,
    // because a note that embeds the tree can go on showing the old name.
    if (box.matches(".tc-title[contenteditable]") && (note === noteTitleOf(container) || note === rootTitle)) {
      const title = box.textContent?.trim() ?? "";
      if (title && title !== note) {
        const next = { tree: rootTitle === note ? title : rootTitle, note: title, addCard: true };
        // Set before the blur, for a new board that is drawn during it.
        handOver(next);
        box.blur();
        // A name that is taken goes back in the box, and nothing is drawn again.
        handedOverRef.current = handOff !== next || box.textContent?.trim() === title;
        if (handedOverRef.current) return;
        handOff = undefined;
      } else box.blur();
    }
    addFirstCard();
  };

  useEffect(() => {
    if (!container) return;
    // False when a body editor, or anything else, has the cursor.
    const focusIsNowhere = (): boolean => !document.activeElement || document.activeElement === document.body;
    if (handOff?.tree === rootTitle && handOff.note === noteTitleOf(container)) {
      const { addCard } = handOff;
      handOff = undefined;
      if (addCard) addFirstCard();
      else if (focusIsNowhere()) focusStart(container);
    }
    // Without a body editor, Enter in a tree's title box leaves the cursor nowhere. This runs after the box saved the
    // name. A name that is taken keeps the cursor in the box.
    const frame = container.closest(".tc-tiddler-frame");
    const onEnter = (event: Event): void => {
      const { key, target, defaultPrevented } = event as KeyboardEvent;
      const box = titleBoxOf(container);
      if (key !== "Enter" || !defaultPrevented || target !== box || !focusIsNowhere()) return;
      // Not for a board further down in another note.
      if (rootTitle !== noteTitleOf(container)) return;
      const title = box?.textContent?.trim() ?? "";
      if (!title || title === rootTitle) focusStart(container);
      else handOver({ tree: title, note: title, addCard: false });
    };
    frame?.addEventListener("keydown", onEnter);
    return () => frame?.removeEventListener("keydown", onEnter);
    // Runs once for each board. A rename draws a new one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [container]);

  const placeCard = (title: string, placement: Placement | null): void => {
    if (!placement) return;
    renumberSiblings(placement);
    // The parent is written only when the card moves to another one. The first column also shows cards whose
    // parent is in Trash, and moving one of them up or down must not take it from that parent.
    const parent = placement.parent === nodes[title].parent ? undefined : placement.parent;
    writeNodeFields(title, { parent, order: placement.order });
    select(title);
  };

  /** A move up or down keeps the card, and so the toolbar, in place: Delete must not slide under the pointer. */
  const moveCard = (title: string, placement: Placement | null): void => {
    if (placement) {
      keepTopRef.current = cardTop(container, title);
      setMoves((count) => count + 1);
    }
    placeCard(title, placement);
  };

  const deleteCard = async (title: string): Promise<void> => {
    // Trash must get the text as typed, not as it was last saved.
    saveDraft();
    const count = savedCardsOf($tw.wiki, title).length;
    // Without Trash there is no way back, so one card is asked about too.
    const ask = count > 0 || !hasTrash();
    if (ask) {
      const nested = `this card and its ${count} nested card${count === 1 ? "" : "s"}`;
      const cards = count === 0 ? "this card" : nested;
      const ok = await confirmInWiki(
        hasTrash()
          ? { title: `Move ${cards} to Trash?`, text: "You can restore them from Trash.", action: "Move to Trash" }
          : {
              title: `Delete ${cards}?`,
              text: "This cannot be undone.",
              action: count ? "Delete cards" : "Delete card",
            },
      );
      if (!ok) return;
    }
    // A sync can change the cards while the question is open.
    const current = loadNodes(rootTitle);
    if (!current[title]) return;
    const fallback = nextSelectionAfterDelete(current, title);
    deleteCardCascade(title);
    setEditingTitle(null);
    select(fallback ?? current[title].parent);
    focusBoard();
    // The dialog gives the focus back to the delete button, which is now on the next card.
    if (ask) setTimeout(focusBoard);
  };

  // The edited card keeps the toolbar, so passing over another card cannot take it away mid-edit.
  const shownTitles = [editingTitle, hoveredTitle, selected];
  const toolbarTitle = shownTitles.find((title) => title && nodes[title]);

  const runAction = (title: string, action: CardAction): void => {
    if (action === "edit") beginEdit(title);
    else if (action === "addChild") addChild(title);
    else if (action === "addAfter") addSiblingAfter(title);
    else if (action === "outdent") placeCard(title, computeOutdent(nodes, title));
    else if (action === "indent") placeCard(title, computeIndent(nodes, title));
    else if (action === "moveUp") moveCard(title, computeMoveUp(nodes, title));
    else if (action === "moveDown") moveCard(title, computeMoveDown(nodes, title));
    else void deleteCard(title);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    // Keys on a link, a checkbox or a nested board in a card are theirs, not the board's.
    if (editingTitle || inside(event.currentTarget, event.target as Element, "[data-card-view]")) return;
    const onCard = (event.target as Element).matches("[data-card]");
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
        heldRef.current = event.repeat;
        const column = cardColumns[Math.max(path.length - 1, 0)] ?? [];
        const next = selected ? column.indexOf(selected) + (event.key === "ArrowUp" ? -1 : 1) : 0;
        if (column[next]) select(column[next]);
        break;
      }
      case "ArrowLeft": {
        event.preventDefault();
        select(path[path.length - 2] ?? "");
        break;
      }
      case "ArrowRight": {
        event.preventDefault();
        const kids = childrenOf(nodes, selected || rootTitle);
        const last = lastChildRef.current.get(selected || rootTitle);
        const next = last && kids.includes(last) ? last : kids[0];
        if (next) select(next);
        break;
      }
      case "Enter": {
        // An "+ Add card" button has the focus and adds to its own group.
        if (!onCard) break;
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
      // Space scrolls the page, which moves the tree out of view.
      case " ": {
        if (onCard) event.preventDefault();
        break;
      }
      // Without a selected card, Tab moves on to the next control on the page.
      case "Escape": {
        select("");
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
        // A button has the focus, not the selected card.
        if (!onCard) break;
        event.preventDefault();
        if (selected && !event.repeat) void deleteCard(selected);
        break;
      }
      default:
        break;
    }
  };

  const handlers: CardHandlers = {
    addChild,
    addAfterEdited: () => {
      // Without text there is nothing to go on from, so pressing the keys again leaves no row of empty cards.
      if (editingTitle && draftRef.current.trim() !== "") addSiblingAfter(editingTitle);
    },
    leaveEditor: focusBoard,
    showParent: (parent) => {
      focusBoard();
      select(parent);
    },
    editBlur: handleEditBlur,
    leaveToToolbar: focusToolbar,
    hover,
    // Tab reached a card with none selected. A press also gives the focus, but only its click selects.
    focusCard: (title) => {
      if (!selected && !pressingRef.current) select(title);
    },
    editorRef,
    cursorRef,
    draftRef,
    saveLater,
  };
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  // The card being edited stays until its edit ends, so the typed text is saved.
  if (!isTree && !nodes[editingTitle ?? ""]) {
    return (
      <div className="flex h-full items-center justify-center px-5 text-center text-[13px] text-muted-foreground [overflow-wrap:anywhere]">
        No tree named "{rootTitle}"
      </div>
    );
  }

  // What a screen reader says for the card that gets the focus.
  const describeCard = (title: string): string => {
    const column = cardColumns.find((cards) => cards.includes(title)) ?? [];
    const count = childrenOf(nodes, title).length;
    const text = boardText(title) || "Empty card";
    return `${text}, card ${column.indexOf(title) + 1} of ${column.length}, ${count} child card${count === 1 ? "" : "s"}`;
  };

  return (
    <div ref={rootRef} className="@container/tree flex h-full flex-col overflow-hidden">
      <div className="@container shrink-0">
        <div className="flex items-center gap-3 border-b border-border px-5 py-2.5 @max-[560px]:hidden">
          <span className="ml-auto text-[11px] text-muted-foreground @max-[560px]:hidden">
            ↑↓←→ move · Enter edit · Esc save · ⌘Enter new card · Tab indent · ⇧Tab outdent · ⌥F10 actions
            <span className="@max-[760px]:hidden"> · Esc, then Tab leaves the board</span>
          </span>
        </div>
      </div>
      <div
        ref={setContainer}
        role="group"
        aria-label={`Cards of ${rootTitle}`}
        data-board
        aria-description="Press Escape, then Tab to leave the board."
        onKeyDown={handleKeyDown}
        onMouseDownCapture={({ detail, target, currentTarget }) => {
          pressingRef.current = true;
          setTimeout(() => {
            pressingRef.current = false;
          });
          if (detail !== 1) return;
          const element = target as Element;
          const card = takesClick(currentTarget, element) ? null : element.closest<HTMLElement>("[data-card]");
          pressedCardRef.current = card?.dataset.card ?? null;
        }}
        onClickCapture={(event) => {
          // A click from the keyboard or a screen reader has no press, so the last pressed card is not its target.
          if (event.detail === 0) return;
          if (pressedCardRef.current === null) {
            // The empty board lets go of the selected card.
            if (!inside(event.currentTarget, event.target as Element, `[data-card], ${CONTROLS}`)) select("");
            return;
          }
          // A press on a card leaves its title behind.
          if (event.detail < 2 && takesClick(event.currentTarget, event.target as Element)) return;
          event.stopPropagation();
          if (event.detail === 2) beginEdit(pressedCardRef.current);
          else select(pressedCardRef.current);
        }}
        className="@container flex min-h-0 flex-1 gap-[56px] overflow-x-auto overflow-y-hidden bg-muted/25 py-4 pl-5 pr-[56px]"
      >
        {columns.length === 0 ? (
          <div className="flex w-full items-center justify-center">
            {/* The press leaves the cursor in the title box: saving the name there would draw the board again. */}
            <Button
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => {
                // In a note's embed, the editor takes this click as one on the block, and opens its form.
                event.stopPropagation();
                clickFirstCard();
              }}
            >
              + Add first card
            </Button>
          </div>
        ) : (
          columns.map((groups, depth) => (
            <Column
              key={depth}
              groups={groups}
              rootTitle={rootTitle}
              childCounts={childCounts}
              selectedTitle={selected}
              editingTitle={editingTitle}
              tabStop={tabStop}
              // Not while editing: each save would read the card again, over the typing.
              tabStopLabel={tabStop && !editingTitle ? describeCard(tabStop) : undefined}
              branch={branch}
              canAdd={isTree}
              handlersRef={handlersRef}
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
            addChild: !isTree,
            addAfter: !isTree,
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
  addChild: (parent: string) => void;
  addAfterEdited: () => void;
  leaveEditor: () => void;
  showParent: (parent: string) => void;
  editBlur: (event: ReactFocusEvent<HTMLElement>) => void;
  leaveToToolbar: () => void;
  hover: (title: string | null) => void;
  focusCard: (title: string) => void;
  editorRef: RefObject<HTMLTextAreaElement>;
  cursorRef: MutableRefObject<Cursor | null>;
  draftRef: MutableRefObject<string>;
  saveLater: () => void;
}

interface ColumnProps {
  groups: CardGroup[];
  rootTitle: string;
  childCounts: ReadonlyMap<string, number>;
  selectedTitle: string;
  editingTitle: string | null;
  tabStop: string;
  tabStopLabel: string | undefined;
  branch: ReadonlySet<string>;
  canAdd: boolean;
  handlersRef: RefObject<CardHandlers>;
}

/** The first line with text, to name a card by. */
const firstLine = (title: string): string => boardText(title).trim().split("\n")[0] || "Empty card";

/** A card's text as the board shows it, without the marks of a line break. */
const boardText = (title: string): string =>
  toBoard($tw.wiki.getTiddlerText(title, ""), $tw.wiki.getTiddler(title)?.fields.type);

function Column({
  groups,
  rootTitle,
  childCounts,
  selectedTitle,
  editingTitle,
  tabStop,
  tabStopLabel,
  branch,
  canAdd,
  handlersRef,
}: ColumnProps): ReactElement {
  // The spacers let any card, first or last, line up with the selected one.
  return (
    <div
      data-column
      className="relative w-[clamp(160px,calc(100cqw-34px),260px)] shrink-0 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      <div data-spacer aria-hidden className="h-[60%]" />
      <div className="flex flex-col gap-7">
        {groups.map(({ parent, cards }) => (
          <div key={parent} data-group={parent} className="flex flex-col gap-1.5">
            {parent !== rootTitle && (
              // A small board shows one column, so the parent of these cards is out of view.
              <Button
                type="button"
                variant="ghost"
                data-parent-line
                aria-label={`Parent card: ${firstLine(parent)}`}
                className="hidden h-6 justify-start px-1 text-[12px] font-normal text-muted-foreground @max-[560px]/tree:flex"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => handlersRef.current?.showParent(parent)}
              >
                <span className="truncate">‹ {firstLine(parent)}</span>
              </Button>
            )}
            {cards.map((title) => (
              <Card
                key={title}
                title={title}
                empty={!$tw.wiki.getTiddlerText(title, "")}
                childCount={childCounts.get(title) ?? 0}
                selected={title === selectedTitle}
                editing={title === editingTitle}
                tabStop={title === tabStop}
                label={title === tabStop ? tabStopLabel : undefined}
                dimmed={selectedTitle !== "" && !branch.has(title)}
                handlersRef={handlersRef}
              />
            ))}
            {canAdd && (
              <button
                type="button"
                className="flex justify-between rounded-md border border-dashed border-border px-3 py-2 text-left text-[12px] text-muted-foreground hover:border-foreground/30 hover:text-foreground"
                // Keeps the editor open until the click. Closing it on the press would move the button away.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => handlersRef.current?.addChild(parent)}
              >
                {cards.length > 0 ? "+ Add card" : "+ Add child card"}
                {cards.includes(selectedTitle) && (
                  <kbd aria-hidden className="font-sans">
                    ⌘Enter
                  </kbd>
                )}
              </button>
            )}
          </div>
        ))}
      </div>
      {/* The last card stays in view however far the column is scrolled. */}
      <div aria-hidden className="h-[calc(100%-80px)]" />
    </div>
  );
}

interface CardProps {
  title: string;
  empty: boolean;
  childCount: number;
  selected: boolean;
  editing: boolean;
  tabStop: boolean;
  label: string | undefined;
  dimmed: boolean;
  handlersRef: RefObject<CardHandlers>;
}

/** Drawn again only when its own props change. `handlersRef` keeps the handlers current without a new prop. */
const Card = memo(function Card(props: CardProps): ReactElement {
  const { title, empty, childCount, selected, editing, tabStop, label, dimmed, handlersRef } = props;
  const board = () => handlersRef.current as CardHandlers;

  // Browsers focus a new textarea with the cursor at the start. Runs only when editing starts, so a later click
  // in the text puts the cursor where the user clicked.
  useLayoutEffect(() => {
    const editor = handlersRef.current?.editorRef.current;
    if (!editing || !editor) return;
    fitHeight(editor);
    const cursor = handlersRef.current?.cursorRef.current;
    // An action from the keyboard moved the card: the focus stays on its toolbar button.
    if (!cursor || !document.activeElement?.closest('[role="toolbar"]')) editor.focus();
    editor.setSelectionRange(cursor?.start ?? editor.value.length, cursor?.end ?? editor.value.length);
    // The column scrolls, not the editor: show the end of a long text, where the cursor is.
    const column = editor.closest<HTMLElement>("[data-column]");
    if (!cursor && column) {
      column.scrollTop += Math.max(0, editor.getBoundingClientRect().bottom - column.getBoundingClientRect().bottom);
    }
  }, [editing, handlersRef]);

  return (
    <div
      data-card={title}
      role="group"
      aria-label={label}
      tabIndex={tabStop ? 0 : -1}
      onFocus={(event) => {
        if (event.target === event.currentTarget) board().focusCard(title);
      }}
      aria-current={selected || undefined}
      className={
        "rounded-lg border border-l-4 border-border bg-background px-3 py-2.5 text-[13px] leading-[1.45] text-foreground" +
        " focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring" +
        " transition-[opacity,box-shadow,border-color] duration-150 " +
        (selected || editing
          ? "border-l-primary shadow-md forced-colors:outline-2 forced-colors:outline-[Highlight]"
          : `border-l-transparent shadow-sm forced-colors:border-l-[Canvas] ${dimmed ? "opacity-70 hover:opacity-100" : ""}`)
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
            fitHeight(event.target);
            board().saveLater();
          }}
          onClick={(event) => event.stopPropagation()}
          onSelect={({ currentTarget }) => {
            board().cursorRef.current = { start: currentTarget.selectionStart, end: currentTarget.selectionEnd };
          }}
          onKeyDown={(event) => {
            // The keys belong to an input method. WebKit reports the one that ends it only as key code 229.
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Tab" && !event.shiftKey) {
              event.preventDefault();
              board().leaveToToolbar();
            } else if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              event.preventDefault();
              if (!event.repeat) board().addAfterEdited();
            } else if (event.key === "Escape") {
              event.preventDefault();
              board().leaveEditor();
            }
          }}
          onBlur={(event) => board().editBlur(event)}
          rows={1}
          className="block w-full resize-none overflow-hidden border-0 bg-transparent p-0 text-[13px] leading-[1.45] text-foreground outline-none"
        />
      ) : !empty ? (
        <CardView title={title} />
      ) : (
        <div className="italic text-muted-foreground">Empty card</div>
      )}
      {childCount > 0 && (
        <div className="flex items-center justify-end gap-0.5 text-[11px] text-muted-foreground">
          <span aria-hidden>{childCount}</span>
          <span className="sr-only">
            {childCount} child card{childCount === 1 ? "" : "s"}
          </span>
          <ChevronRight aria-hidden />
        </div>
      )}
    </div>
  );
});
