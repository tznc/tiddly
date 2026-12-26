import { buildNodeMap, childrenOf, TREE_ROOT_FIELD } from "./tree-core";

export type OutlineWiki = {
  filterTiddlers(filter: string): string[];
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
};

/** TiddlyWiki has no parser for these, and would read them as wikitext. They show as source. */
const SOURCE_ONLY = ["text/x-latex", "application/x-tex", "text/x-typst"];

const quoted = (title: string): string =>
  !title.includes('"') ? `"${title}"` : !title.includes("'") ? `'${title}'` : `"""${title}"""`;

/** The titles of a tree's cards. */
export const treeCards = (wiki: OutlineWiki, root: string): string[] =>
  wiki
    .filterTiddlers(`[all[tiddlers]has[${TREE_ROOT_FIELD}]!has[draft.of]]`)
    .filter((card) => card !== root && wiki.getTiddler(card)?.fields[TREE_ROOT_FIELD] === root);

/**
 * A tree as wikitext for one nested list, in the order of the board, each card
 * transcluded so that it is read in its own format. Empty when there are no cards.
 */
export const treeOutline = (wiki: OutlineWiki, root: string): string => {
  const nodes = buildNodeMap(treeCards(wiki, root).map((title) => ({ title, fields: wiki.getTiddler(title)!.fields })));
  // As on the board: a card whose parent is gone is a top-level card.
  for (const node of Object.values(nodes)) if (!nodes[node.parent]) node.parent = root;
  const list = (parent: string): string => {
    const items = childrenOf(nodes, parent).map((card) => {
      const source = SOURCE_ONLY.includes(String(wiki.getTiddler(card)?.fields.type));
      const body = source ? "<$codeblock code={{!!text}}/>" : '<$transclude $mode="block"/>';
      // Blank lines make TiddlyWiki read each part as blocks, so none is wrapped in a paragraph.
      return `<li>\n\n<$tiddler tiddler=${quoted(card)}>\n\n${body}\n\n</$tiddler>\n\n${list(card)}</li>\n\n`;
    });
    return items.length ? `<ul>\n\n${items.join("")}</ul>\n\n` : "";
  };
  return list(root);
};
