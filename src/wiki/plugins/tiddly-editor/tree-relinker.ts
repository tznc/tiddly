import { repointStash } from "../lib/stash-notes";
import { repointCard, type TreeWiki } from "../lib/tree-family";
import { TREE_ROOT_FIELD } from "../tiddly-tree/tree-core";
import { parseStore, serializeStore, TRASH_STORE_TITLE } from "../tiddly-trash/trash-core";

declare const $tw: {
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: Wiki;
  hooks: { addHook(name: string, hook: (saved: SavedTiddler, draft: SavedTiddler) => SavedTiddler): void };
};
type SavedTiddler = { fields: Record<string, unknown> };
type Wiki = TreeWiki & { addTiddler(tiddler: unknown): void };

export const name = "tiddly-editor-trees";

/** TiddlyWiki `relinker` module: tree cards, also those in the Trash, follow a renamed note. */
export const relink = (wiki: Wiki, from: string, to: string): void => {
  const renamed = new Map([[from, to]]);
  // The old title is gone already, unless a draft is being saved.
  const root = String((wiki.getTiddler(from) ?? wiki.getTiddler(to))?.fields[TREE_ROOT_FIELD] ?? from);
  for (const title of wiki.filterTiddlers(`[all[tiddlers]has[${TREE_ROOT_FIELD}]]`)) {
    const card = wiki.getTiddler(title);
    // A card of another tree may name a lost parent that had this title.
    if (!card || ![from, root].includes(String(card.fields[TREE_ROOT_FIELD]))) continue;
    const pointers = repointCard(card.fields, renamed);
    if (Object.keys(pointers).length > 0) wiki.addTiddler(new $tw.Tiddler(card, pointers));
  }
  const trash = wiki.getTiddler(TRASH_STORE_TITLE);
  const stored = serializeStore(parseStore(String(trash?.fields.text ?? "")));
  const repointed = serializeStore(repointStash(parseStore(stored), renamed));
  if (repointed !== stored) wiki.addTiddler(new $tw.Tiddler(trash, { text: repointed }));
};

// Saving a draft under a new title runs the relinkers only if "relink tags and lists" is ticked.
$tw.hooks.addHook("th-saving-tiddler", (saved, draft) => {
  const from = String(draft.fields["draft.of"] ?? "");
  const to = String(saved.fields.title);
  if (from !== to && $tw.wiki.getTiddler(from)) relink($tw.wiki, from, to);
  return saved;
});
