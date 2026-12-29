import { parseTwList } from "../shared-tags";
import {
  buildNodeMap,
  descendantsOf,
  rehomeLost,
  TREE_PARENT_FIELD,
  TREE_ROOT_FIELD,
  TREE_ROOT_TAG,
} from "../tiddly-tree/tree-core";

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
 *
 * An open draft belongs only when its own note does: it keeps the parent from
 * when it was opened, and its card may have moved away since.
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
  const nodes = buildNodeMap(byRoot.get(root) ?? []);
  // As on the board, so a deletion takes the cards that show under this one.
  rehomeLost(nodes, root);
  const found = new Set([title, ...descendantsOf(nodes, title)]);
  // A set also visits what is added during the loop. A card whose parent is lost still belongs to its tree.
  for (const tree of found) {
    for (const card of byRoot.get(tree) ?? []) found.add(card.title);
  }
  const isOurs = (card: string): boolean => {
    const note = wiki.getTiddler(card)?.fields["draft.of"];
    return !note || found.has(String(note));
  };
  return [...found].filter((card) => card !== title && isOurs(card));
}

/** The same without open drafts: the cards to count in a question. */
export const savedCardsOf = (wiki: TreeWiki, title: string): string[] =>
  cardsOf(wiki, title).filter((card) => !wiki.getTiddler(card)?.fields["draft.of"]);

/** The tree a card is in, or "" for a note that is no card or whose tree is gone. */
export function treeOf(wiki: Pick<TreeWiki, "getTiddler">, title: string): string {
  const root = String(wiki.getTiddler(title)?.fields[TREE_ROOT_FIELD] ?? "");
  return parseTwList(wiki.getTiddler(root)?.fields.tags).includes(TREE_ROOT_TAG) ? root : "";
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
