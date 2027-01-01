//@ lean-module zettel-core

/**
 * Pure Zettelkasten helpers: note typing (fleeting/literature/permanent), Zettel IDs,
 * grouping, and serendipitous ("random zettel") discovery. No `$tw` globals, so this is
 * unit-testable in Node and reused by both the widget bundle and its tests.
 */

import { parseTwList, stringifyTwList } from "../shared-tags";
import { createdOrModifiedKey } from "../shared-utils";

export const ZETTEL_TAG = "Zettel" as const;
export const ZETTEL_TYPE_FIELD = "note-stage" as const;
export const ZETTEL_ID_FIELD = "zettel-id" as const;
export const ZETTEL_SOURCE_FIELD = "zettel-source" as const;

export const ZETTEL_TYPES = ["fleeting", "literature", "permanent"] as const;
export type ZettelType = (typeof ZETTEL_TYPES)[number];
export const DEFAULT_ZETTEL_TYPE: ZettelType = "fleeting";

export const ZETTELKASTEN_VIEW_TITLE = "$:/plugins/tiddly-app-zettelkasten/ui/ZettelkastenView" as const;

const ZETTEL_TYPE_SET: ReadonlySet<string> = new Set(ZETTEL_TYPES);

/** Normalizes an arbitrary field value into a known note stage, or `undefined`. */
export function normalizeZettelType(raw: unknown): ZettelType | undefined {
  const value = String(raw ?? "")
    .trim()
    .toLowerCase();
  return ZETTEL_TYPE_SET.has(value) ? (value as ZettelType) : undefined;
}

/** Cycles fleeting → literature → permanent → fleeting, defaulting unset/unknown to fleeting. */
export function nextZettelType(current: unknown): ZettelType {
  const normalized = normalizeZettelType(current) ?? DEFAULT_ZETTEL_TYPE;
  const index = ZETTEL_TYPES.indexOf(normalized);
  return ZETTEL_TYPES[(index + 1) % ZETTEL_TYPES.length];
}

export type ZettelFields = { tags?: unknown; [ZETTEL_ID_FIELD]?: unknown };

/** True when a tiddler is already part of the Zettelkasten (tagged, or carries a Zettel ID). */
export function isZettelFields(fields: ZettelFields): boolean {
  if (fields[ZETTEL_ID_FIELD]) return true;
  return parseTwList(fields.tags).includes(ZETTEL_TAG);
}

/** Merges the `Zettel` tag into an existing `tags` field, preserving order and uniqueness. */
export function withZettelTag(existingTags: unknown): string {
  const tags = parseTwList(existingTags);
  if (!tags.includes(ZETTEL_TAG)) tags.push(ZETTEL_TAG);
  return stringifyTwList(tags);
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, "0");
}

/** Compact TW-style timestamp (`YYYYMMDDHHMMSSmmm`), matching `twTimestampToDate` in trash-core. */
//@ extern
export function formatZettelTimestamp(date: Date): string {
  return (
    pad(date.getFullYear(), 4) +
    pad(date.getMonth() + 1, 2) +
    pad(date.getDate(), 2) +
    pad(date.getHours(), 2) +
    pad(date.getMinutes(), 2) +
    pad(date.getSeconds(), 2) +
    pad(date.getMilliseconds(), 3)
  );
}

/** Timestamp-based Zettel ID, deduplicated against `existingIds` (rapid-fire creation, clock skew). */
export function generateZettelId(date: Date, existingIds: ReadonlySet<string>): string {
  //@ verify
  //@ type suffix nat
  //@ ensures !existingIds.has(\result)
  const base = formatZettelTimestamp(date);
  if (!existingIds.has(base)) return base;
  let suffix = 2;
  let candidate = `${base}-${suffix}`;
  while (existingIds.has(candidate)) {
    //@ invariant candidate === base + "-" + suffix
    //@ decreases takenFrom(existingIds, base + "-", "", suffix)
    suffix += 1;
    candidate = `${base}-${suffix}`;
  }
  return candidate;
}

/** If `base` collides with `existingTitles`, appends " 2", " 3", … until unique. */
export function uniqueZettelTitle(base: string, existingTitles: ReadonlySet<string>): string {
  //@ verify
  //@ type suffix nat
  //@ ensures !existingTitles.has(\result)
  //@ ensures !existingTitles.has(base) ==> \result === base
  if (!existingTitles.has(base)) return base;
  let suffix = 2;
  let candidate = `${base} ${suffix}`;
  while (existingTitles.has(candidate)) {
    //@ invariant candidate === base + " " + suffix
    //@ decreases takenFrom(existingTitles, base + " ", "", suffix)
    suffix += 1;
    candidate = `${base} ${suffix}`;
  }
  return candidate;
}

export type ZettelWiki = {
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  filterTiddlers(filter: string): string[];
};

/** All Zettel-tagged, non-draft titles, most-recently created/modified first. */
export function listZettelTitles(wiki: ZettelWiki): string[] {
  const candidates = wiki.filterTiddlers(`[tag[${ZETTEL_TAG}]!has[draft.of]]`);
  // One key for each title: making one inside the comparison is slow on a large collection.
  const keys = new Map(candidates.map((title) => [title, createdOrModifiedKey(wiki.getTiddler(title)?.fields ?? {})]));
  return [...candidates].sort((a, b) => keys.get(b)!.localeCompare(keys.get(a)!) || a.localeCompare(b));
}

export type ZettelGroups = Record<ZettelType | "untyped", string[]>;

/** Buckets titles by their `note-stage` field (fleeting/literature/permanent/untyped). */
export function groupZettelsByType(
  titles: string[],
  getFields: (title: string) => Record<string, unknown> | undefined,
): ZettelGroups {
  const groups: ZettelGroups = { fleeting: [], literature: [], permanent: [], untyped: [] };
  for (const title of titles) {
    const fields = getFields(title) ?? {};
    const type = normalizeZettelType(fields[ZETTEL_TYPE_FIELD]);
    groups[type ?? "untyped"].push(title);
  }
  return groups;
}

/** Picks a pseudo-random title, preferring one other than `excludeTitle` when possible. */
export function pickRandomZettelTitle(
  titles: string[],
  excludeTitle: string | undefined,
  randomFn: () => number = Math.random,
): string | undefined {
  const pool = excludeTitle ? titles.filter((title) => title !== excludeTitle) : titles;
  const candidates = pool.length > 0 ? pool : titles;
  if (candidates.length === 0) return undefined;
  const index = Math.min(candidates.length - 1, Math.floor(randomFn() * candidates.length));
  return candidates[index];
}
