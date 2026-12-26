import { buildNodeMap, descendantsOf, TREE_PARENT_FIELD, TREE_ROOT_FIELD } from "../tiddly-tree/tree-core";

/** On the draft of a clone: the note whose cards the clone gets when it is saved. */
export const CLONE_OF_FIELD = "tree-clone-of";

export interface TreeWiki {
  filterTiddlers(filter: string): string[];
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
}

/**
 * The cards that belong to a note: all of a tree's cards, or the cards under a
 * card. A card can be a tree itself, and then its own cards belong too. Reads
 * only the fields, so it holds while the Trees plugin is off.
 */
export function cardsOf(wiki: TreeWiki, title: string): string[] {
  const cards = wiki
    .filterTiddlers(`[all[tiddlers]has[${TREE_ROOT_FIELD}]]`)
    .map((card) => ({ title: card, fields: wiki.getTiddler(card)?.fields ?? {} }));
  const root = String(wiki.getTiddler(title)?.fields[TREE_ROOT_FIELD] ?? title);
  const byRoot = new Map<string, typeof cards>();
  for (const card of cards) {
    const tree = String(card.fields[TREE_ROOT_FIELD]);
    const known = byRoot.get(tree);
    if (known) known.push(card);
    else byRoot.set(tree, [card]);
  }
  const found = new Set([title, ...descendantsOf(buildNodeMap(byRoot.get(root) ?? []), title)]);
  // A set also visits what is added during the loop. A card whose parent is lost still belongs to its tree.
  for (const tree of found) {
    for (const card of byRoot.get(tree) ?? []) found.add(card.title);
  }
  found.delete(title);
  return [...found];
}

/** The tree fields to change on a card when the notes they name get new titles. */
export function repointCard(
  fields: Record<string, unknown>,
  renamed: ReadonlyMap<string, string>,
): Record<string, string> {
  const changes: Record<string, string> = {};
  for (const field of [TREE_ROOT_FIELD, TREE_PARENT_FIELD]) {
    const next = renamed.get(String(fields[field] ?? ""));
    if (next !== undefined) changes[field] = next;
  }
  return changes;
}
