import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
  type Ref,
} from "react";

import { ArrowDown, ArrowUp } from "lucide-react";
import { Button } from "../components/ui/button";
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

interface BoardProps {
  rootTitle: string;
  /** Shows a button back to the list of trees. */
  onBack?: () => void;
}

export function Board({ rootTitle, onBack }: BoardProps): ReactElement {
  const [selectedPath, setSelectedPath] = useState<string[]>([]);
  const [editingTitle, setEditingTitle] = useState<string | null>(null);
  const [draftText, setDraftText] = useState("");
  // The card's text when the draft was opened or last saved. A different text in the wiki came from elsewhere.
  const savedTextRef = useRef("");
  const containerRef = useRef<HTMLDivElement | null>(null);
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
    containerRef.current?.focus();
  };

  const select = (title: string): void => {
    setSelectedPath(pathFor(nodes, rootTitle, title));
  };

  // Opens the editor without touching selection — the caller already knows
  // the right selectedPath (e.g. a card just created via createCard(), which
  // the closed-over `nodes` snapshot predates and so can't recompute a path
  // for).
  const openEditor = (title: string, overrideText?: string): void => {
    setEditingTitle(title);
    savedTextRef.current = $tw.wiki.getTiddlerText(title, "");
    setDraftText(overrideText ?? savedTextRef.current);
  };

  const beginEdit = (title: string, overrideText?: string): void => {
    select(title);
    openEditor(title, overrideText);
  };

  const saveDraft = (): void => {
    // A card deleted while it was being edited must not come back.
    if (!editingTitle || !$tw.wiki.getTiddler(editingTitle)) return;
    const stored = $tw.wiki.getTiddlerText(editingTitle, "");
    if (draftText === savedTextRef.current || draftText === stored) return;
    if (stored !== savedTextRef.current) {
      // The text also changed elsewhere, for example by a sync. Keep that version in a card below.
      const below = computeAddSiblingAfter(loadNodes(rootTitle), editingTitle);
      if (below) createCard(rootTitle, below, stored);
    }
    writeNodeFields(editingTitle, { text: draftText });
    savedTextRef.current = draftText;
  };

  /** Runs when the text loses focus. The focus stays where it went, so the next keys do not reach the board. */
  const commitEdit = (): void => {
    if (!editingTitle) return;
    saveDraft();
    setEditingTitle(null);
  };

  const cancelEdit = (): void => {
    setEditingTitle(null);
    focusBoard();
  };

  const addSiblingAfter = (title: string): void => {
    const placement = computeAddSiblingAfter(nodes, title);
    if (!placement) return;
    const created = createCard(rootTitle, placement);
    setSelectedPath(pathFor(nodes, rootTitle, title).slice(0, -1).concat(created));
    openEditor(created, "");
  };

  const addChild = (parentTitle: string): void => {
    const placement = computeAddChild(nodes, parentTitle);
    const created = createCard(rootTitle, placement);
    const parentPath = parentTitle === rootTitle ? [] : pathFor(nodes, rootTitle, parentTitle);
    setSelectedPath([...parentPath, created]);
    openEditor(created, "");
  };

  const addFirstCard = (): void => {
    addChild(rootTitle);
  };

  const indentSelected = (): void => {
    if (!selected) return;
    const placement = computeIndent(nodes, selected);
    if (!placement) return;
    writeNodeFields(selected, placement);
    setSelectedPath(pathFor(loadNodes(rootTitle), rootTitle, selected));
  };

  const outdentSelected = (): void => {
    if (!selected) return;
    const placement = computeOutdent(nodes, selected);
    if (!placement) return;
    writeNodeFields(selected, placement);
    setSelectedPath(pathFor(loadNodes(rootTitle), rootTitle, selected));
  };

  const moveSelected = (direction: "up" | "down"): void => {
    if (!selected) return;
    const placement = direction === "up" ? computeMoveUp(nodes, selected) : computeMoveDown(nodes, selected);
    if (!placement) return;
    writeNodeFields(selected, placement);
  };

  const deleteSelected = (): void => {
    if (!selected) return;
    const descendantCount = descendantsOf(nodes, selected).length;
    if (descendantCount > 0) {
      const ok = window.confirm(
        `Delete this card and its ${descendantCount} nested card${descendantCount === 1 ? "" : "s"}? This cannot be undone.`,
      );
      if (!ok) return;
    }
    const fallback = nextSelectionAfterDelete(nodes, selected);
    deleteCardCascade(nodes, selected);
    if (fallback) {
      setSelectedPath(pathFor(loadNodes(rootTitle), rootTitle, fallback));
    } else {
      setSelectedPath(activePath.slice(0, -1));
    }
    focusBoard();
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (editingTitle) return;
    switch (event.key) {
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
        if (event.shiftKey) outdentSelected();
        else indentSelected();
        break;
      }
      case "Backspace":
      case "Delete": {
        event.preventDefault();
        if (!event.repeat) deleteSelected();
        break;
      }
      default:
        break;
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex shrink-0 items-center gap-3 border-b border-border px-5 py-2.5">
        {onBack && (
          <>
            <Button type="button" variant="ghost" className="h-7 px-2 text-[12.5px]" onClick={onBack}>
              ← Trees
            </Button>
            <span className="truncate text-[13.5px] font-semibold text-foreground">{rootTitle}</span>
          </>
        )}
        <span className="ml-auto text-[11px] text-muted-foreground">
          ↑↓ move · →/Enter open/edit · ⌘Enter new card · Tab indent · ⇧Tab outdent
        </span>
      </div>
      <div
        ref={containerRef}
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
        className="flex min-h-0 flex-1 gap-3 overflow-x-auto overflow-y-hidden bg-muted/25 px-5 py-4 outline-none"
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
              draftText={draftText}
              onBeginEdit={beginEdit}
              onCommitEdit={commitEdit}
              onCancelEdit={cancelEdit}
              onDraftChange={setDraftText}
              onAddSiblingAfter={addSiblingAfter}
              onAddChild={addChild}
              onIndent={(title) => {
                select(title);
                indentSelected();
              }}
              onOutdent={(title) => {
                select(title);
                outdentSelected();
              }}
              onMoveUp={(title) => {
                select(title);
                moveSelected("up");
              }}
              onMoveDown={(title) => {
                select(title);
                moveSelected("down");
              }}
              onDelete={(title) => {
                select(title);
                deleteSelected();
              }}
              hasChildren={(title) => childrenOf(nodes, title).length > 0}
            />
          ))
        )}
      </div>
    </div>
  );
}

interface ColumnProps {
  titles: string[];
  selectedTitle: string | undefined;
  editingTitle: string | null;
  draftText: string;
  onBeginEdit: (title: string) => void;
  onCommitEdit: () => void;
  onCancelEdit: () => void;
  onDraftChange: (text: string) => void;
  onAddSiblingAfter: (title: string) => void;
  onAddChild: (title: string) => void;
  onIndent: (title: string) => void;
  onOutdent: (title: string) => void;
  onMoveUp: (title: string) => void;
  onMoveDown: (title: string) => void;
  onDelete: (title: string) => void;
  hasChildren: (title: string) => boolean;
}

function Column({
  titles,
  selectedTitle,
  editingTitle,
  draftText,
  onBeginEdit,
  onCommitEdit,
  onCancelEdit,
  onDraftChange,
  onAddSiblingAfter,
  onAddChild,
  onIndent,
  onOutdent,
  onMoveUp,
  onMoveDown,
  onDelete,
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
          cardRef={title === selectedTitle ? selectedCardRef : undefined}
          title={title}
          selected={title === selectedTitle}
          editing={title === editingTitle}
          draftText={draftText}
          hasChildren={hasChildren(title)}
          onBeginEdit={() => onBeginEdit(title)}
          onCommitEdit={onCommitEdit}
          onCancelEdit={onCancelEdit}
          onDraftChange={onDraftChange}
          onAddSiblingAfter={() => onAddSiblingAfter(title)}
          onAddChild={() => onAddChild(title)}
          onIndent={() => onIndent(title)}
          onOutdent={() => onOutdent(title)}
          onMoveUp={() => onMoveUp(title)}
          onMoveDown={() => onMoveDown(title)}
          onDelete={() => onDelete(title)}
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
  selected: boolean;
  editing: boolean;
  draftText: string;
  hasChildren: boolean;
  cardRef?: Ref<HTMLDivElement>;
  onBeginEdit: () => void;
  onCommitEdit: () => void;
  onCancelEdit: () => void;
  onDraftChange: (text: string) => void;
  onAddSiblingAfter: () => void;
  onAddChild: () => void;
  onIndent: () => void;
  onOutdent: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDelete: () => void;
}

function Card({
  title,
  selected,
  editing,
  draftText,
  hasChildren,
  cardRef,
  onBeginEdit,
  onCommitEdit,
  onCancelEdit,
  onDraftChange,
  onAddSiblingAfter,
  onAddChild,
  onIndent,
  onOutdent,
  onMoveUp,
  onMoveDown,
  onDelete,
}: CardProps): ReactElement {
  const text = editing ? draftText : $tw.wiki.getTiddlerText(title, "");
  const editorRef = useRef<HTMLTextAreaElement | null>(null);

  // Browsers focus a new textarea with the cursor at the start. Runs only when editing starts, so a later click
  // in the text puts the cursor where the user clicked.
  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!editing || !editor) return;
    editor.setSelectionRange(editor.value.length, editor.value.length);
    editor.scrollTop = editor.scrollHeight;
  }, [editing]);

  return (
    <div
      ref={cardRef}
      data-card={title}
      className={
        "group rounded-lg border border-l-4 border-border bg-background px-3 py-2.5 text-[13px] leading-[1.45] text-foreground" +
        " transition-[opacity,box-shadow,border-color] duration-150 " +
        (selected || editing
          ? "border-l-primary opacity-100 shadow-md"
          : "border-l-transparent opacity-55 shadow-sm hover:opacity-90")
      }
    >
      {editing ? (
        <textarea
          ref={editorRef}
          autoFocus
          aria-label="Card text"
          value={draftText}
          onChange={(event) => onDraftChange(event.target.value)}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === "Escape" || ((event.metaKey || event.ctrlKey) && event.key === "Enter")) {
              event.preventDefault();
              onCancelEdit();
            }
          }}
          onBlur={onCommitEdit}
          rows={4}
          className="w-full resize-none border-0 bg-transparent p-0 text-[13px] leading-[1.45] text-foreground outline-none"
        />
      ) : text ? (
        <div className="whitespace-pre-wrap break-words">{text}</div>
      ) : (
        <div className="italic text-muted-foreground">Empty card</div>
      )}
      {hasChildren && !editing && <div className="mt-1 text-[10.5px] text-muted-foreground">has nested cards →</div>}
      {selected && !editing && (
        <div className="mt-1.5 flex flex-wrap gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
          <CardActionButton label="Edit" onClick={onBeginEdit} />
          <CardActionButton label="+ Child" onClick={onAddChild} />
          <CardActionButton label="+ Sibling" onClick={onAddSiblingAfter} />
          <CardActionButton label="Indent" onClick={onIndent} />
          <CardActionButton label="Outdent" onClick={onOutdent} />
          <CardActionButton label="Move up" icon={<ArrowUp aria-hidden size={11} />} onClick={onMoveUp} />
          <CardActionButton label="Move down" icon={<ArrowDown aria-hidden size={11} />} onClick={onMoveDown} />
          <CardActionButton label="Delete" onClick={onDelete} />
        </div>
      )}
    </div>
  );
}

function CardActionButton({
  label,
  icon,
  onClick,
}: {
  label: string;
  icon?: ReactElement;
  onClick: () => void;
}): ReactElement {
  return (
    <button
      type="button"
      aria-label={icon ? label : undefined}
      className="rounded border border-border bg-secondary px-1.5 py-0.5 text-[10.5px] text-muted-foreground hover:text-foreground"
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
    >
      {icon ?? label}
    </button>
  );
}
