import { searchableText } from "../tiddly-excalidraw/excalidraw-core";

export interface SearchEntry {
  title: string;
  tags: string[];
  text: string;
}

const startsWord = (haystack: string, word: string): boolean => {
  for (let at = haystack.indexOf(word); at !== -1; at = haystack.indexOf(word, at + 1)) {
    if (at === 0 || !/[\p{Alphabetic}\p{N}]/u.test(haystack[at - 1])) return true;
  }
  return false;
};

const wordsOf = (query: string): string[] => query.toLowerCase().split(/\s+/).filter(Boolean);

const startsAll = (words: string[], ...fields: string[]): boolean =>
  words.every((word) => fields.some((field) => startsWord(field, word)));

/**
 * Whether every word of the query starts a word of the note, in any order:
 * 3 in the title, 2 in the title and tags, 1 only with the text, 0 not all found.
 * `match_rank` in rag.rs is the same rule; both run search-match.cases.json.
 */
export const matchRank = (query: string, note: SearchEntry): number => {
  const words = wordsOf(query);
  if (words.length === 0) return 0;
  const title = note.title.toLowerCase();
  if (startsAll(words, title)) return 3;
  const tags = note.tags.join("\n").toLowerCase();
  if (startsAll(words, title, tags)) return 2;
  return startsAll(words, title, tags, note.text.toLowerCase()) ? 1 : 0;
};

/** An entry's fields in lower case, made once for each version of a note. */
const lowerCased = new WeakMap<SearchEntry, { title: string; tags: string; text: string }>();
const lower = (entry: SearchEntry) => {
  let found = lowerCased.get(entry);
  if (!found) {
    const { title, tags, text } = entry;
    found = { title: title.toLowerCase(), tags: tags.join("\n").toLowerCase(), text: text.toLowerCase() };
    lowerCased.set(entry, found);
  }
  return found;
};

/** The entries with the typed text (lower case) in their title or text, or with all its words. */
export const matchingEntries = (entries: SearchEntry[], typed: string): SearchEntry[] => {
  const words = wordsOf(typed);
  return entries.filter((entry) => {
    const { title, tags, text } = lower(entry);
    return title.includes(typed) || text.includes(typed) || startsAll(words, title, tags, text);
  });
};

/**
 * The first `limit` notes: every word of the typed text in the title, then in title and tags,
 * then the rest; in each, the typed text in the title first. Else the order they came in.
 */
export const titlesFirst = <T extends { title: string }>(
  notes: T[],
  typed: string,
  tagsOf: (note: T) => string[],
  limit: number,
): T[] => {
  if (!typed) return notes.slice(0, limit);
  const words = wordsOf(typed);
  const groups: T[][] = [[], [], [], [], [], []];
  for (const note of notes) {
    const title = note.title.toLowerCase();
    const inTitle = title.includes(typed) ? 0 : 1;
    const byWords = startsAll(words, title)
      ? 0
      : startsAll(words, title, tagsOf(note).join("\n").toLowerCase())
        ? 1
        : 2;
    const group = groups[byWords * 2 + inTitle];
    if (group.length < limit) group.push(note);
  }
  return groups.flat().slice(0, limit);
};

interface SearchWiki {
  filterTiddlers(filter: string): string[];
  getTiddler(title: string): { fields?: Record<string, unknown> } | undefined;
}

/** A tiddler is never changed, only replaced, so its entry holds as long as it does. */
const built = new WeakMap<object, SearchEntry>();

const entryOf = (title: string, tiddler: { fields?: Record<string, unknown> } | undefined): SearchEntry => {
  const known = tiddler && built.get(tiddler);
  if (known) return known;
  const fields = tiddler?.fields ?? {};
  const tags = ((fields.tags as string[] | undefined) ?? []).filter((tag) => !tag.startsWith("$:/"));
  const entry = { title, tags, text: searchableText(fields) };
  if (tiddler) built.set(tiddler, entry);
  return entry;
};

/** Every user tiddler with the text the palette matches against. */
export const buildSearchEntries = (wiki: SearchWiki): SearchEntry[] =>
  wiki
    .filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]sort[title]]")
    .map((title) => entryOf(title, wiki.getTiddler(title)));

const CHANGED = "[all[tiddlers]!is[system]!has[draft.of]has[modified]";

/**
 * The titles of the five last changed notes, newest first, as `!sort[modified]limit[5]` gives them.
 * One pass, because that filter compares every note with many others.
 */
export const recentTitles = (wiki: SearchWiki): string[] => {
  const newest: { title: string; time: number }[] = [];
  for (const title of wiki.filterTiddlers(`${CHANGED}]`)) {
    const time = (wiki.getTiddler(title)?.fields?.modified as Date | undefined)?.getTime?.() ?? NaN;
    // TiddlyWiki compares anything but two dates as text.
    if (Number.isNaN(time)) return wiki.filterTiddlers(`${CHANGED}!sort[modified]limit[5]]`);
    // Equal dates keep the order they came in.
    const older = newest.findIndex((other) => other.time < time);
    newest.splice(older === -1 ? newest.length : older, 0, { title, time });
    if (newest.length > 5) newest.pop();
  }
  return newest.map((note) => note.title);
};
