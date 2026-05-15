/**
 * Journal entry discovery (New Journal config). Shared by inbox and shell bundles.
 * No `$tw` globals — pass `formatDateString` from the host.
 */

import {
  collectNewJournalTagsFromConfig,
  isJournalByConfiguredTags,
  twTimestampToDate,
} from "../tiddly-trash/trash-core";
import { createdOrModifiedKey, isProtectedTitle } from "../shared-utils";

export type JournalListWiki = {
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  getTiddlerText(title: string, defaultText?: string): string;
  filterTiddlers(filter: string): string[];
};

function tagsToList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v)).filter(Boolean);
  if (typeof value === "string" && value.trim()) return value.trim().split(/\s+/).filter(Boolean);
  return [];
}

export function listJournalTitles(
  wiki: JournalListWiki,
  formatDateString: (date: Date, template: string) => string,
): string[] {
  const titleTemplate = wiki.getTiddlerText("$:/config/NewJournal/Title", "YYYY-0MM-0DD");
  const tagsConfigTiddler = wiki.getTiddler("$:/config/NewJournal/Tags");
  const journalTags = collectNewJournalTagsFromConfig(
    wiki.getTiddlerText("$:/config/NewJournal/Tags", ""),
    tagsConfigTiddler?.fields?.tags,
  );
  const candidates = wiki
    .filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]sort[title]]")
    .filter((title) => !isProtectedTitle(title));

  const matched = candidates.filter((title) => {
    const t = wiki.getTiddler(title);
    if (!t) return false;
    const fields = t.fields ?? {};
    const tags = tagsToList(fields.tags);
    if (isJournalByConfiguredTags(tags, journalTags)) return true;
    const created = String(fields.created ?? "").trim();
    const date = twTimestampToDate(created);
    if (!date) return false;
    const expected = formatDateString(date, titleTemplate);
    return expected === title;
  });

  return [...matched].sort((a, b) => {
    const af = wiki.getTiddler(a)?.fields ?? {};
    const bf = wiki.getTiddler(b)?.fields ?? {};
    const byKey = createdOrModifiedKey(bf).localeCompare(createdOrModifiedKey(af));
    return byKey || a.localeCompare(b);
  });
}

export function shouldStayInJournalMode(
  navigateTo: string,
  journalTitleSet: ReadonlySet<string>,
  getTiddler: (t: string) => { fields: Record<string, unknown> } | undefined,
): boolean {
  if (!navigateTo) return false;
  if (journalTitleSet.has(navigateTo)) return true;
  const t = getTiddler(navigateTo);
  const draftOf = t?.fields?.["draft.of"];
  if (draftOf != null && journalTitleSet.has(String(draftOf))) return true;
  return false;
}
