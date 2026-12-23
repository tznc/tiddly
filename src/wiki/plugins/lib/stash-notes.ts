import { upsertItem, type TrashStoreV1 } from "../tiddly-trash/trash-core";
import { cardsOf, type TreeWiki } from "./tree-family";

type StoredFields = Record<string, string | undefined>;

/**
 * Adds notes to the trash store, each with its tree cards, and lists every
 * tiddler the caller must now delete.
 */
export function stashNotes(
  store: TrashStoreV1,
  wiki: TreeWiki,
  titles: string[],
  toStored: (fields: Record<string, unknown>) => StoredFields,
): { store: TrashStoreV1; removed: string[] } {
  const now = new Date().toISOString();
  const notes = titles.filter((title) => wiki.getTiddler(title));
  const cards = new Map(notes.map((title) => [title, cardsOf(wiki, title)]));
  const carried = new Set([...cards.values()].flat());
  const snapshot = (title: string) => ({ ...toStored(wiki.getTiddler(title)?.fields ?? {}), title });
  let next = store;
  for (const [title, own] of cards) {
    if (!carried.has(title)) next = upsertItem(next, title, snapshot(title), now, own.map(snapshot));
  }
  return { store: next, removed: [...new Set([...notes, ...carried])] };
}
