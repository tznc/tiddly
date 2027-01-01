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
  memo,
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
import { orgEnabled } from "../tiddly-org/enabled";
import { type FieldPatch, isDoneKeyword, TODO_FIELD, type TodoSequence } from "../tiddly-org/org-core";
import { nextTodoPatch, readTodoSequence, TODO_KEYWORDS_CONFIG, toFloating } from "../tiddly-org/todo-actions";
import { followRename } from "../lib/follow-rename";
import { stashNotes } from "../lib/stash-notes";
import { writeStore } from "../lib/trash-store";
import { cardsOf } from "../lib/tree-family";
import { TRASH_STORE_TITLE, parseStore } from "../tiddly-trash/trash-core";
import { SAVE_NOW_EVENT } from "../lib/save-now";

declare const $tw: {
  Tiddler: new (...parts: unknown[]) => unknown;
  Story: new () => { navigateTiddler(title: string): void };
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
    addToHistory(title: string): void;
    addTiddler(tiddler: unknown): void;
    deleteTiddler(title: string): void;
    renameTiddler(from: string, to: string, options: Record<string, boolean>): void;
    tiddlerExists(title: string): boolean;
    isShadowTiddler(title: string): boolean;
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerText(title: string, defaultText?: string): string;
    getTiddlerList(title: string, field?: string): string[];
    getTiddlerBacklinks(title: string): string[];
    getTiddlerBacktranscludes(title: string): string[];
    getTiddlersWithTag(tag: string): string[];
    filterTiddlers(filter: string): string[];
    addEventListener(type: "change", listener: (changes: Record<string, unknown>) => void): void;
    removeEventListener(type: "change", listener: (changes: Record<string, unknown>) => void): void;
  };
};

/** Org progress cookie (`[1/3]`) for a bullet with checkboxes or task-state children. */
function rowCookie(id: string, childIds: string[], seq: TodoSequence): string | undefined {
  const text = $tw.wiki.getTiddlerText(id, "");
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

export function loadTree(rootTitle: string): BulletTree {
  const wiki = $tw.wiki;
  const rootChildren = wiki.getTiddlerList(rootTitle, "list");
  const reachable = collectReachableTitles(rootChildren, (title) => wiki.getTiddlerList(title, "list"));
  const snapshots = reachable
    .map((title) => ({ title, tiddler: wiki.getTiddler(title) }))
    .filter((entry): entry is { title: string; tiddler: { fields: Record<string, unknown> } } => !!entry.tiddler)
    .map(({ title, tiddler }) => ({ ...tiddler.fields, title }));
  return buildTreeFromTiddlers(rootChildren, snapshots);
}

/** A tick or untick of a task also moves its state: it closes or repeats the task as the Agenda does. */
function taskPatch(title: string, done: boolean, parent: string): FieldPatch {
  const fields = $tw.wiki.getTiddler(title)?.fields;
  if (!fields?.[TODO_FIELD] || !orgEnabled($tw.wiki)) return {};
  const seq = readTodoSequence($tw.wiki.getTiddlerText(TODO_KEYWORDS_CONFIG));
  const target = (done ? seq.done : seq.active)[0];
  if (!target || isDoneKeyword(String(fields[TODO_FIELD]), seq) === done) return {};
  return nextTodoPatch({ [OUTLINE_PARENT_FIELD]: parent, ...fields }, seq, toFloating(new Date()), target);
}

function persist(rootTitle: string, prevTree: BulletTree, nextTree: BulletTree): void {
  const wiki = $tw.wiki;
  const diff = diffTrees(prevTree, nextTree);
  if (diff.changed.length === 0 && diff.removed.length === 0 && !diff.rootChanged) return;

  const { rootList, nodes } = treeToTiddlerPatches(nextTree);
  // The tree holds only notes that exist. A list may also name notes not written yet: keep those.
  const listFor = (title: string, children: string[]): string | undefined => {
    const stored = wiki.getTiddlerList(title, "list");
    const unwritten = stored.filter((name) => !Object.hasOwn(prevTree, name) && !wiki.tiddlerExists(name));
    const held = stored.filter((name) => !unwritten.includes(name));
    if (held.join("\n") === children.join("\n")) return undefined;
    return stringifyTwList([...children, ...unwritten]);
  };
  const changedSet = new Set(diff.changed);
  for (const patch of nodes) {
    if (!changedSet.has(patch.title)) continue;
    const { done, parent } = nextTree[patch.title];
    const ticked = prevTree[patch.title] && prevTree[patch.title].done !== done;
    const task = ticked ? taskPatch(patch.title, done, parent) : {};
    const { list: _, ...fields } = patch.fields;
    const list = listFor(patch.title, nextTree[patch.title].children);
    const made = wiki.tiddlerExists(patch.title) ? {} : { [MADE_FIELD]: "yes" };
    wiki.addTiddler(
      new $tw.Tiddler(wiki.getTiddler(patch.title), {
        title: patch.title,
        ...fields,
        ...made,
        ...(list === undefined ? {} : { list }),
        ...task,
      }),
    );
  }
  const list = diff.rootChanged ? listFor(rootTitle, rootList) : undefined;
  if (list !== undefined) wiki.addTiddler(new $tw.Tiddler(wiki.getTiddler(rootTitle), { title: rootTitle, list }));
}

/** Set on a note the outline creates for a line, and removed once a line links that note by name. */
const MADE_FIELD = "outline-made";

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
  MADE_FIELD,
]);

/** True when a hard delete would lose something: a field with a value, or the note's tree cards. */
function holdsContent(title: string): boolean {
  const fields = Object.entries($tw.wiki.getTiddler(title)?.fields ?? {});
  return (
    fields.some(([name, value]) => !EMPTY_NOTE_FIELDS.has(name) && String(value) !== "") ||
    cardsOf($tw.wiki, title).length > 0
  );
}

/** True when the note exists on its own: something besides its line in `parent` lists, links, shows or tags it. */
function usedElsewhere(title: string, parent: string): boolean {
  const wiki = $tw.wiki;
  const listed = wiki
    .filterTiddlers("[all[tiddlers]]")
    .filter((other) => other !== parent && wiki.getTiddlerList(other, "list").includes(title));
  return [
    ...listed,
    ...wiki.getTiddlerBacklinks(title),
    ...wiki.getTiddlerBacktranscludes(title),
    ...wiki.getTiddlersWithTag(title),
  ].some((other) => other !== title && !other.startsWith("$:/"));
}

/**
 * True when removing its line may remove the note too: the outline made it and nothing else uses it.
 * An empty unnamed note from before the mark also counts. Any other note is only taken off the list.
 */
function goesWithLine(title: string, parent: string): boolean {
  const made = !!$tw.wiki.getTiddler(title)?.fields[MADE_FIELD] || (UNNAMED.test(title) && !holdsContent(title));
  return made && !usedElsewhere(title, parent);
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
  writeStore(wiki, store);
  for (const title of removed) wiki.deleteTiddler(title);
}

// A plain `tm-navigate` dispatch only bubbles to listeners on its own widget's ancestor
// chain; a React component mounted outside TW's widget tree (like this one) has no such
// ancestor to bubble to. A Story opens the tiddler as the story's navigator would.
const navigateTo = (title: string) => {
  new $tw.Story().navigateTiddler(title);
  $tw.wiki.addToHistory(title);
};

/** A new line's note is "Untitled" or "Untitled 2" until it is named; the line itself shows empty. */
export const UNNAMED = /^Untitled( \d+)?$/;

type FocusRequest = { id: string; selectAll?: boolean };

/** A line's words are its note's title. A line typed as `[[name]]` means that name. */
const titleOf = (words: string): string => /^\[\[(.*)\]\]$/.exec(words.trim())?.[1].trim() ?? words.trim();

const takenName = (name: string): string => `“${name}” already exists. Choose another name.`;

/**
 * Makes the existing note `name` the line in place of `id`, without writing over it. The old line's
 * sub-lines go under it only when the old note is an unnamed one. That note also goes when nothing is
 * in it and nothing else uses it.
 */
function linkNote(rootTitle: string, tree: BulletTree, id: string, name: string): void {
  const wiki = $tw.wiki;
  const update = (title: string, fields: Record<string, unknown>) =>
    wiki.addTiddler(new $tw.Tiddler(wiki.getTiddler(title), { title, ...fields }));
  // Asked for by name, so it exists on its own: removing a line must not take it.
  if (wiki.getTiddler(name)?.fields[MADE_FIELD]) update(name, { [MADE_FIELD]: undefined });
  const { parent, children } = tree[id];
  const host = parent === ROOT_ID ? rootTitle : parent;
  update(host, {
    list: stringifyTwList(wiki.getTiddlerList(host, "list").map((child) => (child === id ? name : child))),
  });
  // A named note keeps its sub-lines: they are its own list, not this line's.
  if (UNNAMED.test(id) && children.length > 0) {
    update(name, {
      list: stringifyTwList([...wiki.getTiddlerList(name, "list"), ...children]),
    });
    for (const child of children) update(child, { "outline-parent": name });
    update(id, { list: "" });
  }
  if (UNNAMED.test(id) && !holdsContent(id) && !usedElsewhere(id, host)) wiki.deleteTiddler(id);
}

/** The undo or redo a key press asks for. On a layout without Latin letters, the physical key tells. */
function historyKey(event: KeyboardEvent): "undo" | "redo" | undefined {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return undefined;
  const latin = /^\p{Script=Latin}$/u.test(event.key);
  const letter = latin ? event.key.toLowerCase() : event.code.replace("Key", "").toLowerCase();
  if (letter === "y") return "redo";
  if (letter === "z") return event.shiftKey ? "redo" : "undo";
  return undefined;
}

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
  /** Why the name is refused; the line's note then stays as it is. */
  onCommitRename: (id: string, words: string) => string | undefined;
  /** `commit` returns the line's note, or nothing when the name is refused. */
  onKeyDown: (
    id: string,
    draft: string,
    commit: () => string | undefined,
    event: KeyboardEvent<HTMLInputElement>,
  ) => void;
  onToggleCollapsed: (id: string) => void;
  onToggleDone: (id: string) => void;
  onOpen: (id: string) => void;
}

/** Memoized: every prop is a plain value or a stable callback, so only a changed line is drawn again. */
const BulletRow = memo(function BulletRow(props: BulletRowProps): ReactElement {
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
  const [error, setError] = useState<string>();
  const editingRef = useRef(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const redoRef = useRef<string | null>(null);

  useEffect(() => {
    if (!editingRef.current) setDraft(shown);
  }, [shown]);

  const restore = useCallback(() => {
    setDraft(shown);
    setError(undefined);
  }, [shown]);

  // The line keeps its own history. The browser's covers the whole note, so it would undo the body too.
  const stepHistory = useCallback(
    (step: "undo" | "redo") => {
      if (step === "undo" && draft !== shown) {
        redoRef.current = draft;
        restore();
      } else if (step === "redo" && redoRef.current !== null) {
        setDraft(redoRef.current);
        redoRef.current = null;
        setError(undefined);
      }
    },
    [draft, shown, restore],
  );

  // The Edit menu's Undo and Redo send no key, and may aim at the body while a line has focus.
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const onBeforeInput = (event: Event) => {
      const { inputType } = event as InputEvent;
      if (input.ownerDocument.activeElement !== input || !/^history(Undo|Redo)$/.test(inputType)) return;
      event.preventDefault();
      event.stopPropagation();
      stepHistory(inputType === "historyUndo" ? "undo" : "redo");
    };
    input.ownerDocument.addEventListener("beforeinput", onBeforeInput, true);
    return () => input.ownerDocument.removeEventListener("beforeinput", onBeforeInput, true);
  }, [stepHistory]);

  const commit = useCallback((): string | undefined => {
    const name = titleOf(draft);
    if (!draft.trim() || name === id) {
      editingRef.current = false;
      restore();
      return id;
    }
    const refusal = onCommitRename(id, draft);
    setError(refusal);
    if (refusal) return undefined;
    editingRef.current = false;
    return name;
  }, [draft, id, restore, onCommitRename]);

  return (
    <div style={{ paddingLeft: depth * 22 }} data-bullet-row={id}>
      <div className="group flex items-start gap-1 py-[3px]">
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
          ref={(el) => {
            inputRef.current = el;
            registerInput(id, el);
          }}
          type="text"
          value={draft}
          data-bullet-id={id}
          onFocus={() => {
            editingRef.current = true;
            redoRef.current = null;
          }}
          aria-invalid={error ? true : undefined}
          onChange={(event) => {
            redoRef.current = null;
            setDraft(event.target.value);
            setError(undefined);
          }}
          // A refused name stays with its message, so leaving the line does not throw the words away.
          onBlur={() => void commit()}
          onKeyDown={(event) => {
            const step = historyKey(event);
            if (step) {
              event.preventDefault();
              return stepHistory(step);
            }
            if (event.key !== "Escape") return onKeyDown(id, draft, commit, event);
            event.preventDefault();
            restore();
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
      {error && (
        <p role="alert" className="m-0 pl-[63px] text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
});

export interface OutlineViewProps {
  rootTitle: string;
  /** When drawn, add a first line to an empty outline and focus it. An outline with lines takes no focus. */
  autoFocus?: boolean;
  /** Puts the cursor in the text after (1) or before (-1) the outline. False when there is none. */
  onExit?: (dir: 1 | -1) => boolean;
}

export function OutlineView({ rootTitle, autoFocus, onExit }: OutlineViewProps): ReactElement {
  const [tree, setTree] = useState<BulletTree>(() => loadTree(rootTitle));
  const treeRef = useRef(tree);
  treeRef.current = tree;
  const drawnTreeRef = useRef(tree);
  drawnTreeRef.current = tree;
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
  // Read by the key handler, which must keep its identity for the rows to skip a draw.
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;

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
    (id: string, words: string): string | undefined => {
      const wiki = $tw.wiki;
      const current = treeRef.current;
      const name = titleOf(words);
      // A row that is already gone can still blur.
      if (!current[id]) return undefined;
      // TiddlyWiki cannot hold these in a list: the line would drop out of the outline.
      if (!name || name.includes("[[") || name.includes("]]")) return "A line name cannot contain [[ or ]].";
      // A taken name would overwrite that note; only `[[name]]` asks for the note itself.
      if (wiki.tiddlerExists(name) || wiki.isShadowTiddler(name)) {
        const linked = words.trim().startsWith("[[") && wiki.tiddlerExists(name);
        // Nor a note that is, or lists, the outline or one of its lines.
        const loops = collectReachableTitles([name], (title) => wiki.getTiddlerList(title, "list")).some(
          (title) => title === rootTitle || title in current,
        );
        if (!linked || loops) return takenName(name);
        linkNote(rootTitle, current, id, name);
        treeRef.current = loadTree(rootTitle);
        setTree(treeRef.current);
        return undefined;
      }
      // renameTiddler trims the old title, so a padded one would miss its note.
      if (id !== id.trim()) return "This title starts or ends with a space. Rename the note on its own page.";
      // Before the rename: a card's own cards are found through the old note.
      followRename(id, name);
      // Keeps the note's text and fields, and relinks every list, so other outlines keep the line.
      wiki.renameTiddler(id, name, { dontRenameInTags: true });
      applyMutation((t) => renameNode(t, id, name));
      return undefined;
    },
    [applyMutation, rootTitle],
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
    (id: string, draft: string, commit: () => string | undefined, event: KeyboardEvent<HTMLInputElement>) => {
      const rows = rowsRef.current;
      const onExit = onExitRef.current;
      const input = event.currentTarget;
      const index = rows.findIndex((row) => row.id === id);
      // For a key that may change nothing: its request would wait, and take the focus from another line later.
      const keepFocus = (line: string) => {
        if (treeRef.current !== drawnTreeRef.current) focusRequestRef.current = { id: line };
      };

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
        if (goesWithLine(id, node.parent || rootTitle)) trashRemovedPages([id]);
        applyMutation((t) => removeSubtree(t, id).tree);
        if (fallbackId) focusRequestRef.current = { id: fallbackId };
        return;
      }

      if (event.key === "Enter") {
        event.preventDefault();
        // Picked before the rename frees this line's old title: rows are keyed by title, so a new
        // line with that title would take over the old row and its words.
        const newId = freshTitle(titleOf(draft));
        const committedId = commit();
        if (committedId === undefined) return;
        applyMutation((t) => insertSiblingAfter(t, committedId, newId));
        focusRequestRef.current = { id: newId, selectAll: true };
        return;
      }

      if (event.key === "Tab") {
        event.preventDefault();
        const committedId = commit();
        if (committedId === undefined) return;
        if (event.shiftKey) {
          applyMutation((t) => outdentNode(t, committedId));
        } else {
          applyMutation((t) => indentNode(t, committedId));
        }
        keepFocus(committedId);
        return;
      }

      if (event.key === "Backspace" && input.selectionStart === 0 && input.selectionEnd === 0 && draft === "") {
        const node = treeRef.current[id];
        if (event.repeat || !node || node.children.length > 0) return;
        // An unnamed line shows empty even when its note is not, so nothing here was cleared.
        if (UNNAMED.test(id) && holdsContent(id)) return;
        const previousId = rows[index - 1]?.id;
        event.preventDefault();
        if (goesWithLine(id, node.parent || rootTitle)) {
          if (holdsContent(id)) trashRemovedPages([id]);
          else $tw.wiki.deleteTiddler(id);
        }
        applyMutation((t) => removeSubtree(t, id).tree);
        if (previousId) focusRequestRef.current = { id: previousId };
        return;
      }

      const plain = !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey;
      if (onExit && plain && !event.nativeEvent.isComposing) {
        const { key } = event;
        const atStart = input.selectionEnd === 0;
        const atEnd = input.selectionStart === input.value.length;
        const up = index === 0 && (key === "ArrowUp" || (key === "ArrowLeft" && atStart));
        const down = index === rows.length - 1 && (key === "ArrowDown" || (key === "ArrowRight" && atEnd));
        if ((up && onExit(-1)) || (down && onExit(1))) {
          event.preventDefault();
          return;
        }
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
        keepFocus(id);
        return;
      }

      if (event.altKey && event.key === "ArrowDown") {
        event.preventDefault();
        applyMutation((t) => moveNodeDown(t, id));
        keepFocus(id);
        return;
      }
    },
    [applyMutation, freshTitle, rootTitle],
  );

  const seq = readTodoSequence($tw.wiki.getTiddlerText(TODO_KEYWORDS_CONFIG, ""));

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
              cookie={rowCookie(row.id, node.children, seq)}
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
