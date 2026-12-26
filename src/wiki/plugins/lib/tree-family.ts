import { parseTwList } from "../shared-tags";
import {
  buildNodeMap,
  descendantsOf,
  TREE_PARENT_FIELD,
  TREE_ROOT_FIELD,
  TREE_ROOT_TAG,
} from "../tiddly-tree/tree-core";

export interface TreeWiki {
  filterTiddlers(filter: string): string[];
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
}

/**
 * The cards that belong to a note: all of a tree's cards, or the cards under a
 * card. Reads only the fields, so it holds while the Trees plugin is off.
 */
export function cardsOf(wiki: TreeWiki, title: string): string[] {
  const cards = wiki
    .filterTiddlers(`[all[tiddlers]has[${TREE_ROOT_FIELD}]]`)
    .map((card) => ({ title: card, fields: wiki.getTiddler(card)?.fields ?? {} }));
  const root = String(wiki.getTiddler(title)?.fields[TREE_ROOT_FIELD] ?? title);
  const inTree = cards.filter((card) => card.fields[TREE_ROOT_FIELD] === root);
  const under = descendantsOf(buildNodeMap(inTree), title);
  // A card whose parent is lost still belongs to its tree.
  const owned = cards.filter((card) => card.fields[TREE_ROOT_FIELD] === title).map((card) => card.title);
  return [...new Set([...under, ...owned])].filter((card) => card !== title);
}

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
