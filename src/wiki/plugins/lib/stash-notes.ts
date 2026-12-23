import { upsertItem, type TrashStoreV1 } from "../tiddly-trash/trash-core";
import { cardsOf, repointCard, type TreeWiki } from "./tree-family";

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

/**
 * The trash store after a note gets a new title: cards trashed on their own point to it, so they
 * can go back to their tree. A trashed tree keeps its own cards as they are.
 */
export function repointStash(store: TrashStoreV1, renamed: ReadonlyMap<string, string>): TrashStoreV1 {
  const items = Object.entries(store.items).map(([key, item]) => {
    const pointers = repointCard(item.fields, renamed);
    if (Object.keys(pointers).length === 0) return [key, item] as const;
    const cards = item.cards?.map((card) => ({ ...card, ...repointCard(card, renamed) }));
    return [key, { ...item, fields: { ...item.fields, ...pointers }, ...(cards ? { cards } : {}) }] as const;
  });
  return { version: 1, items: Object.fromEntries(items) };
}
