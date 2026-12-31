/**
 * What the shell lists and counts from every note, kept until a change or the clock can alter it.
 * The store reports each change before anything else can read it, so no render sees an old value.
 */
import { buildTagTree, parseTwList } from "../plugins/shared-tags";
import { countInbox, type InboxWiki } from "../plugins/tiddly-inbox/inbox-core";
import { loadDeadlineWarnings, type AgendaWiki } from "../plugins/tiddly-org/agenda-wiki";
import { loadReview } from "../plugins/tiddly-srs/wiki-cards";
import { INBOX_LABEL, parseStore, TRASH_STORE_TITLE } from "../plugins/tiddly-trash/trash-core";
import { DASHBOARD_TAG, HOME_TITLE } from "./shell-home";

type Fields = Record<string, unknown>;
/** `exists` is false for a tiddler that only a plugin holds. */
type Version = { exists?: boolean; tiddler?: { fields: Fields } };

declare const $tw: {
  wiki: InboxWiki &
    AgendaWiki & {
      getTiddlerText(title: string, defaultText?: string): string;
      getTiddlerBacklinks(title: string): string[];
      addIndexer(indexer: object, name: string): void;
    };
};

type Entry = { value: unknown; holds: (now: Date) => boolean };
/** Dropped when a note is added, deleted or renamed, or a field other than its text changes. */
const lists = new Map<string, Entry>();
/** Dropped on those changes and on a change of a note's text. */
const texts = new Map<string, Entry>();

/** Tiddlers that no list here reads: interface state and the story. */
const UNREAD = /^\$:\/((state|temp)\/|(StoryList|HistoryList)$)/;
const TEXT_FIELDS = new Set(["text", "modified", "modifier"]);

/** Whether only the words changed. An empty text is its own case: an empty outline line is no Inbox note. */
function onlyTextChanged(before: Fields, after: Fields): boolean {
  const names = new Set([...Object.keys(before), ...Object.keys(after)]);
  if ([...names].some((name) => !TEXT_FIELDS.has(name) && JSON.stringify(before[name]) !== JSON.stringify(after[name])))
    return false;
  return Boolean(String(before.text ?? "").trim()) === Boolean(String(after.text ?? "").trim());
}

const dropAll = (): void => [lists, texts].forEach((cache) => cache.clear());
function onStoreChange(change: { old: Version; new: Version }): void {
  const before = change.old.tiddler?.fields;
  const after = change.new.tiddler?.fields;
  const title = String((after ?? before)?.title ?? "");
  if (UNREAD.test(title)) return;
  // Every list leaves drafts out.
  if ((!before || before["draft.of"]) && (!after || after["draft.of"])) return;
  texts.clear();
  // A system tiddler can be a store or a setting, where the text is what counts.
  const stays = change.old.exists && change.new.exists;
  if (stays && before && after && !title.startsWith("$:/") && onlyTextChanged(before, after)) return;
  lists.clear();
}

let watching = false;

function kept<T>(
  cache: Map<string, Entry>,
  key: string,
  compute: (now: Date) => { value: T; holds?: Entry["holds"] },
): T {
  if (!watching) {
    $tw.wiki.addIndexer({ init() {}, rebuild: dropAll, update: onStoreChange }, "TiddlyShellScans");
    watching = true;
  }
  const now = new Date();
  const hit = cache.get(key);
  if (hit?.holds(now)) return hit.value as T;
  const { value, holds = () => true } = compute(now);
  cache.set(key, { value, holds });
  return value;
}

const allNotes = (): string[] =>
  kept(lists, "all", () => ({ value: $tw.wiki.filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]sort[title]]") }));

export const trashedTitles = (): ReadonlySet<string> =>
  kept(lists, "trashed", () => ({
    value: new Set(Object.keys(parseStore($tw.wiki.getTiddlerText(TRASH_STORE_TITLE, "")).items)),
  }));

/** The notes that are not trashed, sorted by title, and what the sidebar lists from them. */
export const noteLists = () =>
  kept(lists, "notes", () => {
    const trashed = trashedTitles();
    const userTitles = allNotes().filter((title) => !trashed.has(title));
    const dashboards: string[] = [];
    const tagToTitles = new Map<string, string[]>();
    for (const title of userTitles) {
      const tags = parseTwList($tw.wiki.getTiddler(title)?.fields.tags);
      if (tags.includes(DASHBOARD_TAG)) dashboards.push(title);
      for (const tag of tags) {
        if (!tag || tag.startsWith("$:/") || tag === INBOX_LABEL || tag === HOME_TITLE) continue;
        if (!tagToTitles.has(tag)) tagToTitles.set(tag, []);
        tagToTitles.get(tag)!.push(title);
      }
    }
    return { value: { userTitles, dashboards, tagTree: buildTagTree(tagToTitles) } };
  });

export const inboxCount = (): number =>
  kept(lists, "inbox", (now) => {
    const computedAt = now.toISOString();
    const { count, wakesAt } = countInbox($tw.wiki, allNotes(), computedAt);
    const holds = (later: Date) => {
      const iso = later.toISOString();
      return iso >= computedAt && (!wakesAt || iso < wakesAt);
    };
    return { value: count, holds };
  });

/** Deadlines of today and before. */
export const deadlineCount = (): number =>
  kept(lists, "deadlines", (now) => {
    const day = now.toDateString();
    const due = loadDeadlineWarnings($tw.wiki, now).filter((entry) => entry.daysDelta <= 0);
    return { value: due.length, holds: (later) => later.toDateString() === day };
  });

/** Cards due now. The count can rise when the next card comes due, or at midnight. */
export const reviewCount = (): number =>
  kept(texts, "review", (now) => {
    const { queue, firstSoon } = loadReview(now);
    // `firstSoon` covers the next hour.
    const until = firstSoon?.getTime() ?? now.getTime() + 3_600_000;
    const day = now.toDateString();
    const holds = (later: Date) => later >= now && later.getTime() < until && later.toDateString() === day;
    return { value: queue.length, holds };
  });

/** The notes that link to `title`, sorted. */
export const backlinksOf = (title: string): string[] =>
  kept(texts, `backlinks:${title}`, () => ({
    value: $tw.wiki
      .getTiddlerBacklinks(title)
      .filter((source) => {
        const fields = $tw.wiki.getTiddler(source)?.fields;
        return fields && !source.startsWith("$:/") && !fields["draft.of"];
      })
      .sort((a, b) => a.localeCompare(b)),
  }));
