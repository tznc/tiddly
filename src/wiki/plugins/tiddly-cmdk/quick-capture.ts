const UNTITLED_NOTE_TITLE = "Untitled";

type WikiLike = {
  filterTiddlers(filter: string): string[];
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
};

export function getUntitledNoteTitle(): string {
  return UNTITLED_NOTE_TITLE;
}

export function findExistingUntitledDraftTitle(wiki: WikiLike, untitledTitle: string = UNTITLED_NOTE_TITLE): string | null {
  const draftTitles = wiki.filterTiddlers("[all[tiddlers]has[draft.of]]");
  for (const title of draftTitles) {
    const fields = wiki.getTiddler(title)?.fields;
    if (!fields) continue;
    if (String(fields["draft.title"] ?? "") === untitledTitle) return title;
  }
  return null;
}
