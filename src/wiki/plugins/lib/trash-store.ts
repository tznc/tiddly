import { isReadable, serializeStore, TRASH_STORE_TITLE, type TrashStoreV1 } from "../tiddly-trash/trash-core";

declare const $tw: { Tiddler: new (...fields: unknown[]) => unknown };

/** Titles of the damaged Trash stores that were kept start with this. */
export const DAMAGED_TRASH_PREFIX = `${TRASH_STORE_TITLE}/damaged/`;

/** Saves the Trash store. A stored text that cannot be read moves to a note of its own first, so nothing is lost. */
export function writeStore(
  wiki: {
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    addTiddler(tiddler: unknown): void;
  },
  store: TrashStoreV1,
): void {
  const stored = wiki.getTiddler(TRASH_STORE_TITLE);
  const text = stored?.fields.text;
  if (typeof text === "string" && !isReadable(text)) {
    const title = `${DAMAGED_TRASH_PREFIX}${new Date().toISOString()}`;
    wiki.addTiddler(new $tw.Tiddler({ title, type: "text/plain", text }));
  }
  wiki.addTiddler(
    new $tw.Tiddler(stored, { title: TRASH_STORE_TITLE, type: "application/json", text: serializeStore(store) }),
  );
}
