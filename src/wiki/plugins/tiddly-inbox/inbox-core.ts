import { parseTwList, stringifyTwList } from "../shared-tags";
import { INBOX_LABEL, SNOOZE_UNTIL_FIELD } from "../tiddly-trash/trash-core";
import { isProtectedTitle } from "../shared-utils";
import { AGENT_TASK_TAG } from "../tiddly-ai/orchestrator";
import { CANVAS_TAG } from "../tiddly-canvas/canvas-core";
import { REFERENCE_TAG } from "../tiddly-cite/config";
import { DASHBOARD_TAG } from "../../template-src/shell-home";

export type InboxWiki = {
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  filterTiddlers(filter: string): string[];
};

export function tagsToList(value: unknown): string[] {
  return parseTwList(value);
}

export function tagsFromFields(fields: Record<string, unknown>): string[] {
  return tagsToList(fields.tag);
}

export function effectiveInboxTags(fields: Record<string, unknown>): string[] {
  const tags = tagsFromFields(fields);
  return tags.length > 0 ? tags : [INBOX_LABEL];
}

export function stringifyTags(tags: string[]): string {
  const uniq = [...new Set(tags.map((t) => t.trim()).filter(Boolean))];
  return stringifyTwList(uniq);
}

export function isSnoozedUntilFuture(raw: unknown, nowIso: string): boolean {
  if (raw == null) return false;
  const value = String(raw).trim();
  if (!value) return false;
  return value > nowIso;
}

export function isInboxCandidate(wiki: InboxWiki, title: string, nowIso: string): boolean {
  const tiddler = wiki.getTiddler(title);
  if (!tiddler || isProtectedTitle(title)) return false;
  const fields = tiddler.fields ?? {};
  const systemTags = parseTwList(fields.tags);
  if ([AGENT_TASK_TAG, CANVAS_TAG, DASHBOARD_TAG, REFERENCE_TAG].some((tag) => systemTags.includes(tag))) return false;
  if (isSnoozedUntilFuture(fields[SNOOZE_UNTIL_FIELD], nowIso)) return false;
  const tags = effectiveInboxTags(fields);
  return tags.includes(INBOX_LABEL);
}

export function listInboxTitles(wiki: InboxWiki): string[] {
  const nowIso = new Date().toISOString();
  return wiki
    .filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]sort[title]]")
    .filter((title) => isInboxCandidate(wiki, title, nowIso));
}

export function listSnoozedTitles(wiki: InboxWiki): string[] {
  const nowIso = new Date().toISOString();
  return wiki.filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]sort[title]]").filter((title) => {
    if (isProtectedTitle(title)) return false;
    const tiddler = wiki.getTiddler(title);
    if (!tiddler) return false;
    return isSnoozedUntilFuture(tiddler.fields?.[SNOOZE_UNTIL_FIELD], nowIso);
  });
}
