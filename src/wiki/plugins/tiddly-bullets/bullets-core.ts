/**
 * Pure tree logic for the tiddly-bullets outliner (Workflowy-style nested bullets).
 * No $tw / DOM dependency so this stays unit-testable in isolation; index.tsx adapts
 * this model to real tiddlers via buildTreeFromTiddlers / treeToTiddlerPatches.
 */

import { parseTwList, stringifyTwList } from "../shared-tags";

export const BULLETS_ROOT_TITLE = "$:/plugins/tiddly-bullets/root" as const;
export const BULLETS_VIEW_TITLE = "$:/plugins/tiddly-bullets/ui/BulletsView" as const;
export const BULLETS_ZOOM_STATE_TITLE = "$:/state/tiddly-bullets/zoom" as const;
export const BULLET_TITLE_PREFIX = "$:/bullets/" as const;
export const BULLET_PARENT_FIELD = "bullet-parent" as const;
export const BULLET_DONE_FIELD = "bullet-done" as const;
export const BULLET_DONE_VALUE = "yes" as const;
export const BULLET_COLLAPSED_FIELD = "bullet-collapsed" as const;
export const BULLET_COLLAPSED_VALUE = "yes" as const;

/** Sentinel id for the implicit container node; its `children` are the top-level bullets. */
export const ROOT_ID = "" as const;

export interface BulletNode {
  id: string;
  text: string;
  children: string[];
  parent: string;
  collapsed: boolean;
  done: boolean;
}

export type BulletTree = Record<string, BulletNode>;

export function makeBulletId(): string {
  return `${BULLET_TITLE_PREFIX}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function createTree(rootChildren: string[] = []): BulletTree {
  return {
    [ROOT_ID]: { id: ROOT_ID, text: "", children: [...rootChildren], parent: ROOT_ID, collapsed: false, done: false },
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
  return setChildren(tree, node.parent, getChildren(tree, node.parent).filter((childId) => childId !== id));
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

export function insertChild(tree: BulletTree, parentId: string, newId: string, text = "", index?: number): BulletTree {
  const newNode: BulletNode = { id: newId, text, children: [], parent: parentId, collapsed: false, done: false };
  let next: BulletTree = { ...tree, [newId]: newNode };
  const at = index ?? getChildren(next, parentId).length;
  next = attachToParent(next, newId, parentId, at);
  return next;
}

export function insertSiblingAfter(tree: BulletTree, afterId: string, newId: string, text = ""): BulletTree {
  const after = tree[afterId];
  if (!after) throw new Error(`tiddly-bullets: unknown bullet ${afterId}`);
  const siblings = getChildren(tree, after.parent);
  const index = siblings.indexOf(afterId);
  return insertChild(tree, after.parent, newId, text, index + 1);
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

export function moveNodeUp(tree: BulletTree, id: string): BulletTree {
  const node = tree[id];
  if (!node) return tree;
  const siblings = [...getChildren(tree, node.parent)];
  const index = siblings.indexOf(id);
  if (index <= 0) return tree;
  [siblings[index - 1], siblings[index]] = [siblings[index], siblings[index - 1]];
  return setChildren(tree, node.parent, siblings);
}

export function moveNodeDown(tree: BulletTree, id: string): BulletTree {
  const node = tree[id];
  if (!node) return tree;
  const siblings = [...getChildren(tree, node.parent)];
  const index = siblings.indexOf(id);
  if (index === -1 || index >= siblings.length - 1) return tree;
  [siblings[index + 1], siblings[index]] = [siblings[index], siblings[index + 1]];
  return setChildren(tree, node.parent, siblings);
}

export function setNodeText(tree: BulletTree, id: string, text: string): BulletTree {
  const node = tree[id];
  if (!node) return tree;
  return { ...tree, [id]: { ...node, text } };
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

/** Deletes a node and its whole subtree, detaching it from its parent. */
export function removeSubtree(tree: BulletTree, id: string): BulletTree {
  if (!tree[id]) return tree;
  const toRemove = new Set(getSubtreeIds(tree, id));
  const next = removeFromParent(tree, id);
  const result: BulletTree = {};
  for (const [key, value] of Object.entries(next)) {
    if (!toRemove.has(key)) result[key] = value;
  }
  return result;
}

/**
 * Backspace-at-start behavior: folds a childless, empty-of-descendants node into the
 * preceding node's text, then removes it. No-op when the node has children (reparenting
 * grandchildren on merge is ambiguous, so we leave the structure alone instead).
 */
export function mergeIntoPrevious(tree: BulletTree, id: string, previousId: string): BulletTree {
  const node = tree[id];
  const previous = tree[previousId];
  if (!node || !previous || node.children.length > 0) return tree;
  const merged = setNodeText(tree, previousId, previous.text + node.text);
  return removeSubtree(merged, id);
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

/** Ancestors of `id`, root-most first, excluding ROOT_ID and `id` itself. Used for the zoom breadcrumb. */
export function getAncestorPath(tree: BulletTree, id: string): string[] {
  const path: string[] = [];
  let current = tree[id];
  while (current && current.parent !== ROOT_ID) {
    path.unshift(current.parent);
    current = tree[current.parent];
  }
  return path;
}

export interface TiddlerSnapshot {
  title: string;
  text?: unknown;
  list?: unknown;
  [field: string]: unknown;
}

/**
 * Rebuilds the tree by walking from the root's `list` field through each node's own `list`
 * field (the field values, not `bullet-parent`, are the source of truth for structure — this
 * keeps the tree consistent even if a node's `.tid` file was hand-edited on disk). Any bullet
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
      text: typeof fields.text === "string" ? fields.text : "",
      children: [],
      parent: parentId,
      collapsed: fields[BULLET_COLLAPSED_FIELD] === BULLET_COLLAPSED_VALUE,
      done: fields[BULLET_DONE_FIELD] === BULLET_DONE_VALUE,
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
        title: id,
        text: node.text,
        type: "text/vnd.tiddlywiki",
        list: stringifyTwList(node.children),
        [BULLET_PARENT_FIELD]: node.parent === ROOT_ID ? "" : node.parent,
        [BULLET_COLLAPSED_FIELD]: node.collapsed ? BULLET_COLLAPSED_VALUE : "",
        [BULLET_DONE_FIELD]: node.done ? BULLET_DONE_VALUE : "",
      },
    });
  }
  return { rootList: getChildren(tree, ROOT_ID), nodes };
}

export interface TreeDiff {
  /** Node ids (never ROOT_ID) whose fields changed and need `wiki.addTiddler`. */
  changed: string[];
  /** Node ids removed from `next`; need `wiki.deleteTiddler`. */
  removed: string[];
  /** Whether the root's own child order changed and BULLETS_ROOT_TITLE needs saving. */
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
      prevNode.text !== node.text ||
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
