const UNTITLED_NOTE_TITLE = "Untitled";

type WikiLike = {
  filterTiddlers(filter: string): string[];
};

export function getUntitledNoteTitle(): string {
  return UNTITLED_NOTE_TITLE;
}

export function findExistingUntitledTitle(wiki: WikiLike, untitledTitle: string = UNTITLED_NOTE_TITLE): string | null {
  const titles = wiki.filterTiddlers("[all[tiddlers]!is[system]title[]]");
  return titles.find((title) => title === untitledTitle) ?? null;
}
