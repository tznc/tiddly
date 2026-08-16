/**
 * Workflowy-style nested bullet outliner for TiddlyWiki 5.
 * Built to `$:/plugins/tiddly-bullets/bullets.js` (module-type: widget).
 *
 * Every bullet is its own tiddler under `$:/bullets/<id>`; nesting and order come from
 * each node's `list` field (and the root's, on `$:/plugins/tiddly-bullets/root`) — see
 * bullets-core.ts for the tree model and the tiddler (de)serialization rules.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";

import {
  BULLETS_ROOT_TITLE,
  BULLETS_ZOOM_STATE_TITLE,
  BULLET_TITLE_PREFIX,
  ROOT_ID,
  buildTreeFromTiddlers,
  createTree,
  diffTrees,
  getAncestorPath,
  getVisibleFlatList,
  indentNode,
  insertChild,
  insertSiblingAfter,
  makeBulletId,
  mergeIntoPrevious,
  moveNodeDown,
  moveNodeUp,
  outdentNode,
  removeSubtree,
  setNodeText,
  toggleCollapsed,
  toggleDone,
  treeToTiddlerPatches,
  type BulletTree,
  type TiddlerSnapshot,
} from "./bullets-core";
import { stringifyTwList } from "../shared-tags";

declare const $tw: {
  browser: boolean;
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    addTiddler(tiddler: unknown): void;
    deleteTiddler(title: string): void;
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerText(title: string, defaultText?: string): string;
    getTiddlerList(title: string, field?: string): string[];
    filterTiddlers(filter: string): string[];
  };
};

declare const require: (path: string) => { widget: new (a?: unknown, b?: unknown) => unknown };
declare const exports: Record<string, unknown>;
const BaseWidget = require("$:/core/modules/widgets/widget.js").widget as new (a?: unknown, b?: unknown) => {
  initialise(parseTreeNode: unknown, options: unknown): void;
  computeAttributes(): Record<string, boolean>;
  execute(): void;
  domNodes: Element[];
  parentDomNode?: Element | null;
};

// ─── Module-level store: one outline shared by every mounted widget instance ──────────

let tree: BulletTree = createTree();
let loaded = false;
const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): BulletTree {
  return tree;
}

function loadFromWiki(): void {
  const wiki = $tw.wiki;
  const rootChildren = wiki.getTiddlerList(BULLETS_ROOT_TITLE, "list");
  const nodeTitles = wiki.filterTiddlers(`[prefix[${BULLET_TITLE_PREFIX}]]`);
  const snapshots: TiddlerSnapshot[] = nodeTitles.map((title) => {
    const fields = wiki.getTiddler(title)?.fields ?? {};
    return { ...fields, title } as TiddlerSnapshot;
  });
  tree = buildTreeFromTiddlers(rootChildren, snapshots);
  loaded = true;
  emit();
}

function persist(prevTree: BulletTree, nextTree: BulletTree): void {
  const wiki = $tw.wiki;
  const diff = diffTrees(prevTree, nextTree);
  if (diff.changed.length === 0 && diff.removed.length === 0 && !diff.rootChanged) return;

  const { rootList, nodes } = treeToTiddlerPatches(nextTree);
  const changedSet = new Set(diff.changed);
  for (const patch of nodes) {
    if (!changedSet.has(patch.title)) continue;
    wiki.addTiddler(new $tw.Tiddler(wiki.getTiddler(patch.title), patch.fields));
  }
  for (const title of diff.removed) {
    if (wiki.getTiddler(title)) wiki.deleteTiddler(title);
  }
  if (diff.rootChanged) {
    wiki.addTiddler(
      new $tw.Tiddler(wiki.getTiddler(BULLETS_ROOT_TITLE), {
        title: BULLETS_ROOT_TITLE,
        type: "text/vnd.tiddlywiki",
        list: stringifyTwList(rootList),
      }),
    );
  }
}

function applyMutation(mutate: (current: BulletTree) => BulletTree): void {
  const prev = tree;
  const next = mutate(prev);
  if (next === prev) return;
  tree = next;
  persist(prev, next);
  emit();
}

// ─── UI ─────────────────────────────────────────────────────────────────────────────

type FocusRequest = { id: string; caret: "start" | "end" | number };

function readZoomFromWiki(currentTree: BulletTree): string {
  const stored = $tw.wiki.getTiddlerText(BULLETS_ZOOM_STATE_TITLE, "");
  return stored && currentTree[stored] ? stored : ROOT_ID;
}

function writeZoomToWiki(id: string): void {
  const wiki = $tw.wiki;
  wiki.addTiddler(new $tw.Tiddler(wiki.getTiddler(BULLETS_ZOOM_STATE_TITLE), { title: BULLETS_ZOOM_STATE_TITLE, text: id }));
}

function CollapseToggle({ hasChildren, collapsed, onToggle }: { hasChildren: boolean; collapsed: boolean; onToggle: () => void }): ReactElement {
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
      <svg
        viewBox="0 0 10 10"
        width="9"
        height="9"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={collapsed ? "" : "rotate-90"}
      >
        <path d="M3 1.5L7 5L3 8.5" />
      </svg>
    </button>
  );
}

interface BulletRowProps {
  id: string;
  depth: number;
  text: string;
  done: boolean;
  collapsed: boolean;
  hasChildren: boolean;
  registerInput: (id: string, el: HTMLInputElement | null) => void;
  onKeyDown: (id: string, event: KeyboardEvent<HTMLInputElement>) => void;
  onChangeText: (id: string, text: string) => void;
  onToggleCollapsed: (id: string) => void;
  onToggleDone: (id: string) => void;
  onZoomIn: (id: string) => void;
}

function BulletRow(props: BulletRowProps): ReactElement {
  const { id, depth, text, done, collapsed, hasChildren, registerInput, onKeyDown, onChangeText, onToggleCollapsed, onToggleDone, onZoomIn } = props;
  return (
    <div className="group flex items-start gap-1 py-[3px]" style={{ paddingLeft: depth * 22 }} data-bullet-row={id}>
      <CollapseToggle hasChildren={hasChildren} collapsed={collapsed} onToggle={() => onToggleCollapsed(id)} />
      <button
        type="button"
        aria-label={hasChildren ? "Zoom in" : "This bullet has no children"}
        onClick={() => onZoomIn(id)}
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
        value={text}
        data-bullet-id={id}
        onChange={(event) => onChangeText(id, event.target.value)}
        onKeyDown={(event) => onKeyDown(id, event)}
        className={
          "min-w-0 flex-1 border-0 bg-transparent py-[2px] text-[13.5px] leading-[1.4] outline-none placeholder:text-muted-foreground/60" +
          (done ? " text-muted-foreground/70 line-through" : " text-foreground")
        }
        placeholder="Type something…"
        spellCheck={false}
      />
    </div>
  );
}

function BulletsOutline(): ReactElement {
  const currentTree = useSyncExternalStore(subscribe, getSnapshot);
  const [zoomId, setZoomId] = useState<string>(() => readZoomFromWiki(currentTree));
  const focusRequestRef = useRef<FocusRequest | null>(null);
  const inputsRef = useRef<Map<string, HTMLInputElement>>(new Map());
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!loaded) loadFromWiki();
  }, []);

  useEffect(() => {
    if (zoomId !== ROOT_ID && !currentTree[zoomId]) {
      setZoomId(ROOT_ID);
    }
  }, [zoomId, currentTree]);

  const zoomTo = useCallback((id: string) => {
    setZoomId(id);
    writeZoomToWiki(id);
  }, []);

  const registerInput = useCallback((id: string, el: HTMLInputElement | null) => {
    if (el) inputsRef.current.set(id, el);
    else inputsRef.current.delete(id);
  }, []);

  const rows = useMemo(() => getVisibleFlatList(currentTree, zoomId), [currentTree, zoomId]);
  const breadcrumb = useMemo(
    () => (zoomId === ROOT_ID ? [] : [...getAncestorPath(currentTree, zoomId), zoomId]),
    [currentTree, zoomId],
  );

  useLayoutEffect(() => {
    const request = focusRequestRef.current;
    if (!request) return;
    focusRequestRef.current = null;
    const el = inputsRef.current.get(request.id);
    if (!el) return;
    el.focus();
    const pos = request.caret === "start" ? 0 : request.caret === "end" ? el.value.length : Math.min(request.caret, el.value.length);
    el.setSelectionRange(pos, pos);
  }, [rows]);

  const addFirstBullet = useCallback(() => {
    const id = makeBulletId();
    applyMutation((t) => insertChild(t, zoomId, id, ""));
    focusRequestRef.current = { id, caret: "start" };
  }, [zoomId]);

  const handleChangeText = useCallback((id: string, text: string) => {
    applyMutation((t) => setNodeText(t, id, text));
  }, []);

  const handleToggleCollapsed = useCallback((id: string) => {
    applyMutation((t) => toggleCollapsed(t, id));
  }, []);

  const handleToggleDone = useCallback((id: string) => {
    applyMutation((t) => toggleDone(t, id));
  }, []);

  const handleKeyDown = useCallback(
    (id: string, event: KeyboardEvent<HTMLInputElement>) => {
      const input = event.currentTarget;
      const index = rows.findIndex((row) => row.id === id);
      const node = currentTree[id];
      if (!node) return;

      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        applyMutation((t) => toggleDone(t, id));
        return;
      }

      if ((event.metaKey || event.ctrlKey) && event.key === "Backspace" && node.text === "" && node.children.length === 0) {
        event.preventDefault();
        const fallbackId = rows[index - 1]?.id ?? rows[index + 1]?.id;
        applyMutation((t) => removeSubtree(t, id));
        if (fallbackId) focusRequestRef.current = { id: fallbackId, caret: "end" };
        return;
      }

      if (event.key === "Enter") {
        event.preventDefault();
        const caret = input.selectionStart ?? node.text.length;
        const before = node.text.slice(0, caret);
        const after = node.text.slice(caret);
        const newId = makeBulletId();
        const insertAsFirstChild = !node.collapsed && node.children.length > 0;
        applyMutation((t) => {
          let next = setNodeText(t, id, before);
          next = insertAsFirstChild ? insertChild(next, id, newId, after, 0) : insertSiblingAfter(next, id, newId, after);
          return next;
        });
        focusRequestRef.current = { id: newId, caret: "start" };
        return;
      }

      if (event.key === "Tab") {
        event.preventDefault();
        if (event.shiftKey) {
          applyMutation((t) => outdentNode(t, id));
        } else {
          applyMutation((t) => indentNode(t, id));
        }
        focusRequestRef.current = { id, caret: input.selectionStart ?? 0 };
        return;
      }

      if (event.key === "Backspace" && input.selectionStart === 0 && input.selectionEnd === 0 && node.children.length === 0) {
        const previousId = rows[index - 1]?.id;
        if (!previousId) return;
        event.preventDefault();
        const caretAt = currentTree[previousId]?.text.length ?? 0;
        applyMutation((t) => mergeIntoPrevious(t, id, previousId));
        focusRequestRef.current = { id: previousId, caret: caretAt };
        return;
      }

      if (event.key === "ArrowUp" && !event.altKey) {
        const previousId = rows[index - 1]?.id;
        if (!previousId) return;
        event.preventDefault();
        focusRequestRef.current = { id: previousId, caret: input.selectionStart ?? 0 };
        inputsRef.current.get(previousId)?.focus();
        return;
      }

      if (event.key === "ArrowDown" && !event.altKey) {
        const nextId = rows[index + 1]?.id;
        if (!nextId) return;
        event.preventDefault();
        focusRequestRef.current = { id: nextId, caret: input.selectionStart ?? 0 };
        inputsRef.current.get(nextId)?.focus();
        return;
      }

      if (event.altKey && event.key === "ArrowUp") {
        event.preventDefault();
        applyMutation((t) => moveNodeUp(t, id));
        focusRequestRef.current = { id, caret: input.selectionStart ?? 0 };
        return;
      }

      if (event.altKey && event.key === "ArrowDown") {
        event.preventDefault();
        applyMutation((t) => moveNodeDown(t, id));
        focusRequestRef.current = { id, caret: input.selectionStart ?? 0 };
        return;
      }
    },
    [rows, currentTree],
  );

  const zoomedNode = zoomId === ROOT_ID ? null : currentTree[zoomId];

  return (
    <div ref={containerRef} className="tiddly-bullets-outline mx-auto max-w-[720px] px-4 py-3">
      {breadcrumb.length > 0 && (
        <nav className="mb-2 flex flex-wrap items-center gap-1 text-[12px] text-muted-foreground" aria-label="Bullet zoom breadcrumb">
          <button type="button" className="cursor-pointer bg-transparent p-0 hover:text-foreground hover:underline" onClick={() => zoomTo(ROOT_ID)}>
            Outline
          </button>
          {breadcrumb.map((crumbId) => (
            <span key={crumbId} className="flex items-center gap-1">
              <span aria-hidden="true">/</span>
              <button
                type="button"
                className="cursor-pointer bg-transparent p-0 hover:text-foreground hover:underline"
                onClick={() => zoomTo(crumbId)}
                disabled={crumbId === zoomId}
              >
                {currentTree[crumbId]?.text || "Untitled bullet"}
              </button>
            </span>
          ))}
        </nav>
      )}

      {zoomedNode && (
        <h1 className="mb-2 text-[19px] font-semibold text-foreground">{zoomedNode.text || "Untitled bullet"}</h1>
      )}

      <div>
        {rows.map((row) => {
          const node = currentTree[row.id];
          if (!node) return null;
          return (
            <BulletRow
              key={row.id}
              id={row.id}
              depth={row.depth}
              text={node.text}
              done={node.done}
              collapsed={node.collapsed}
              hasChildren={node.children.length > 0}
              registerInput={registerInput}
              onKeyDown={handleKeyDown}
              onChangeText={handleChangeText}
              onToggleCollapsed={handleToggleCollapsed}
              onToggleDone={handleToggleDone}
              onZoomIn={zoomTo}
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

// ─── Widget wrapper ─────────────────────────────────────────────────────────────────

class BulletsOutlineWidget extends BaseWidget {
  private root: Root | null = null;

  render(parent: Element, nextSibling: Element | null): void {
    this.parentDomNode = parent;
    this.computeAttributes();
    this.execute();
    const container = document.createElement("div");
    parent.insertBefore(container, nextSibling);
    this.domNodes.push(container);
    this.root = createRoot(container);
    this.root.render(<BulletsOutline />);
  }

  refresh(changedTiddlers: Record<string, boolean>): boolean {
    const touchesOutline = Object.keys(changedTiddlers).some(
      (title) => title === BULLETS_ROOT_TITLE || title.startsWith(BULLET_TITLE_PREFIX),
    );
    if (touchesOutline) loadFromWiki();
    return false;
  }

  destroy(): void {
    this.root?.unmount();
    this.root = null;
  }
}

if (typeof $tw !== "undefined" && $tw.browser) {
  exports["tiddly-bullets-outline"] = BulletsOutlineWidget;
}
