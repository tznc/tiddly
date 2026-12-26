/**
 * Pure helpers for the All view: note enumeration + filtering.
 * No `$tw` globals — pass the wiki accessor in from the host.
 */

import { createdOrModifiedKey, isProtectedTitle } from "../shared-utils";
import { parseTwList, uniqueTags } from "../shared-tags";

export const ALL_VIEW_TITLE = "$:/plugins/tiddly-all/ui/AllView" as const;

export type AllWikiLike = {
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  filterTiddlers(filter: string, widgetCtx?: unknown): string[];
};

export type AllNoteSummary = {
  title: string;
  tags: string[];
  created: string;
  modified: string;
  sortKey: string;
};

export type AllFilterState = {
  query: string;
  tags: string[];
};

function dedupeTitles(titles: string[]): string[] {
  return [...new Set(titles)];
}

/** Enumerate non-system, non-draft notes with the summary fields the list view renders. */
export function listAllNoteSummaries(wiki: AllWikiLike, syncerTitles: string[] = []): AllNoteSummary[] {
  const liveTitles = wiki.filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]sort[title]]");
  const allTitles = dedupeTitles([...liveTitles, ...syncerTitles]);
  return allTitles
    .filter((title) => !isProtectedTitle(title) && !!wiki.getTiddler(title))
    .map((title) => {
      const fields = wiki.getTiddler(title)?.fields ?? {};
      return {
        title,
        tags: parseTwList(fields.tags),
        created: String(fields.created ?? "").trim(),
        modified: String(fields.modified ?? "").trim(),
        sortKey: createdOrModifiedKey(fields),
      };
    })
    .sort((a, b) => b.sortKey.localeCompare(a.sortKey) || a.title.localeCompare(b.title));
}

/** Distinct tags across the given notes, sorted for a stable filter bar. */
export function collectAllTags(notes: AllNoteSummary[]): string[] {
  return uniqueTags(notes.flatMap((note) => note.tags)).sort((a, b) => a.localeCompare(b));
}

/** Title substring match (case-insensitive) AND-ed with "must have every selected tag". */
export function filterNoteSummaries(notes: AllNoteSummary[], filter: AllFilterState): AllNoteSummary[] {
  const query = filter.query.trim().toLowerCase();
  return notes.filter((note) => {
    if (query && !note.title.toLowerCase().includes(query)) return false;
    if (filter.tags.length > 0 && !filter.tags.every((tag) => note.tags.includes(tag))) return false;
    return true;
  });
}
