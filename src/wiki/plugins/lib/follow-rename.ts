import { followCanvasRename } from "../tiddly-canvas/canvas-wiki";
import { parseStore, serializeStore, TRASH_STORE_TITLE } from "../tiddly-trash/trash-core";
import { repointStash } from "./stash-notes";
import { cardsOf, CLONE_OF_FIELD, repointCard } from "./tree-family";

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
  for (const draft of $tw.wiki.filterTiddlers(`[all[tiddlers]has[${CLONE_OF_FIELD}]]`)) {
    const clone = $tw.wiki.getTiddler(draft);
    if (clone?.fields[CLONE_OF_FIELD] === from) $tw.wiki.addTiddler(new $tw.Tiddler(clone, { [CLONE_OF_FIELD]: to }));
  }
  const trash = $tw.wiki.getTiddler(TRASH_STORE_TITLE);
  const stored = serializeStore(parseStore(String(trash?.fields.text ?? "")));
  const repointed = serializeStore(repointStash(parseStore(stored), renamed));
  if (repointed !== stored) $tw.wiki.addTiddler(new $tw.Tiddler(trash, { text: repointed }));
  followCanvasRename(from, to);
};
