//@ lean-module bullets-core

/**
 * Pure tree logic for outline-mode blocks (Workflowy-style nested bullets where every
 * bullet is a first-class tiddler/page). No $tw / DOM dependency so this stays
 * unit-testable in isolation; OutlineView.tsx adapts this model to real tiddlers via
 * buildTreeFromTiddlers / treeToTiddlerPatches.
 *
 * A node's `id` *is* its tiddler title -- unlike a plain-text outliner, there is no
 * separate "text" field: renaming a bullet renames the page (see `renameNode`).
 */

import { parseTwList, stringifyTwList } from "../shared-tags";

/** Sentinel id for the implicit container: its `children` are the outline's top-level bullets. */
export const ROOT_ID = "" as const;

export const OUTLINE_PARENT_FIELD = "outline-parent" as const;
export const OUTLINE_DONE_FIELD = "outline-done" as const;
export const OUTLINE_DONE_VALUE = "yes" as const;
export const OUTLINE_COLLAPSED_FIELD = "outline-collapsed" as const;
export const OUTLINE_COLLAPSED_VALUE = "yes" as const;

export interface BulletNode {
  id: string;
  children: string[];
  parent: string;
  collapsed: boolean;
  done: boolean;
}

export type BulletTree = Record<string, BulletNode>;

/** First unused "Untitled" / "Untitled 2" / ... title, given every title already in use. */
export function nextUntitledPageTitle(existingTitles: ReadonlySet<string>): string {
  //@ verify
  //@ type n nat
  //@ ensures !existingTitles.has(\result)
  if (!existingTitles.has("Untitled")) return "Untitled";
  let n = 2;
  while (existingTitles.has(`Untitled ${n}`)) {
    //@ decreases takenFrom(existingTitles, "Untitled ", "", n)
    n++;
  }
  return `Untitled ${n}`;
}

export function createTree(rootChildren: string[] = []): BulletTree {
  return {
    [ROOT_ID]: { id: ROOT_ID, children: [...rootChildren], parent: ROOT_ID, collapsed: false, done: false },
  };
}

export function getNode(tree: BulletTree, id: string): BulletNode | undefined {
  return tree[id];
}

export function getChildren(tree: BulletTree, parentId: string): string[] {
  return tree[parentId]?.children ?? [];
}

function setChildren(tree: BulletTree, parentId: string, children: string[]): BulletTree {
  const parent = tree[parentId];
  if (!parent) return tree;
  return { ...tree, [parentId]: { ...parent, children } };
}

function removeFromParent(tree: BulletTree, id: string): BulletTree {
  const node = tree[id];
  if (!node) return tree;
  return setChildren(
    tree,
    node.parent,
    getChildren(tree, node.parent).filter((childId) => childId !== id),
  );
}

function attachToParent(tree: BulletTree, id: string, parentId: string, index: number): BulletTree {
  const children = [...getChildren(tree, parentId)];
  const clamped = Math.max(0, Math.min(index, children.length));
  children.splice(clamped, 0, id);
  let next = setChildren(tree, parentId, children);
  const node = next[id];
  if (node && node.parent !== parentId) {
    next = { ...next, [id]: { ...node, parent: parentId } };
  }
  return next;
}

export function insertChild(tree: BulletTree, parentId: string, newId: string, index?: number): BulletTree {
  const newNode: BulletNode = { id: newId, children: [], parent: parentId, collapsed: false, done: false };
  let next: BulletTree = { ...tree, [newId]: newNode };
  const at = index ?? getChildren(next, parentId).length;
  next = attachToParent(next, newId, parentId, at);
  return next;
}

export function insertSiblingAfter(tree: BulletTree, afterId: string, newId: string): BulletTree {
  const after = tree[afterId];
  if (!after) throw new Error(`tiddly-bullets: unknown bullet ${afterId}`);
  const siblings = getChildren(tree, after.parent);
  const index = siblings.indexOf(afterId);
  return insertChild(tree, after.parent, newId, index + 1);
}

/** Renames a bullet's underlying page title in place, preserving its position and children. */
export function renameNode(tree: BulletTree, oldId: string, newId: string): BulletTree {
  if (oldId === newId) return tree;
  const node = tree[oldId];
  if (!node || tree[newId]) return tree;
  const renamed: BulletNode = { ...node, id: newId };
  const next: BulletTree = { ...tree };
  delete next[oldId];
  next[newId] = renamed;
  for (const childId of renamed.children) {
    const child = next[childId];
    if (child) next[childId] = { ...child, parent: newId };
  }
  return setChildren(
    next,
    node.parent,
    getChildren(next, node.parent).map((id) => (id === oldId ? newId : id)),
  );
}

/** Moves a node to become the last child of its immediately preceding sibling. No-op if it is already the first child. */
export function indentNode(tree: BulletTree, id: string): BulletTree {
  const node = tree[id];
  if (!node) return tree;
  const siblings = getChildren(tree, node.parent);
  const index = siblings.indexOf(id);
  if (index <= 0) return tree;
  const newParentId = siblings[index - 1];
  let next = removeFromParent(tree, id);
  next = attachToParent(next, id, newParentId, getChildren(next, newParentId).length);
  const newParent = next[newParentId];
  // The moved node must stay visible, so expand the sibling it just nested under.
  if (newParent?.collapsed) {
    next = { ...next, [newParentId]: { ...newParent, collapsed: false } };
  }
  return next;
}

/** Moves a node to become the next sibling of its current parent. No-op if already top-level. */
export function outdentNode(tree: BulletTree, id: string): BulletTree {
  const node = tree[id];
  if (!node || node.parent === ROOT_ID) return tree;
  const parent = tree[node.parent];
  if (!parent) return tree;
  const grandparentId = parent.parent;
  let next = removeFromParent(tree, id);
  const parentSiblings = getChildren(next, grandparentId);
  const parentIndex = parentSiblings.indexOf(node.parent);
  next = attachToParent(next, id, grandparentId, parentIndex + 1);
  return next;
}

/** A copy of `list` with the entries at `index` and `index + 1` swapped; an unchanged copy when either is out of range. */
export function swapAdjacent(list: string[], index: number): string[] {
  //@ verify
  //@ ensures \result.length === list.length
  //@ ensures 0 <= index && index + 1 < list.length ==> \result[index] === list[index + 1] && \result[index + 1] === list[index]
  //@ ensures forall(k: nat, k < list.length && k !== index && k !== index + 1 ==> \result[k] === list[k])
  //@ ensures !(0 <= index && index + 1 < list.length) ==> \result === list
  const next = [...list];
  if (index < 0 || index + 1 >= next.length) return next;
  const first = next[index];
  next[index] = next[index + 1];
  next[index + 1] = first;
  return next;
}

export function moveNodeUp(tree: BulletTree, id: string): BulletTree {
  const node = tree[id];
  if (!node) return tree;
  const siblings = getChildren(tree, node.parent);
  const index = siblings.indexOf(id);
  if (index <= 0) return tree;
  return setChildren(tree, node.parent, swapAdjacent(siblings, index - 1));
}

export function moveNodeDown(tree: BulletTree, id: string): BulletTree {
  const node = tree[id];
  if (!node) return tree;
  const siblings = getChildren(tree, node.parent);
  const index = siblings.indexOf(id);
  if (index === -1 || index >= siblings.length - 1) return tree;
  return setChildren(tree, node.parent, swapAdjacent(siblings, index));
}

export function setCollapsed(tree: BulletTree, id: string, collapsed: boolean): BulletTree {
  const node = tree[id];
  if (!node) return tree;
  return { ...tree, [id]: { ...node, collapsed } };
}

export function toggleCollapsed(tree: BulletTree, id: string): BulletTree {
  const node = tree[id];
  if (!node) return tree;
  return setCollapsed(tree, id, !node.collapsed);
}

export function setDone(tree: BulletTree, id: string, done: boolean): BulletTree {
  const node = tree[id];
  if (!node) return tree;
  return { ...tree, [id]: { ...node, done } };
}

export function toggleDone(tree: BulletTree, id: string): BulletTree {
  const node = tree[id];
  if (!node) return tree;
  return setDone(tree, id, !node.done);
}

/** Depth-first list of `id` and all its descendants (`id` included). */
export function getSubtreeIds(tree: BulletTree, id: string): string[] {
  const node = tree[id];
  if (!node) return [];
  const result: string[] = [id];
  for (const childId of node.children) {
    result.push(...getSubtreeIds(tree, childId));
  }
  return result;
}

/** Detaches a node and its whole subtree from the tree, returning the removed ids too (the caller owns deleting/trashing those pages). */
export function removeSubtree(tree: BulletTree, id: string): { tree: BulletTree; removedIds: string[] } {
  if (!tree[id]) return { tree, removedIds: [] };
  const removedIds = getSubtreeIds(tree, id);
  const toRemove = new Set(removedIds);
  const next = removeFromParent(tree, id);
  const result: BulletTree = {};
  for (const [key, value] of Object.entries(next)) {
    if (!toRemove.has(key)) result[key] = value;
  }
  return { tree: result, removedIds };
}

export interface FlatBulletRow {
  id: string;
  depth: number;
}

/** Flattens the visible portion of the tree under `scopeId`, skipping children of collapsed nodes. */
export function getVisibleFlatList(tree: BulletTree, scopeId: string = ROOT_ID): FlatBulletRow[] {
  const rows: FlatBulletRow[] = [];
  const walk = (parentId: string, depth: number) => {
    for (const childId of getChildren(tree, parentId)) {
      const child = tree[childId];
      if (!child) continue;
      rows.push({ id: childId, depth });
      if (!child.collapsed) walk(childId, depth + 1);
    }
  };
  walk(scopeId, 0);
  return rows;
}

/**
 * BFS over `list` fields starting from `rootChildren`, returning every title transitively
 * reachable (each title visited once, cycle-safe). `getListField` is injected so this stays
 * pure/testable; callers pass `(title) => $tw.wiki.getTiddlerList(title, "list")`.
 */
export function collectReachableTitles(rootChildren: string[], getListField: (title: string) => string[]): string[] {
  const visited = new Set<string>();
  const order: string[] = [];
  const queue = [...rootChildren];
  while (queue.length > 0) {
    const title = queue.shift()!;
    if (visited.has(title)) continue;
    visited.add(title);
    order.push(title);
    for (const child of getListField(title)) {
      if (!visited.has(child)) queue.push(child);
    }
  }
  return order;
}

export interface TiddlerSnapshot {
  title: string;
  list?: unknown;
  [field: string]: unknown;
}

/**
 * Rebuilds the tree by walking from the root's `list` field through each node's own `list`
 * field (the field values, not `outline-parent`, are the source of truth for structure — this
 * keeps the tree consistent even if a page's fields were hand-edited on disk). Any bullet
 * tiddler not reachable from the root (orphaned, or part of a cycle) is adopted as a top-level
 * bullet instead of being silently dropped.
 */
export function buildTreeFromTiddlers(rootChildren: string[], nodeTiddlers: TiddlerSnapshot[]): BulletTree {
  const byTitle = new Map(nodeTiddlers.map((tiddler) => [tiddler.title, tiddler]));
  const tree: BulletTree = createTree([]);
  const visited = new Set<string>();

  const attach = (title: string, parentId: string): void => {
    if (visited.has(title) || !byTitle.has(title)) return;
    visited.add(title);
    const fields = byTitle.get(title)!;
    tree[title] = {
      id: title,
      children: [],
      parent: parentId,
      collapsed: fields[OUTLINE_COLLAPSED_FIELD] === OUTLINE_COLLAPSED_VALUE,
      done: fields[OUTLINE_DONE_FIELD] === OUTLINE_DONE_VALUE,
    };
    const declaredChildren = parseTwList(fields.list);
    const attached: string[] = [];
    for (const childTitle of declaredChildren) {
      if (byTitle.has(childTitle) && !visited.has(childTitle)) {
        attach(childTitle, title);
        attached.push(childTitle);
      }
    }
    tree[title].children = attached;
  };

  const rootAttached: string[] = [];
  for (const title of rootChildren) {
    if (byTitle.has(title) && !visited.has(title)) {
      attach(title, ROOT_ID);
      rootAttached.push(title);
    }
  }
  for (const title of byTitle.keys()) {
    if (!visited.has(title)) {
      attach(title, ROOT_ID);
      rootAttached.push(title);
    }
  }
  tree[ROOT_ID].children = rootAttached;
  return tree;
}

export interface BulletTiddlerPatch {
  title: string;
  /** Structural fields only -- never `text`/`type`, so a page's own block content is never clobbered. */
  fields: Record<string, string>;
}

export interface TiddlerPatchSet {
  rootList: string[];
  nodes: BulletTiddlerPatch[];
}

export function treeToTiddlerPatches(tree: BulletTree): TiddlerPatchSet {
  const nodes: BulletTiddlerPatch[] = [];
  for (const [id, node] of Object.entries(tree)) {
    if (id === ROOT_ID) continue;
    nodes.push({
      title: id,
      fields: {
        list: stringifyTwList(node.children),
        [OUTLINE_PARENT_FIELD]: node.parent === ROOT_ID ? "" : node.parent,
        [OUTLINE_COLLAPSED_FIELD]: node.collapsed ? OUTLINE_COLLAPSED_VALUE : "",
        [OUTLINE_DONE_FIELD]: node.done ? OUTLINE_DONE_VALUE : "",
      },
    });
  }
  return { rootList: getChildren(tree, ROOT_ID), nodes };
}

export interface TreeDiff {
  /** Node ids (never ROOT_ID) whose structural fields changed and need `wiki.addTiddler`. */
  changed: string[];
  /**
   * Ids present in `prev` but gone from `next` -- a rename (renameNode drops the old id) or a
   * detach that didn't route through removeSubtree's own caller-owned deletion. The persistence
   * layer hard-deletes these directly (never trashes: a rename's old title isn't "deleted", its
   * content just moved to a new title).
   */
  removed: string[];
  /** Whether the root's own child order changed and its host tiddler's `list` field needs saving. */
  rootChanged: boolean;
}

function sameChildren(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

export function diffTrees(prev: BulletTree, next: BulletTree): TreeDiff {
  const changed: string[] = [];
  const removed: string[] = [];

  for (const id of Object.keys(prev)) {
    if (id !== ROOT_ID && !(id in next)) removed.push(id);
  }

  for (const [id, node] of Object.entries(next)) {
    if (id === ROOT_ID) continue;
    const prevNode = prev[id];
    if (
      !prevNode ||
      prevNode.collapsed !== node.collapsed ||
      prevNode.done !== node.done ||
      prevNode.parent !== node.parent ||
      !sameChildren(prevNode.children, node.children)
    ) {
      changed.push(id);
    }
  }

  const rootChanged = !sameChildren(getChildren(prev, ROOT_ID), getChildren(next, ROOT_ID));

  return { changed, removed, rootChanged };
}
