/** Reads cards and saves reviews through `$tw.wiki`. Shared by the review page and the sidebar badge. */
import { durableIdFor, keyedCards, newCardId, parseCards, pendingCardId, reviewedLineIds, withCardId } from "./cards";
import {
  buildReview,
  cardsIn,
  DECK_TAG,
  deckSourceTitles,
  deckTitleForName,
  parseDeck,
  SELECTED_DECK_STATE,
  type Deck,
  type QueueItem,
  type Review,
} from "./deck";
import {
  appendLogEntry,
  gradeCard,
  logTitle,
  parseLog,
  SRS_STATE_PREFIX,
  toStateFields,
  type SrsGrade,
} from "./srs-core";

declare const $tw: {
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    filterTiddlers(filter: string): string[];
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerText(title: string, defaultText?: string): string;
    addTiddler(tiddler: unknown): void;
    deleteTiddler(title: string): void;
    getChangeCount(title: string): number;
  };
  syncer?: {
    tiddlerInfo: Record<string, unknown>;
    syncadaptor?: {
      saveTiddler(
        tiddler: unknown,
        callback: (error: unknown, adaptorInfo?: unknown, revision?: string) => void,
        options: { tiddlerInfo: unknown },
      ): void;
      flush(): Promise<void>;
    };
  };
  rootWidget: { dispatchEvent: (event: Record<string, unknown>) => void };
};

export const NEW_CARDS_PER_DAY = 20;

export const fieldsOf = (title: string) => $tw.wiki.getTiddler(title)?.fields ?? {};

function newCardsLeftToday(now: Date): number {
  const seen = parseLog($tw.wiki.getTiddlerText(logTitle(now), "")).filter((e) => e.phaseBefore === "new").length;
  return Math.max(0, NEW_CARDS_PER_DAY - seen);
}

function sourceTitles(filter?: string): string[] {
  if (!filter) return $tw.wiki.filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]]");
  try {
    return deckSourceTitles($tw.wiki.filterTiddlers(filter)).filter((title) => !fieldsOf(title)["draft.of"]);
  } catch {
    return [];
  }
}

function reviewedIds(): Set<string> {
  const titles = $tw.wiki.filterTiddlers(`[prefix[${SRS_STATE_PREFIX}]]`);
  return reviewedLineIds(titles.map((title) => title.slice(SRS_STATE_PREFIX.length)));
}

/** The cards due now and still to come, from every note or from a deck's filter. */
export function loadReview(now = new Date(), filter?: string): Review {
  const sources = sourceTitles(filter).map((title) => ({ title, fields: fieldsOf(title) }));
  const states = $tw.wiki.filterTiddlers(`[prefix[${SRS_STATE_PREFIX}]]`).map(fieldsOf);
  return buildReview(sources, states, now, { newLimit: newCardsLeftToday(now) });
}

/** The cards due now. Also used for the sidebar badge. */
export const loadDueCards = (now = new Date(), filter?: string): QueueItem[] => loadReview(now, filter).queue;

/** How many cards and notes a filter would put in a deck (for the new-deck form). */
export function countDeckCards(filter: string): { cards: number; notes: number } {
  const titles = sourceTitles(filter);
  const reviewed = reviewedIds();
  const withCards = titles.map((title) => cardsIn(title, fieldsOf(title), reviewed).length).filter(Boolean);
  return { cards: withCards.reduce((a, b) => a + b, 0), notes: withCards.length };
}

export function listDecks(): Deck[] {
  return $tw.wiki
    .filterTiddlers(`[all[shadows+tiddlers]tag[${DECK_TAG}]sort[caption]]`)
    .map((title) => parseDeck(title, fieldsOf(title)))
    .filter((deck): deck is Deck => deck !== null);
}

/** Creates a deck, or changes the one titled `existing`. */
export function saveDeck(name: string, filter: string, existing?: string): Deck {
  const title = existing ?? deckTitleForName(name, $tw.wiki.filterTiddlers(`[tag[${DECK_TAG}]]`));
  const base = existing ? $tw.wiki.getTiddler(existing) : { text: "", tags: DECK_TAG };
  $tw.wiki.addTiddler(new $tw.Tiddler(base, { title, caption: name.trim(), filter: filter.trim() }));
  return { title, name: name.trim(), filter: filter.trim() };
}

/** Removes the deck only. Its notes, cards and review history stay. */
export function deleteDeck(title: string): void {
  $tw.wiki.deleteTiddler(title);
}

/** The selected deck's title, or "" for all cards. Kept in a $:/state tiddler. */
export function selectedDeckTitle(): string {
  return $tw.wiki.getTiddlerText(SELECTED_DECK_STATE, "").trim();
}

export function selectDeck(title: string): void {
  $tw.wiki.addTiddler(new $tw.Tiddler({ title: SELECTED_DECK_STATE, text: title }));
}

/**
 * Sends tiddlers to disk ahead of the syncer, which saves one tiddler at a time: in a fast session a
 * reload would lose the grades still waiting. Records each save as the syncer's own save task does,
 * so that it is not written twice.
 */
function saveNow(titles: string[]): void {
  const syncer = $tw.syncer;
  const adaptor = syncer?.syncadaptor;
  if (!adaptor) return;
  for (const title of titles) {
    const changeCount = $tw.wiki.getChangeCount(title);
    adaptor.saveTiddler(
      $tw.wiki.getTiddler(title),
      (error, adaptorInfo, revision) => {
        // After an error the syncer still has the tiddler to save.
        if (!error) syncer.tiddlerInfo[title] = { changeCount, adaptorInfo, revision, timestampLastSaved: new Date() };
      },
      { tiddlerInfo: syncer.tiddlerInfo[title] },
    );
  }
  // Write now: each save restarts the adaptor's 800 ms wait, so quick grades would hold back every
  // write. A flush that is already running does not take these, so flush again after it.
  void adaptor
    .flush()
    .finally(() => adaptor.flush())
    .catch(() => {});
}

/**
 * Stores an id for every card line of the graded card's note that has none, and the same ids in the
 * note's open drafts, which would otherwise remove them on confirm. Returns the graded card's id.
 * The note can have changed since the queue was loaded, so the card is looked up again: undefined,
 * with nothing written, if it is gone.
 */
function assignDurableIds(item: QueueItem): string | undefined {
  const reviewed = reviewedIds();
  const parse = (title: string) => parseCards(item.source, fieldsOf(title), reviewed);
  const cards = keyedCards(parse(item.source));
  const matches = cards.map(([, card]) => card).filter((card) => card.id === item.card.id);
  const card = matches.find((match) => match.line === item.card.line) ?? matches[0];
  if (!card) return undefined;

  const lineIds = new Map([[card.line, newCardId()]]);
  const ids = new Map<string, string>();
  for (const [key, other] of cards) {
    if (other.durable) continue;
    if (!lineIds.has(other.line)) lineIds.set(other.line, pendingCardId());
    ids.set(key, lineIds.get(other.line)!);
  }
  const drafts = $tw.wiki
    .filterTiddlers("[has[draft.of]]")
    .filter((title) => fieldsOf(title)["draft.of"] === item.source);
  for (const title of [item.source, ...drafts]) {
    const tiddler = $tw.wiki.getTiddler(title)!;
    let fields = tiddler.fields;
    const marked = new Set<number>();
    // A marker does not move a line, so the cards parsed before the first one stay right.
    for (const [key, each] of keyedCards(parse(title))) {
      const id = ids.get(key);
      if (!id || each.durable || marked.has(each.line)) continue;
      fields = withCardId(fields, each, id);
      marked.add(each.line);
    }
    if (marked.size) $tw.wiki.addTiddler(new $tw.Tiddler(tiddler, fields));
  }
  return durableIdFor(card, lineIds.get(card.line)!);
}

/** True while the note still holds this card with the question that was shown. */
function stillInNote({ source, card }: QueueItem): boolean {
  return parseCards(source, fieldsOf(source), reviewedIds()).some(
    (each) => each.id === card.id && each.question === card.question,
  );
}

/** False when the card is no longer in its note, so nothing was saved. */
export function saveReview(item: QueueItem, grade: SrsGrade, now: Date): boolean {
  // A new card can have an id already, and still be edited away while it waits.
  if (item.card.durable && item.state.phase === "new" && !stillInNote(item)) return false;
  const cardId = item.card.durable ? item.cardId : assignDurableIds(item);
  if (!cardId) return false;
  const { state, entry } = gradeCard(item.state, grade, now);
  const stateFields = toStateFields(cardId, item.source, state);
  $tw.wiki.addTiddler(new $tw.Tiddler(stateFields));
  const title = logTitle(now);
  const text = appendLogEntry($tw.wiki.getTiddlerText(title, ""), { ...entry, cardId });
  $tw.wiki.addTiddler(new $tw.Tiddler($tw.wiki.getTiddler(title), { title, type: "text/plain", text }));
  saveNow([...(item.card.durable ? [] : [item.source]), stateFields.title!, title]);
  $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
  return true;
}
