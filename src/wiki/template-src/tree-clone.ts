import { cardsOf, repointCard, type TreeWiki } from "../plugins/lib/tree-family";

/** Marks the draft of a clone with the note whose cards it still has to copy. */
const CLONE_OF = "tree-clone-of";

interface Note {
  fields: Record<string, unknown>;
}

interface NewNoteEvent {
  param?: unknown;
  paramObject?: Record<string, unknown>;
}

interface Tw {
  Tiddler: new (...parts: unknown[]) => Note;
  wiki: TreeWiki & {
    addTiddler(tiddler: Note): void;
    generateNewTitle(title: string): string;
    getCreationFields(): object;
    getModificationFields(): object;
  };
  hooks: { addHook<T>(name: string, hook: (value: T) => T): void };
}

/**
 * A clone of a tree or of a card gets copies of the cards under it. They are made when the
 * clone is saved, so a cancelled clone leaves nothing behind.
 */
export const installTreeClone = ($tw: Tw): void => {
  const { wiki } = $tw;
  const cardsToCopy = (title: string) =>
    cardsOf(wiki, title).filter((card) => !wiki.getTiddler(card)?.fields["draft.of"]);

  $tw.hooks.addHook<NewNoteEvent>("th-new-tiddler", (event) => {
    // Core's Clone names the note to copy in `param`.
    if (typeof event.param === "string" && cardsToCopy(event.param).length > 0) {
      event.paramObject = { ...event.paramObject, [CLONE_OF]: event.param };
    }
    return event;
  });

  $tw.hooks.addHook<Note>("th-saving-tiddler", (note) => {
    const source = String(note.fields[CLONE_OF] ?? "");
    if (!source) return note;
    const title = String(note.fields.title);
    // A clone saved over its source would give the source each card twice.
    const cards = title === source ? [] : cardsToCopy(source);
    const copies = new Map([[source, title]]);
    for (const card of cards) {
      // "Book/Card 1" becomes "Copy/Card 1".
      const wanted = card.startsWith(`${source}/`) ? title + card.slice(source.length) : card;
      const copy = wiki.generateNewTitle(wanted);
      copies.set(card, copy);
      const stamps = [wiki.getCreationFields(), wiki.getModificationFields()];
      wiki.addTiddler(new $tw.Tiddler(wiki.getTiddler(card), ...stamps, { title: copy }));
    }
    for (const card of cards) {
      const copy = wiki.getTiddler(copies.get(card) ?? "");
      wiki.addTiddler(new $tw.Tiddler(copy, repointCard(copy?.fields ?? {}, copies)));
    }
    return new $tw.Tiddler(note, { [CLONE_OF]: undefined });
  });
};
