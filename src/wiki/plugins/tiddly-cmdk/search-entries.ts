import { searchableText } from "../tiddly-excalidraw/excalidraw-core";

export interface SearchEntry {
  title: string;
  text: string;
}

interface SearchWiki {
  filterTiddlers(filter: string): string[];
  getTiddler(title: string): { fields?: Record<string, unknown> } | undefined;
}

/** Every user tiddler with the text the palette matches against. */
export const buildSearchEntries = (wiki: SearchWiki): SearchEntry[] =>
  wiki
    .filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]sort[title]]")
    .map((title) => ({ title, text: searchableText(wiki.getTiddler(title)?.fields ?? {}) }));

/** The titles of the five last changed notes, newest first. TiddlyWiki compares the dates, not their text. */
export const recentTitles = (wiki: Pick<SearchWiki, "filterTiddlers">): string[] =>
  wiki.filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]has[modified]!sort[modified]limit[5]]");
