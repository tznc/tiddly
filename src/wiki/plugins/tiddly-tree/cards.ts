import { buildNodeMap, childrenOf, rehomeLost, TREE_ROOT_FIELD } from "./tree-core";

export type CardWiki = {
  filterTiddlers(filter: string): string[];
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
};

/** In an export, the wikitext variable that lists the trees already being written, as JSON. */
export const TREES_VARIABLE = "tiddly-docs-trees";

/** The titles of a tree's cards in reading order: each card, then its children, then its next sibling. */
export const treeCards = (wiki: CardWiki, root: string): string[] => {
  const cards = wiki
    .filterTiddlers(`[all[tiddlers]has[${TREE_ROOT_FIELD}]!has[draft.of]]`)
    .map((title) => ({ title, fields: wiki.getTiddler(title)?.fields ?? {} }))
    .filter(({ title, fields }) => title !== root && fields[TREE_ROOT_FIELD] === root);
  const nodes = buildNodeMap(cards);
  rehomeLost(nodes, root);
  const below = (parent: string): string[] => childrenOf(nodes, parent).flatMap((card) => [card, ...below(card)]);
  return below(root);
};
