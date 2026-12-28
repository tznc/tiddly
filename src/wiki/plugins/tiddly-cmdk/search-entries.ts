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

/**
 * Whether every word of the query starts a word of the note, in any order:
 * 3 in the title, 2 in the title and tags, 1 only with the text, 0 not all found.
 * `match_rank` in rag.rs is the same rule; both run search-match.cases.json.
 */
export const matchRank = (query: string, note: SearchEntry): number => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 0;
  const found = (...fields: string[]) => {
    const haystack = fields.join("\n").toLowerCase();
    return words.every((word) => startsWord(haystack, word));
  };
  if (found(note.title)) return 3;
  if (found(note.title, ...note.tags)) return 2;
  return found(note.title, ...note.tags, note.text) ? 1 : 0;
};

interface SearchWiki {
  filterTiddlers(filter: string): string[];
  getTiddler(title: string): { fields?: Record<string, unknown> } | undefined;
}

/** Every user tiddler with the text the palette matches against. */
export const buildSearchEntries = (wiki: SearchWiki): SearchEntry[] =>
  wiki.filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]sort[title]]").map((title) => {
    const fields = wiki.getTiddler(title)?.fields ?? {};
    const tags = ((fields.tags as string[] | undefined) ?? []).filter((tag) => !tag.startsWith("$:/"));
    return { title, tags, text: searchableText(fields) };
  });

/** The titles of the five last changed notes, newest first. TiddlyWiki compares the dates, not their text. */
export const recentTitles = (wiki: Pick<SearchWiki, "filterTiddlers">): string[] =>
  wiki.filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]has[modified]!sort[modified]limit[5]]");
