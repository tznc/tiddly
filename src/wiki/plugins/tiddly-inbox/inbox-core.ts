import { bracketProblem, parseTwList, stringifyTwList } from "../shared-tags";
import { ARCHIVE_LABEL, INBOX_LABEL, SNOOZE_UNTIL_FIELD } from "../tiddly-trash/trash-core";
import { treeOf } from "../lib/tree-family";
import { isProtectedTitle } from "../shared-utils";
import { AGENT_TASK_TAG } from "../tiddly-ai/orchestrator";
import { BOARD_TAG } from "../tiddly-board/board-core";
import { CANVAS_TAG } from "../tiddly-canvas/canvas-core";
import { REFERENCE_TAG } from "../tiddly-cite/config";
import { OUTLINE_PARENT_FIELD } from "../tiddly-bullets/bullets-core";
import { CALENDAR_EVENT_TAG } from "../tiddly-calendar/calendar-core";
import { ANNOTATION_TAG } from "../tiddly-pdf/pdf-core";
import { DASHBOARD_TAG } from "../../template-src/shell-home";

export const INBOX_EMPTY_TEXT = "Inbox is empty. New notes appear here until you sort them.";

const APP_NOTE_TAGS = ["Journal", CALENDAR_EVENT_TAG, ANNOTATION_TAG];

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

const isUserTag = (tag: string): boolean => !tag.startsWith("$:/") && tag !== INBOX_LABEL;

/** Why the tag picker cannot create `name`. */
export function tagProblem(name: string): string | undefined {
  if (name.startsWith("$:/")) return "Names that start with “$:/” belong to the app.";
  return bracketProblem(name);
}

/** Tags that an older "Save tags" wrote to `tag`, which holds the Inbox state. */
function strayTags(fields: Record<string, unknown>): string[] {
  return tagsFromFields(fields).filter((tag) => isUserTag(tag) && tag !== ARCHIVE_LABEL);
}

/** What the tag picker shows as checked: the note's tags, and `inbox` for the Inbox state. */
export function pickedTags(fields: Record<string, unknown>): string[] {
  const inbox = tagsFromFields(fields).includes(INBOX_LABEL) ? [INBOX_LABEL] : [];
  return [...new Set([...tagsToList(fields.tags).filter(isUserTag), ...strayTags(fields), ...inbox])];
}

/** The `tags` and `tag` fields to save for the picker's selection. */
export function savePickedTags(fields: Record<string, unknown>, selected: Set<string>) {
  const before = pickedTags(fields);
  const chosen = [...selected].filter(isUserTag);
  // `$:/` and `inbox` tags have no say from the picker, so the note keeps them.
  const kept = tagsToList(fields.tags).filter((tag) => !isUserTag(tag) || selected.has(tag));
  // A note leaves Inbox when it gets a new tag or loses `inbox`. Stray tags mean that it had already left.
  const leaves =
    chosen.length > 0 &&
    (before.includes(INBOX_LABEL) || strayTags(fields).length > 0 || chosen.some((tag) => !before.includes(tag)));
  const state = selected.has(INBOX_LABEL) ? INBOX_LABEL : leaves ? ARCHIVE_LABEL : undefined;
  return { tags: stringifyTags([...kept, ...chosen]) || undefined, tag: state };
}

export function isSnoozedUntilFuture(raw: unknown, nowIso: string): boolean {
  if (raw == null) return false;
  const value = String(raw).trim();
  if (!value) return false;
  return value > nowIso;
}

/** A note the app made. It has nothing to sort unless the user puts it in Inbox. */
function isAppNote(title: string, fields: Record<string, unknown>): boolean {
  if (title === "GettingStarted") return true;
  if (tagsToList(fields.tags).some((tag) => APP_NOTE_TAGS.includes(tag))) return true;
  // `web-source` marks the picture of a web clip. The note that shows it is the one to sort.
  if (fields["pdf-annotation-of"] || fields["web-source"]) return true;
  // An outline line's words are its title, and a top-level line has an empty parent.
  return OUTLINE_PARENT_FIELD in fields && /^Untitled( \d+)?$/.test(title) && !String(fields.text ?? "").trim();
}

export function isInboxCandidate(wiki: InboxWiki, title: string, nowIso: string): boolean {
  const tiddler = wiki.getTiddler(title);
  if (!tiddler || isProtectedTitle(title)) return false;
  const fields = tiddler.fields ?? {};
  const systemTags = parseTwList(fields.tags);
  if ([AGENT_TASK_TAG, BOARD_TAG, CANVAS_TAG, DASHBOARD_TAG, REFERENCE_TAG].some((tag) => systemTags.includes(tag)))
    return false;
  if (isSnoozedUntilFuture(fields[SNOOZE_UNTIL_FIELD], nowIso)) return false;
  // A tree card is sorted in its tree.
  if (isAppNote(title, fields) || treeOf(wiki, title)) return tagsFromFields(fields).includes(INBOX_LABEL);
  return effectiveInboxTags(fields).includes(INBOX_LABEL);
}

const NOTES = "[all[tiddlers]!is[system]!has[draft.of]sort[title]]";

/** Newest first. Notes with no valid `created` date come last, in the order given. */
function newestFirst(wiki: InboxWiki, titles: string[]): string[] {
  const time = (title: string) => {
    const created = wiki.getTiddler(title)?.fields?.created;
    return (created instanceof Date && created.getTime()) || Number.MIN_SAFE_INTEGER;
  };
  return titles.sort((a, b) => time(b) - time(a));
}

export function listInboxTitles(wiki: InboxWiki): string[] {
  const nowIso = new Date().toISOString();
  const titles = wiki.filterTiddlers(NOTES).filter((title) => isInboxCandidate(wiki, title, nowIso));
  return newestFirst(wiki, titles);
}

/**
 * `listInboxTitles(wiki).length` for the given notes, without the sort. `wakesAt` is when the first
 * snoozed note is due back, which changes the count with no change to a note.
 */
export function countInbox(wiki: InboxWiki, titles: string[], nowIso: string): { count: number; wakesAt?: string } {
  let count = 0;
  let wakesAt: string | undefined;
  for (const title of titles) {
    if (isInboxCandidate(wiki, title, nowIso)) count += 1;
    const until = String(wiki.getTiddler(title)?.fields?.[SNOOZE_UNTIL_FIELD] ?? "").trim();
    if (isSnoozedUntilFuture(until, nowIso) && (!wakesAt || until < wakesAt)) wakesAt = until;
  }
  return { count, wakesAt };
}

export function listSnoozedTitles(wiki: InboxWiki): string[] {
  const nowIso = new Date().toISOString();
  const titles = wiki.filterTiddlers(NOTES).filter((title) => {
    if (isProtectedTitle(title)) return false;
    const tiddler = wiki.getTiddler(title);
    if (!tiddler) return false;
    return isSnoozedUntilFuture(tiddler.fields?.[SNOOZE_UNTIL_FIELD], nowIso);
  });
  return newestFirst(wiki, titles);
}

/** `today, 3:05 PM`, `yesterday, 8:00 PM`, `tomorrow, 10:52 AM` or `Jan 3, 9:00 AM`. A value that is no date stays as it is. */
export function whenLabel(iso: string, now = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isOn = (day: Date) => date.toDateString() === day.toDateString();
  const year = date.getFullYear() === now.getFullYear() ? undefined : "numeric";
  const day = isOn(now)
    ? "today"
    : isOn(tomorrow)
      ? "tomorrow"
      : isOn(yesterday)
        ? "yesterday"
        : date.toLocaleDateString("en-US", { month: "short", day: "numeric", year });
  return `${day}, ${date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`;
}

/** `Today, 1:07 PM` or `Dec 23, 2026`. Empty for a note with no valid `created` date. */
export function addedLabel(created: unknown, now = new Date()): string {
  if (!(created instanceof Date) || Number.isNaN(created.getTime())) return "";
  if (created.toDateString() === now.toDateString()) return whenLabel(created.toISOString(), now).replace("t", "T");
  return created.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
