//@ lean-module trash-core

/**
 * Pure JSON helpers for the TiddlyWiki trash store (`$:/TiddlyTrash`).
 * Kept free of `$tw` so it can be unit-tested in Node.
 */

export const TRASH_STORE_TITLE = "$:/TiddlyTrash" as const;

export const TRASH_VIEW_TITLE = "$:/plugins/tiddly-app-trash/ui/TrashView" as const;
export const INBOX_VIEW_TITLE = "$:/plugins/tiddly-app-inbox/ui/InboxView" as const;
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
  /** Snapshot of the draft, when the tiddler went to trash with unsaved changes. */
  draft?: Record<string, string | undefined>;
  /** The dashboard was the start page when it went to trash. */
  start?: true;
};

//@ skip
export type TrashStoreV1 = {
  version: 1;
  items: Record<string, TrashItemV1>;
};

export function emptyStore(): TrashStoreV1 {
  return { version: 1, items: {} };
}

/** The store in `raw`, or null when the text is damaged or has another version. */
function readStoreText(raw: string): TrashStoreV1 | null {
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
    /* invalid JSON */
  }
  return null;
}

export function isReadable(raw: string): boolean {
  return !raw.trim() || readStoreText(raw) !== null;
}

/** A store that cannot be read counts as empty here. Save with `writeStore`, which keeps its text. */
export function parseStore(raw: string | undefined | null): TrashStoreV1 {
  return (raw?.trim() && readStoreText(raw)) || emptyStore();
}

export function serializeStore(store: TrashStoreV1): string {
  return JSON.stringify(store, null, 2);
}

/** The first note keeps its title as the key. Later ones get a free key, so no entry or its cards are overwritten. */
export function upsertItem(
  store: TrashStoreV1,
  title: string,
  fields: Record<string, string | undefined>,
  trashedAt: string,
  cards: Record<string, string | undefined>[] = [],
): TrashStoreV1 {
  const key = uniqueRestoreTitle(title, new Set(Object.keys(store.items)));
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
  const trashedAt = (title: string) => store.items[title]?.trashedAt ?? "";
  return Object.keys(store.items).sort((a, b) => trashedAt(b).localeCompare(trashedAt(a)));
}

/**
 * If `candidate` exists in `existingTitles`, try `candidate + suffix`, then numeric suffixes.
 */
export function uniqueRestoreTitle(candidate: string, existingTitles: Set<string>): string {
  //@ verify
  //@ type n nat
  //@ ensures !existingTitles.has(\result)
  //@ ensures !existingTitles.has(candidate) ==> \result === candidate
  if (!existingTitles.has(candidate)) return candidate;
  const base = `${candidate} (from trash)`;
  if (!existingTitles.has(base)) return base;
  let n = 2;
  let t = `${base} ${n}`;
  while (existingTitles.has(t)) {
    //@ invariant t === base + " " + n
    //@ decreases takenFrom(existingTitles, base + " ", n)
    n += 1;
    t = `${base} ${n}`;
  }
  return t;
}

export function isJournalByConfiguredTags(tiddlerTags: string[], journalTags: string[]): boolean {
  //@ verify
  //@ ensures \result <==> exists(t: string, journalTags.includes(t) && tiddlerTags.includes(t))
  if (!journalTags.length) return false;
  const set = new Set(tiddlerTags);
  return journalTags.some((t) => set.has(t));
}
