import { moveCards } from "../lib/follow-rename";

declare const $tw: {
  wiki: Parameters<typeof moveCards>[0];
  hooks: { addHook(name: string, hook: (saved: SavedTiddler, draft: SavedTiddler) => SavedTiddler): void };
};
type SavedTiddler = { fields: Record<string, unknown> };

export const name = "tiddly-editor-trees";

/** TiddlyWiki `relinker` module. */
export const relink = moveCards;

// Saving a draft under a new title runs the relinkers only if "relink tags and lists" is ticked.
$tw.hooks.addHook("th-saving-tiddler", (saved, draft) => {
  const from = String(draft.fields["draft.of"] ?? "");
  const to = String(saved.fields.title);
  if (from !== to && $tw.wiki.getTiddler(from)) relink($tw.wiki, from, to);
  return saved;
});
