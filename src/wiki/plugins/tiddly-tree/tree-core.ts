//@ lean-module tree-core

/**
 * Pure data-model helpers for tiddly-tree, a Gingko Writer-style fan-out card
 * tree (https://gingkowriter.com/). Kept free of `$tw` so it can be unit
 * tested in Node; the widget layer (index.tsx / board.tsx) adapts real
 * $tw.wiki reads/writes onto this shape.
 *
 * A "tree" is any tiddler tagged TREE_ROOT_TAG. Its cards are ordinary
 * tiddlers carrying three fields: TREE_ROOT_FIELD (the root's title, for
 * cheap `[field:tree-root[...]]` lookups), TREE_PARENT_FIELD (the parent
 * card's title, or the root's title for top-level cards), and
 * TREE_ORDER_FIELD (a fractional sibling index, Gingko/Figma style, so
 * reordering a card rewrites its siblings only when no number is left between
 * two of them).
 */

export const TREE_ROOT_TAG = "$:/tags/TreeRoot" as const;

export const TREE_PARENT_FIELD = "tree-parent" as const;
export const TREE_ROOT_FIELD = "tree-root" as const;
export const TREE_ORDER_FIELD = "tree-order" as const;

export type TreeNodeFields = {
  parent: string;
  root: string;
  order: number;
};

export type TreeNodeMap = Record<string, TreeNodeFields>;

/** `renumber` holds the new orders of the siblings, when there was no number left for the card between them. */
export type Placement = { parent: string; order: number; renumber?: { title: string; order: number }[] };

const ORDER_STEP = 1000;

export function parseOrder(raw: unknown): number {
  const n = typeof raw === "number" ? raw : parseFloat(String(raw ?? ""));
  return Number.isFinite(n) ? n : 0;
}

export type NodeTiddlerLike = { title: string; fields: Record<string, unknown> };

/** Build a TreeNodeMap from tiddlers that carry the tree-* fields; others are ignored. */
export function buildNodeMap(tiddlers: readonly NodeTiddlerLike[]): TreeNodeMap {
  const nodes: TreeNodeMap = {};
  for (const t of tiddlers) {
    const parent = String(t.fields[TREE_PARENT_FIELD] ?? "");
    const root = String(t.fields[TREE_ROOT_FIELD] ?? "");
    if (!parent || !root) continue;
    nodes[t.title] = { parent, root, order: parseOrder(t.fields[TREE_ORDER_FIELD]) };
  }
  return nodes;
}

/**
 * Gives every card a place: one whose parents never lead to the tree goes in the first column. That is a card whose
 * parent is gone (it can be in Trash), or one card of a circle of parents, which keeps the others under it.
 */
export function rehomeLost(nodes: TreeNodeMap, rootTitle: string): void {
  // A tree that names itself as its tree is not a card of its own.
  delete nodes[rootTitle];
  const placed = new Set([rootTitle]);
  for (const title of Object.keys(nodes)) {
    const walk = new Set<string>();
    let current = title;
    while (!placed.has(current) && !walk.has(current)) {
      walk.add(current);
      if (!nodes[nodes[current].parent]) nodes[current].parent = rootTitle;
      current = nodes[current].parent;
    }
    if (!placed.has(current)) {
      const steps = [...walk];
      // The first by name, so the same card is on top each time.
      const [top] = steps.slice(steps.indexOf(current)).sort();
      nodes[top].parent = rootTitle;
    }
    for (const card of walk) placed.add(card);
  }
}

/** Children of every card in `parents`, grouped in the order of `parents`. One pass over the tree. */
//@ extern
export function childrenOfAll(nodes: TreeNodeMap, parents: readonly string[]): string[] {
  const rank = new Map(parents.map((title, index) => [title, index]));
  const rankOf = (title: string) => rank.get(nodes[title].parent) ?? 0;
  return Object.keys(nodes)
    .filter((title) => rank.has(nodes[title].parent))
    .sort((a, b) => rankOf(a) - rankOf(b) || nodes[a].order - nodes[b].order || a.localeCompare(b));
}

export function childrenOf(nodes: TreeNodeMap, parentTitle: string): string[] {
  return childrenOfAll(nodes, [parentTitle]);
}

export function siblingsOf(nodes: TreeNodeMap, title: string): string[] {
  const node = nodes[title];
  if (!node) return [];
  return childrenOf(nodes, node.parent);
}

/** A fractional index strictly between `before` and `after` (either bound may be absent). */
export function orderBetween(before: number | null, after: number | null): number {
  if (before === null && after === null) return ORDER_STEP;
  if (before === null) return (after as number) - ORDER_STEP;
  if (after === null) return before + ORDER_STEP;
  return (before + after) / 2;
}

/** The place before `siblings[index]`. `siblings` leaves out the card that is placed. */
function placeAt(nodes: TreeNodeMap, parent: string, siblings: string[], index: number): Placement {
  const before = index > 0 ? nodes[siblings[index - 1]].order : null;
  const after = index < siblings.length ? nodes[siblings[index]].order : null;
  const order = orderBetween(before, after);
  if ((before === null || order > before) && (after === null || order < after)) return { parent, order };
  // Two equal orders (a card back from Trash, a clone) or a gap halved too often: number the group again.
  const renumber = siblings.map((title, i) => ({ title, order: (i < index ? i + 1 : i + 2) * ORDER_STEP }));
  return { parent, order: (index + 1) * ORDER_STEP, renumber };
}

export function nextOrderAtEnd(nodes: TreeNodeMap, parentTitle: string): number {
  const kids = childrenOf(nodes, parentTitle);
  if (kids.length === 0) return ORDER_STEP;
  return nodes[kids[kids.length - 1]].order + ORDER_STEP;
}

/** Where a new sibling placed directly after `title` should land. */
export function computeAddSiblingAfter(nodes: TreeNodeMap, title: string): Placement | null {
  const node = nodes[title];
  if (!node) return null;
  const sibs = siblingsOf(nodes, title);
  return placeAt(nodes, node.parent, sibs, sibs.indexOf(title) + 1);
}

/** Where a new last child of `parentTitle` should land. */
export function computeAddChild(nodes: TreeNodeMap, parentTitle: string): Placement {
  return { parent: parentTitle, order: nextOrderAtEnd(nodes, parentTitle) };
}

/**
 * Gingko-style indent (Tab): `title` becomes the last child of its
 * immediately preceding sibling. Null when there is no preceding sibling.
 */
export function computeIndent(nodes: TreeNodeMap, title: string): Placement | null {
  const sibs = siblingsOf(nodes, title);
  const index = sibs.indexOf(title);
  const newParentTitle = sibs[index - 1];
  if (!newParentTitle) return null;
  return computeAddChild(nodes, newParentTitle);
}

/**
 * Gingko-style outdent (Shift+Tab): `title` becomes a sibling of its
 * parent, placed immediately after it. Null once `title` is top-level.
 */
export function computeOutdent(nodes: TreeNodeMap, title: string): Placement | null {
  const node = nodes[title];
  if (!node) return null;
  return computeAddSiblingAfter(nodes, node.parent);
}

/** Swap `title` with its previous sibling; null if it's already first. */
export function computeMoveUp(nodes: TreeNodeMap, title: string): Placement | null {
  const node = nodes[title];
  if (!node) return null;
  const sibs = siblingsOf(nodes, title);
  const index = sibs.indexOf(title);
  if (index <= 0) return null;
  const others = sibs.filter((sibling) => sibling !== title);
  return placeAt(nodes, node.parent, others, index - 1);
}

/** Swap `title` with its next sibling; null if it's already last. */
export function computeMoveDown(nodes: TreeNodeMap, title: string): Placement | null {
  const node = nodes[title];
  if (!node) return null;
  const sibs = siblingsOf(nodes, title);
  const index = sibs.indexOf(title);
  if (index === -1 || index >= sibs.length - 1) return null;
  const others = sibs.filter((sibling) => sibling !== title);
  return placeAt(nodes, node.parent, others, index + 1);
}

/** All descendants of `title`, breadth-first. Each card is listed once, even under a `tree-parent` cycle. */
export function descendantsOf(nodes: TreeNodeMap, title: string): string[] {
  const seen = new Set<string>([title]);
  let level = [title];
  while (level.length > 0) {
    level = childrenOfAll(nodes, level).filter((child) => !seen.has(child));
    for (const child of level) seen.add(child);
  }
  seen.delete(title);
  return [...seen];
}

/** Selection to fall back to once `title` is removed. */
export function nextSelectionAfterDelete(nodes: TreeNodeMap, title: string): string | null {
  const node = nodes[title];
  if (!node) return null;
  const sibs = siblingsOf(nodes, title);
  const index = sibs.indexOf(title);
  const prev = sibs[index - 1];
  if (prev) return prev;
  const next = sibs[index + 1];
  if (next) return next;
  return null;
}

/** The parent of `title`, or "" when the tree has no such card. */
function parentOf(nodes: Record<string, TreeNodeFields>, title: string): string {
  //@ verify
  const node: TreeNodeFields | undefined = nodes[title];
  return node ? node.parent || "" : "";
}

/** Ancestor chain from the outermost card down to (excluding) `title`. Stops at a `tree-parent` cycle. */
export function pathToRoot(nodes: Record<string, TreeNodeFields>, rootTitle: string, title: string): string[] {
  //@ verify
  //@ ensures !\result.includes(title)
  //@ ensures !\result.includes(rootTitle)
  //@ ensures \result.length > 0 ==> \result[\result.length - 1] === parentOf(nodes, title)
  //@ ensures forall(k: nat, k + 1 < \result.length ==> \result[k] === parentOf(nodes, \result[k + 1]))
  const path: string[] = [];
  const seen = new Set<string>();
  seen.add(title);
  let current = parentOf(nodes, title);
  while (current !== "" && current !== rootTitle && !seen.has(current)) {
    //@ invariant seen.has(title)
    //@ invariant forall(t: string, path.includes(t) ==> t !== title && t !== rootTitle)
    //@ invariant path.length === 0 ==> current === parentOf(nodes, title)
    //@ invariant path.length > 0 ==> path[path.length - 1] === parentOf(nodes, title) && current === parentOf(nodes, path[0])
    //@ invariant forall(k: nat, k + 1 < path.length ==> path[k] === parentOf(nodes, path[k + 1]))
    //@ decreases stepsLeft(nodes, seen, current)
    seen.add(current);
    path.unshift(current);
    current = parentOf(nodes, current);
  }
  return path;
}

/**
 * Every card of the tree by depth, in reading order: column 0 is the
 * top-level cards of `rootTitle`, each later column the children of all cards
 * in the column before it. `maxDepth` (the number of cards is always enough)
 * ends the loop on a `tree-parent` cycle through the root.
 */
export function columnsByDepth(nodes: TreeNodeMap, rootTitle: string, maxDepth: number): string[][] {
  //@ verify
  //@ type maxDepth nat
  //@ ensures \result.length <= maxDepth
  //@ ensures forall(k: nat, k < \result.length ==> \result[k].length > 0)
  const columns: string[][] = [];
  let cards = childrenOfAll(nodes, [rootTitle]);
  while (cards.length > 0 && columns.length < maxDepth) {
    //@ invariant columns.length <= maxDepth
    //@ invariant forall(k: nat, k < columns.length ==> columns[k].length > 0)
    //@ decreases maxDepth - columns.length
    columns.push(cards);
    cards = childrenOfAll(nodes, cards);
  }
  return columns;
}

export type CardGroup = { parent: string; cards: string[] };

/**
 * The board's columns, each split into one group per parent. The selected
 * card gets a group even without children, so there is a place to add the first.
 */
export function groupedColumns(nodes: TreeNodeMap, rootTitle: string, selected: string): CardGroup[][] {
  const columns = columnsByDepth(nodes, rootTitle, Object.keys(nodes).length);
  const groupsUnder = (parents: string[], cards: string[]): CardGroup[] => {
    const groups = new Map<string, CardGroup>(parents.map((parent) => [parent, { parent, cards: [] }]));
    for (const card of cards) groups.get(nodes[card].parent)?.cards.push(card);
    return [...groups.values()].filter((group) => group.cards.length > 0 || group.parent === selected);
  };
  return [[rootTitle], ...columns]
    .map((parents, depth) => groupsUnder(parents, columns[depth] ?? []))
    .filter((groups) => groups.length > 0);
}

/** First unused `${rootTitle}/Card N` title. */
export function nextCardTitle(rootTitle: string, existingTitles: ReadonlySet<string>): string {
  //@ verify
  //@ type n nat
  //@ ensures !existingTitles.has(\result)
  let n = 1;
  let candidate = `${rootTitle}/Card ${n}`;
  while (existingTitles.has(candidate)) {
    //@ invariant candidate === rootTitle + "/Card " + n
    //@ decreases takenFrom(existingTitles, rootTitle + "/Card ", n)
    n += 1;
    candidate = `${rootTitle}/Card ${n}`;
  }
  return candidate;
}
