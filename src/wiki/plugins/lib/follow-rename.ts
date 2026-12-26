import { CANVAS_TAG, renameNode, rewriteLayout } from "../tiddly-canvas/canvas-core";
import { followCanvasRename } from "../tiddly-canvas/canvas-wiki";
import { parseStore, serializeStore, TRASH_STORE_TITLE } from "../tiddly-trash/trash-core";
import { repointStash } from "./stash-notes";
import { cardsOf, repointCard } from "./tree-family";

declare const $tw: {
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    filterTiddlers(filter: string): string[];
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    addTiddler(tiddler: unknown): void;
  };
};

/** Repoints what names a note by its title: tree cards, the Trash store and canvas links. */
export const followRename = (from: string, to: string): void => {
  // A tree's cards name it as their root and parent, so they follow the new title.
  const renamed = new Map([[from, to]]);
  for (const title of cardsOf($tw.wiki, from)) {
    const card = $tw.wiki.getTiddler(title);
    const pointers = repointCard(card?.fields ?? {}, renamed);
    if (Object.keys(pointers).length > 0) $tw.wiki.addTiddler(new $tw.Tiddler(card, pointers));
  }
  const trash = $tw.wiki.getTiddler(TRASH_STORE_TITLE);
  const stored = serializeStore(parseStore(String(trash?.fields.text ?? "")));
  const next = repointStash(parseStore(stored), renamed);
  // A canvas in Trash keeps its cards too, so that restoring it still shows the renamed note.
  for (const { fields } of Object.values(next.items)) {
    if (!fields.tags?.includes(CANVAS_TAG)) continue;
    fields.text = rewriteLayout(fields.text ?? "", (layout) => renameNode(layout, from, to)) ?? fields.text;
  }
  const repointed = serializeStore(next);
  if (repointed !== stored) $tw.wiki.addTiddler(new $tw.Tiddler(trash, { text: repointed }));
  followCanvasRename(from, to);
};
