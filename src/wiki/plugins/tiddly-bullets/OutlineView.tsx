/**
 * Shared interactive outline UI: a Workflowy-style nested bullet tree rooted at
 * `rootTitle`'s own `list` field, where every bullet is a first-class tiddler (a
 * separate page that can hold its own rich, multi-block content). Mounted from two
 * places: the `tiddly-editor` outlineBlock NodeView (the primary, WYSIWYG surface) and
 * the standalone `tiddly-bullets-outline` TW widget (a fallback for contexts that render
 * wikitext outside the block editor, e.g. transclusion previews).
 *
 * "Zooming" into a bullet is just navigating to it (`tm-navigate`) -- it opens as its own
 * page, which can host its own outline block rooted at its own `list` field.
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
} from "react";
import { ChevronRight } from "lucide-react";

import {
  ROOT_ID,
  buildTreeFromTiddlers,
  collectReachableTitles,
  diffTrees,
  getVisibleFlatList,
  indentNode,
  insertChild,
  insertSiblingAfter,
  moveNodeDown,
  moveNodeUp,
  nextUntitledPageTitle,
  OUTLINE_COLLAPSED_FIELD,
  OUTLINE_DONE_FIELD,
  OUTLINE_PARENT_FIELD,
  outdentNode,
  removeSubtree,
  renameNode,
  toggleCollapsed,
  toggleDone,
  treeToTiddlerPatches,
  type BulletTree,
} from "./bullets-core";
import { stringifyTwList } from "../shared-tags";
import { cookieKind, formatCookie, progressFor } from "../tiddly-org/cookies";
import { readTodoSequence, TODO_KEYWORDS_CONFIG } from "../tiddly-org/todo-actions";
import { followRename } from "../lib/follow-rename";
import { stashNotes } from "../lib/stash-notes";
import { cardsOf } from "../lib/tree-family";
import { TRASH_STORE_TITLE, parseStore, serializeStore } from "../tiddly-trash/trash-core";
import { SAVE_NOW_EVENT } from "../lib/save-now";

declare const $tw: {
  Tiddler: new (...parts: unknown[]) => unknown;
  rootWidget?: { dispatchEvent?: (event: Record<string, unknown>) => void };
  utils: {
    each<T>(
      collection: Record<string, T> | T[] | null | undefined,
      callback: (value: T, key: string | number) => void,
    ): void;
    stringifyDate(value: Date): string;
    stringifyList(values: string[]): string;
  };
  wiki: {
    addTiddler(tiddler: unknown): void;
    deleteTiddler(title: string): void;
    renameTiddler(from: string, to: string, options: Record<string, boolean>): void;
    tiddlerExists(title: string): boolean;
    isShadowTiddler(title: string): boolean;
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerText(title: string, defaultText?: string): string;
    getTiddlerList(title: string, field?: string): string[];
    filterTiddlers(filter: string): string[];
    addEventListener(type: "change", listener: (changes: Record<string, unknown>) => void): void;
    removeEventListener(type: "change", listener: (changes: Record<string, unknown>) => void): void;
  };
};

/** Org progress cookie (`[1/3]`) for a bullet with checkboxes or task-state children. */
function rowCookie(id: string, childIds: string[]): string | undefined {
  const text = $tw.wiki.getTiddlerText(id, "");
  const seq = readTodoSequence($tw.wiki.getTiddlerText(TODO_KEYWORDS_CONFIG, ""));
  const children = childIds.map((child) => $tw.wiki.getTiddler(child)?.fields ?? {});
  const progress = progressFor(text, children, seq);
  return progress.total > 0 ? formatCookie(progress, cookieKind(id, text)) : undefined;
}

function tiddlerFieldsToSerializable(fields: Record<string, unknown>): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  $tw.utils.each(fields, (value, name) => {
    const key = String(name);
    if (typeof value === "string") {
      out[key] = value;
      return;
    }
    if (value instanceof Date) {
      out[key] = $tw.utils.stringifyDate(value);
      return;
    }
    if (Array.isArray(value)) {
      out[key] = $tw.utils.stringifyList(value as string[]);
      return;
    }
    if (value == null) return;
    out[key] = String(value);
  });
  return out;
}

function loadTree(rootTitle: string): BulletTree {
  const wiki = $tw.wiki;
  const rootChildren = wiki.getTiddlerList(rootTitle, "list");
  const reachable = collectReachableTitles(rootChildren, (title) => wiki.getTiddlerList(title, "list"));
  const snapshots = reachable
    .map((title) => ({ title, tiddler: wiki.getTiddler(title) }))
    .filter((entry): entry is { title: string; tiddler: { fields: Record<string, unknown> } } => !!entry.tiddler)
    .map(({ title, tiddler }) => ({ ...tiddler.fields, title }));
  return buildTreeFromTiddlers(rootChildren, snapshots);
}

function persist(rootTitle: string, prevTree: BulletTree, nextTree: BulletTree): void {
  const wiki = $tw.wiki;
  const diff = diffTrees(prevTree, nextTree);
  if (diff.changed.length === 0 && diff.removed.length === 0 && !diff.rootChanged) return;

  const { rootList, nodes } = treeToTiddlerPatches(nextTree);
  const changedSet = new Set(diff.changed);
  for (const patch of nodes) {
    if (!changedSet.has(patch.title)) continue;
    wiki.addTiddler(new $tw.Tiddler(wiki.getTiddler(patch.title), { title: patch.title, ...patch.fields }));
  }
  // A vanished id is a rename's old title (its content moved to the new title, so this is a
  // plain hard delete, never a trash entry) or a leftover from a caller that detached a node
  // without deleting it itself. Explicit subtree removal (trashRemovedPages) already deleted
  // its ids before persist() runs, so deleting them again here is a harmless no-op.
  for (const id of diff.removed) {
    if (wiki.getTiddler(id)) wiki.deleteTiddler(id);
  }
  if (diff.rootChanged) {
    wiki.addTiddler(new $tw.Tiddler(wiki.getTiddler(rootTitle), { title: rootTitle, list: stringifyTwList(rootList) }));
  }
}

/** Fields an emptied line's note can carry and still hold nothing of its own. */
const EMPTY_NOTE_FIELDS = new Set([
  "title",
  "list",
  "type",
  "created",
  "modified",
  "creator",
  "modifier",
  "bag",
  "revision",
  OUTLINE_PARENT_FIELD,
  OUTLINE_DONE_FIELD,
  OUTLINE_COLLAPSED_FIELD,
]);

/** True when a hard delete would lose something: a field with a value, or the note's tree cards. */
function holdsContent(title: string): boolean {
  const fields = Object.entries($tw.wiki.getTiddler(title)?.fields ?? {});
  return (
    fields.some(([name, value]) => !EMPTY_NOTE_FIELDS.has(name) && String(value) !== "") ||
    cardsOf($tw.wiki, title).length > 0
  );
}

/** Soft-deletes each removed page through the same trash store `tiddly-trash` uses, so it's recoverable from Trash. */
function trashRemovedPages(removedIds: string[]): void {
  if (removedIds.length === 0) return;
  const wiki = $tw.wiki;
  const { store, removed } = stashNotes(
    parseStore(wiki.getTiddlerText(TRASH_STORE_TITLE, "")),
    wiki,
    removedIds,
    tiddlerFieldsToSerializable,
  );
  wiki.addTiddler(
    new $tw.Tiddler(wiki.getTiddler(TRASH_STORE_TITLE), {
      title: TRASH_STORE_TITLE,
      type: "application/json",
      text: serializeStore(store),
    }),
  );
  for (const title of removed) wiki.deleteTiddler(title);
}

const STORY_LIST_TITLE = "$:/StoryList";

// A plain `tm-navigate` dispatch only bubbles to listeners on its own widget's ancestor
// chain; a React component mounted outside TW's widget tree (like this one) has no such
// ancestor to bubble to. Prepending the title to $:/StoryList directly is the same
// mechanism tiddly-trash's restore flow uses to open a tiddler from outside the tree.
function navigateTo(title: string): void {
  const wiki = $tw.wiki;
  const list = wiki.getTiddlerList(STORY_LIST_TITLE).filter((t) => t !== title);
  wiki.addTiddler(
    new $tw.Tiddler(wiki.getTiddler(STORY_LIST_TITLE), { title: STORY_LIST_TITLE, list: [title, ...list] }),
  );
}

/** A new line's note is "Untitled" or "Untitled 2" until it is named; the line itself shows empty. */
const UNNAMED = /^Untitled( \d+)?$/;

type FocusRequest = { id: string; selectAll?: boolean };

function CollapseToggle({
  hasChildren,
  collapsed,
  onToggle,
}: {
  hasChildren: boolean;
  collapsed: boolean;
  onToggle: () => void;
}): ReactElement {
  return (
    <button
      type="button"
      aria-label={collapsed ? "Expand" : "Collapse"}
      onClick={onToggle}
      className={
        "grid size-4 shrink-0 place-items-center rounded-sm border-0 bg-transparent p-0 text-muted-foreground/70 hover:text-foreground" +
        (hasChildren ? " cursor-pointer" : " invisible")
      }
      tabIndex={-1}
    >
      <ChevronRight aria-hidden className={collapsed ? "" : "rotate-90"} />
    </button>
  );
}

interface BulletRowProps {
  id: string;
  depth: number;
  done: boolean;
  collapsed: boolean;
  hasChildren: boolean;
  cookie?: string;
  registerInput: (id: string, el: HTMLInputElement | null) => void;
  /** False when the note keeps its old name. */
  onCommitRename: (id: string, nextTitle: string) => boolean;
  onKeyDown: (id: string, draft: string, commit: () => string, event: KeyboardEvent<HTMLInputElement>) => void;
  onToggleCollapsed: (id: string) => void;
  onToggleDone: (id: string) => void;
  onOpen: (id: string) => void;
}

function BulletRow(props: BulletRowProps): ReactElement {
  const {
    id,
    depth,
    done,
    collapsed,
    hasChildren,
    cookie,
    registerInput,
    onCommitRename,
    onKeyDown,
    onToggleCollapsed,
    onToggleDone,
    onOpen,
  } = props;
  const shown = UNNAMED.test(id) ? "" : id;
  const [draft, setDraft] = useState(shown);
  const editingRef = useRef(false);
  const typedRef = useRef(false);

  useEffect(() => {
    if (!editingRef.current) setDraft(shown);
  }, [shown]);

  const commit = useCallback((): string => {
    editingRef.current = false;
    const trimmed = draft.trim();
    if (!trimmed || trimmed === id || !onCommitRename(id, trimmed)) {
      setDraft(shown);
      return id;
    }
    return trimmed;
  }, [draft, id, shown, onCommitRename]);

  return (
    <div className="group flex items-start gap-1 py-[3px]" style={{ paddingLeft: depth * 22 }} data-bullet-row={id}>
      <CollapseToggle hasChildren={hasChildren} collapsed={collapsed} onToggle={() => onToggleCollapsed(id)} />
      <button
        type="button"
        aria-label="Open page"
        onClick={() => onOpen(id)}
        className="mt-[7px] grid size-4 shrink-0 cursor-pointer place-items-center bg-transparent p-0"
        tabIndex={-1}
      >
        <span
          className={
            "block rounded-full transition-transform group-hover:scale-125 " +
            (hasChildren ? "size-[7px] bg-foreground/70 ring-2 ring-foreground/15" : "size-[5px] bg-foreground/50")
          }
        />
      </button>
      <input
        type="checkbox"
        checked={done}
        onChange={() => onToggleDone(id)}
        aria-label={done ? "Mark not done" : "Mark done"}
        className="mt-[6px] size-[13px] shrink-0 cursor-pointer accent-primary"
        tabIndex={-1}
      />
      <input
        ref={(el) => registerInput(id, el)}
        type="text"
        value={draft}
        data-bullet-id={id}
        onFocus={() => {
          editingRef.current = true;
          typedRef.current = false;
        }}
        onChange={(event) => {
          typedRef.current = true;
          setDraft(event.target.value);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          // With no input since focus, undo and redo would change text elsewhere in the note.
          const undo = (event.metaKey || event.ctrlKey) && /^[zy]$/i.test(event.key);
          if (undo && !typedRef.current) event.preventDefault();
          else onKeyDown(id, draft, commit, event);
        }}
        className={
          "min-w-0 flex-1 border-0 bg-transparent py-[2px] text-[13.5px] leading-[1.4] outline-none placeholder:text-muted-foreground/60" +
          (done ? " text-muted-foreground/70 line-through" : " text-foreground")
        }
        placeholder="Untitled"
        spellCheck={false}
      />
      {cookie && <span className="mt-[4px] shrink-0 text-[11px] tabular-nums text-muted-foreground">{cookie}</span>}
    </div>
  );
}

export interface OutlineViewProps {
  rootTitle: string;
  /** When drawn, add a first line to an empty outline and focus it. An outline with lines takes no focus. */
  autoFocus?: boolean;
}

export function OutlineView({ rootTitle, autoFocus }: OutlineViewProps): ReactElement {
  const [tree, setTree] = useState<BulletTree>(() => loadTree(rootTitle));
  const treeRef = useRef(tree);
  treeRef.current = tree;
  const focusRequestRef = useRef<FocusRequest | null>(null);
  const inputsRef = useRef<Map<string, HTMLInputElement>>(new Map());
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setTree(loadTree(rootTitle));
  }, [rootTitle]);

  useEffect(() => {
    const onChange = (changes: Record<string, unknown>) => {
      const changedTitles = Object.keys(changes);
      const relevant = changedTitles.some((title) => title === rootTitle || title in treeRef.current);
      if (relevant) setTree(loadTree(rootTitle));
    };
    $tw.wiki.addEventListener("change", onChange);
    return () => $tw.wiki.removeEventListener("change", onChange);
  }, [rootTitle]);

  const applyMutation = useCallback(
    (mutate: (current: BulletTree) => BulletTree) => {
      const prev = treeRef.current;
      const next = mutate(prev);
      if (next === prev) return;
      treeRef.current = next;
      setTree(next);
      persist(rootTitle, prev, next);
    },
    [rootTitle],
  );

  const registerInput = useCallback((id: string, el: HTMLInputElement | null) => {
    if (el) inputsRef.current.set(id, el);
    else inputsRef.current.delete(id);
  }, []);

  const rows = useMemo(() => getVisibleFlatList(tree, ROOT_ID), [tree]);

  useLayoutEffect(() => {
    const request = focusRequestRef.current;
    if (!request) return;
    focusRequestRef.current = null;
    const el = inputsRef.current.get(request.id);
    if (!el) return;
    el.focus();
    if (request.selectAll) el.select();
  }, [rows]);

  const freshTitle = useCallback((reserved = ""): string => {
    const existing = new Set([...$tw.wiki.filterTiddlers("[all[tiddlers]]"), reserved]);
    return nextUntitledPageTitle(existing);
  }, []);

  const addFirstBullet = useCallback(() => {
    const id = freshTitle();
    applyMutation((t) => insertChild(t, ROOT_ID, id));
    focusRequestRef.current = { id, selectAll: true };
  }, [applyMutation, freshTitle]);

  useEffect(() => {
    if (!autoFocus) return;
    // Later: ProseMirror takes the focus back once it has drawn the block it inserted.
    const timer = setTimeout(() => {
      // A note not yet saved must be written first, or the first line creates it without its template.
      window.dispatchEvent(new Event(SAVE_NOW_EVENT));
      // Never an existing line: the next words would rename its note.
      if (!treeRef.current[ROOT_ID]?.children.length) addFirstBullet();
    });
    return () => clearTimeout(timer);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleCommitRename = useCallback(
    (id: string, nextTitle: string): boolean => {
      const wiki = $tw.wiki;
      // A row that is already gone can still blur. A taken name would overwrite that note.
      // renameTiddler trims the old title, so a padded one would miss its note.
      if (!treeRef.current[id] || id !== id.trim()) return false;
      if (wiki.tiddlerExists(nextTitle) || wiki.isShadowTiddler(nextTitle)) return false;
      // Before the rename: a card's own cards are found through the old note.
      followRename(id, nextTitle);
      // Keeps the note's text and fields, and relinks every list, so other outlines keep the line.
      wiki.renameTiddler(id, nextTitle, { dontRenameInTags: true });
      applyMutation((t) => renameNode(t, id, nextTitle));
      return true;
    },
    [applyMutation],
  );

  const handleToggleCollapsed = useCallback(
    (id: string) => {
      applyMutation((t) => toggleCollapsed(t, id));
    },
    [applyMutation],
  );

  const handleToggleDone = useCallback(
    (id: string) => {
      applyMutation((t) => toggleDone(t, id));
    },
    [applyMutation],
  );

  const handleKeyDown = useCallback(
    (id: string, draft: string, commit: () => string, event: KeyboardEvent<HTMLInputElement>) => {
      const input = event.currentTarget;
      const index = rows.findIndex((row) => row.id === id);

      // Modifier-key combos are checked before their plain-key counterparts below --
      // `event.key === "Enter"` alone would otherwise match Ctrl/Cmd+Enter too.
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        applyMutation((t) => toggleDone(t, id));
        return;
      }

      // Without Shift, the system uses these keys to delete a word or to the start of the line.
      if ((event.metaKey || event.ctrlKey) && event.key === "Backspace") {
        if (!event.shiftKey) return;
        const node = treeRef.current[id];
        if (event.repeat || !node || node.children.length > 0) return;
        event.preventDefault();
        const fallbackId = rows[index - 1]?.id ?? rows[index + 1]?.id;
        applyMutation((t) => {
          const { tree: next, removedIds } = removeSubtree(t, id);
          trashRemovedPages(removedIds);
          return next;
        });
        if (fallbackId) focusRequestRef.current = { id: fallbackId };
        return;
      }

      if (event.key === "Enter") {
        event.preventDefault();
        // Picked before the rename frees this line's old title: rows are keyed by title, so a new
        // line with that title would take over the old row and its words.
        const newId = freshTitle(draft.trim());
        const committedId = commit();
        applyMutation((t) => insertSiblingAfter(t, committedId, newId));
        focusRequestRef.current = { id: newId, selectAll: true };
        return;
      }

      if (event.key === "Tab") {
        event.preventDefault();
        const committedId = commit();
        if (event.shiftKey) {
          applyMutation((t) => outdentNode(t, committedId));
        } else {
          applyMutation((t) => indentNode(t, committedId));
        }
        focusRequestRef.current = { id: committedId };
        return;
      }

      if (event.key === "Backspace" && input.selectionStart === 0 && input.selectionEnd === 0 && draft === "") {
        const node = treeRef.current[id];
        if (event.repeat || !node || node.children.length > 0) return;
        // An unnamed line shows empty even when its note is not, so nothing here was cleared.
        if (UNNAMED.test(id) && holdsContent(id)) return;
        const previousId = rows[index - 1]?.id;
        event.preventDefault();
        if (holdsContent(id)) trashRemovedPages([id]);
        applyMutation((t) => removeSubtree(t, id).tree);
        if (previousId) focusRequestRef.current = { id: previousId };
        return;
      }

      if (event.key === "ArrowUp" && !event.altKey) {
        const previousId = rows[index - 1]?.id;
        if (!previousId) return;
        event.preventDefault();
        inputsRef.current.get(previousId)?.focus();
        return;
      }

      if (event.key === "ArrowDown" && !event.altKey) {
        const nextId = rows[index + 1]?.id;
        if (!nextId) return;
        event.preventDefault();
        inputsRef.current.get(nextId)?.focus();
        return;
      }

      if (event.altKey && event.key === "ArrowUp") {
        event.preventDefault();
        applyMutation((t) => moveNodeUp(t, id));
        focusRequestRef.current = { id };
        return;
      }

      if (event.altKey && event.key === "ArrowDown") {
        event.preventDefault();
        applyMutation((t) => moveNodeDown(t, id));
        focusRequestRef.current = { id };
        return;
      }
    },
    [rows, applyMutation, freshTitle],
  );

  return (
    <div ref={containerRef} className="tiddly-outline-block" contentEditable={false}>
      <div>
        {rows.map((row) => {
          const node = tree[row.id];
          if (!node) return null;
          return (
            <BulletRow
              key={row.id}
              id={row.id}
              depth={row.depth}
              done={node.done}
              collapsed={node.collapsed}
              hasChildren={node.children.length > 0}
              cookie={rowCookie(row.id, node.children)}
              registerInput={registerInput}
              onCommitRename={handleCommitRename}
              onKeyDown={handleKeyDown}
              onToggleCollapsed={handleToggleCollapsed}
              onToggleDone={handleToggleDone}
              onOpen={navigateTo}
            />
          );
        })}
      </div>

      {rows.length === 0 && (
        <button
          type="button"
          onClick={addFirstBullet}
          className="cursor-pointer rounded-md border border-dashed border-border bg-transparent px-3 py-2 text-[13px] text-muted-foreground hover:text-foreground"
        >
          + Add your first bullet
        </button>
      )}
    </div>
  );
}
