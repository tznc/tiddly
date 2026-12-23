import { BOARD_TAG, relinkCards } from "./board-core";

interface Wiki {
  getTiddlersWithTag(tag: string): string[];
  getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
  getModificationFields(): Record<string, unknown>;
  addTiddler(fields: Record<string, unknown>): void;
}

export const name = "tiddly-board";

/** TiddlyWiki `relinker` module: boards keep a renamed note's card. */
export const relink = (wiki: Wiki, from: string, to: string): void => {
  for (const title of wiki.getTiddlersWithTag(BOARD_TAG)) {
    const fields = wiki.getTiddler(title)?.fields ?? {};
    const text = String(fields.text ?? "");
    const next = relinkCards({ text, type: String(fields.type ?? "") }, from, to);
    if (next !== text) wiki.addTiddler({ ...fields, text: next, ...wiki.getModificationFields() });
  }
};
