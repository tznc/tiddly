import { CANVAS_TAG, renameNode, rewriteLayout } from "../tiddly-canvas/canvas-core";
import { followCanvasRename } from "../tiddly-canvas/canvas-wiki";
import { TREE_ROOT_FIELD } from "../tiddly-tree/tree-core";
import { parseStore, serializeStore, TRASH_STORE_TITLE } from "../tiddly-trash/trash-core";
import { repointStash } from "./stash-notes";
import { CLONE_OF_FIELD, repointCard, type TreeWiki } from "./tree-family";

declare const $tw: {
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: Wiki;
};
type Wiki = TreeWiki & { addTiddler(tiddler: unknown): void };

/**
 * Tree cards, also those in the Trash, follow a renamed note. A second run for the same rename
 * writes nothing, so a caller of `followRename` may also run the relinkers.
 */
export const moveCards = (wiki: Wiki, from: string, to: string): void => {
  const renamed = new Map([[from, to]]);
  // The old title is gone already when the relinkers run after a rename.
  const root = String((wiki.getTiddler(from) ?? wiki.getTiddler(to))?.fields[TREE_ROOT_FIELD] ?? from);
  for (const title of wiki.filterTiddlers(`[all[tiddlers]has[${TREE_ROOT_FIELD}]]`)) {
    const card = wiki.getTiddler(title);
    // A card of another tree may name a lost parent that had this title.
    if (!card || ![from, root].includes(String(card.fields[TREE_ROOT_FIELD]))) continue;
    const pointers = repointCard(card.fields, renamed);
    if (Object.keys(pointers).length > 0) wiki.addTiddler(new $tw.Tiddler(card, pointers));
  }
  for (const draft of wiki.filterTiddlers(`[all[tiddlers]has[${CLONE_OF_FIELD}]]`)) {
    const clone = wiki.getTiddler(draft);
    if (clone?.fields[CLONE_OF_FIELD] === from) wiki.addTiddler(new $tw.Tiddler(clone, { [CLONE_OF_FIELD]: to }));
  }
  const trash = wiki.getTiddler(TRASH_STORE_TITLE);
  const stored = serializeStore(parseStore(String(trash?.fields.text ?? "")));
  const repointed = serializeStore(repointStash(parseStore(stored), renamed));
  if (repointed !== stored) wiki.addTiddler(new $tw.Tiddler(trash, { text: repointed }));
};

/** A canvas in Trash keeps its cards too, so that restoring it still shows the renamed note. */
const moveTrashedCanvasCards = (from: string, to: string): void => {
  const trash = $tw.wiki.getTiddler(TRASH_STORE_TITLE);
  const store = parseStore(String(trash?.fields.text ?? ""));
  const stored = serializeStore(store);
  for (const { fields } of Object.values(store.items)) {
    if (!fields.tags?.includes(CANVAS_TAG)) continue;
    fields.text = rewriteLayout(fields.text ?? "", (layout) => renameNode(layout, from, to)) ?? fields.text;
  }
  const moved = serializeStore(store);
  if (moved !== stored) $tw.wiki.addTiddler(new $tw.Tiddler(trash, { text: moved }));
};

/** Repoints what names a note by its title: tree cards, the Trash store and canvas links. */
export const followRename = (from: string, to: string): void => {
  moveCards($tw.wiki, from, to);
  moveTrashedCanvasCards(from, to);
  followCanvasRename(from, to);
};
