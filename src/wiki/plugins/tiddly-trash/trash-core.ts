//@ lean-module trash-core

/**
 * Pure JSON helpers for the TiddlyWiki trash store (`$:/TiddlyTrash`).
 * Kept free of `$tw` so it can be unit-tested in Node.
 */

export const TRASH_STORE_TITLE = "$:/TiddlyTrash" as const;

export const TRASH_VIEW_TITLE = "$:/plugins/tiddly-trash/ui/TrashView" as const;
export const INBOX_VIEW_TITLE = "$:/plugins/tiddly-inbox/ui/InboxView" as const;
export const JOURNAL_VIEW_TITLE = "$:/plugins/tiddly-inbox/ui/JournalView" as const;
/** When text is `yes`, the journal pager is shown and the story lists journal entries only. */
export const JOURNAL_MODE_STATE_TITLE = "$:/state/tiddly-ui/journal-mode" as const;
export const INBOX_LABEL = "inbox" as const;
export const ARCHIVE_LABEL = "archive" as const;
export const SNOOZE_UNTIL_FIELD = "inbox-snooze-until" as const;

//@ skip
export type TrashItemV1 = {
  /** Snapshot of tiddler fields at trash time (stringified values). */
  fields: Record<string, string | undefined>;
  trashedAt: string;
  /** Snapshots of the tree cards that went to trash with this tiddler. */
  cards?: Record<string, string | undefined>[];
};

//@ skip
export type TrashStoreV1 = {
  version: 1;
  items: Record<string, TrashItemV1>;
};

export function emptyStore(): TrashStoreV1 {
  return { version: 1, items: {} };
}

export function parseStore(raw: string | undefined | null): TrashStoreV1 {
  if (!raw?.trim()) return emptyStore();
  try {
    const parsed = JSON.parse(raw) as Partial<TrashStoreV1>;
    if (
      parsed &&
      parsed.version === 1 &&
      parsed.items &&
      typeof parsed.items === "object" &&
      !Array.isArray(parsed.items)
    ) {
      return { version: 1, items: parsed.items as Record<string, TrashItemV1> };
    }
  } catch {
    /* invalid JSON — reset */
  }
  return emptyStore();
}

export function serializeStore(store: TrashStoreV1): string {
  return JSON.stringify(store, null, 2);
}

/**
 * Stores a tiddler under its title. An earlier entry with cards of its own
 * keeps that key, so trashing a new tree of the same name cannot erase it.
 */
export function upsertItem(
  store: TrashStoreV1,
  title: string,
  fields: Record<string, string | undefined>,
  trashedAt: string,
  cards: Record<string, string | undefined>[] = [],
): TrashStoreV1 {
  const key = store.items[title]?.cards ? uniqueRestoreTitle(title, new Set(Object.keys(store.items))) : title;
  return {
    version: 1,
    items: {
      ...store.items,
      [key]: { fields: { ...fields }, trashedAt, ...(cards.length ? { cards } : {}) },
    },
  };
}

export function removeTitles(store: TrashStoreV1, titles: string[]): TrashStoreV1 {
  const nextItems = { ...store.items };
  for (const t of titles) {
    delete nextItems[t];
  }
  return { version: 1, items: nextItems };
}

export function listTrashedTitles(store: TrashStoreV1): string[] {
  return Object.keys(store.items).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

/**
 * If `candidate` exists in `existingTitles`, try `candidate + suffix`, then numeric suffixes.
 */
export function uniqueRestoreTitle(candidate: string, existingTitles: Set<string>): string {
  if (!existingTitles.has(candidate)) return candidate;
  const base = `${candidate} (from trash)`;
  if (!existingTitles.has(base)) return base;
  let n = 2;
  let t = `${base} ${n}`;
  while (existingTitles.has(t)) {
    n += 1;
    t = `${base} ${n}`;
  }
  return t;
}

/** TW compact timestamp → `Date` (local), or null if too short / invalid. */
export function twTimestampToDate(raw: string | undefined | null): Date | null {
  const s = String(raw ?? "").trim();
  if (s.length < 12) return null;
  const year = Number(s.slice(0, 4));
  const month = Number(s.slice(4, 6)) - 1;
  const day = Number(s.slice(6, 8));
  const hour = Number(s.slice(8, 10));
  const minute = Number(s.slice(10, 12));
  const second = s.length >= 14 ? Number(s.slice(12, 14)) : 0;
  const date = new Date(year, month, day, hour, minute, second);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function tiddlerTagsFromListField(tagsField: unknown): string[] {
  if (Array.isArray(tagsField)) return tagsField.map((t) => String(t)).filter(Boolean);
  if (typeof tagsField === "string" && tagsField.trim()) return tagsField.trim().split(/\s+/).filter(Boolean);
  return [];
}

/** Merge `$:/config/NewJournal/Tags` text + list field like core New Journal. */
export function collectNewJournalTagsFromConfig(tagsText: string, tagsField: unknown): string[] {
  const fromText = tagsText.trim() ? tagsText.trim().split(/\s+/).filter(Boolean) : [];
  const fromField = tiddlerTagsFromListField(tagsField);
  return [...new Set([...fromText, ...fromField])];
}

export function isJournalByConfiguredTags(tiddlerTags: string[], journalTags: string[]): boolean {
  //@ verify
  //@ ensures \result <==> exists(t: string, journalTags.includes(t) && tiddlerTags.includes(t))
  if (!journalTags.length) return false;
  const set = new Set(tiddlerTags);
  return journalTags.some((t) => set.has(t));
}
