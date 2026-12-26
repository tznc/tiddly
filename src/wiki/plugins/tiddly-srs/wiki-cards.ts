/** Reads cards and saves reviews through `$tw.wiki`. Shared by the review page and the sidebar badge. */
import { durableIdFor, newCardId, parseCards, withCardId } from "./cards";
import {
  buildQueue,
  DECK_TAG,
  deckSourceTitles,
  deckTitleForName,
  parseDeck,
  SELECTED_DECK_STATE,
  type Deck,
  type QueueItem,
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

/** The cards due now, from every note or from a deck's filter. Also used for the sidebar badge. */
export function loadDueCards(now = new Date(), filter?: string): QueueItem[] {
  const sources = sourceTitles(filter).map((title) => ({ title, fields: fieldsOf(title) }));
  const states = $tw.wiki.filterTiddlers(`[prefix[${SRS_STATE_PREFIX}]]`).map(fieldsOf);
  return buildQueue(sources, states, now, { newLimit: newCardsLeftToday(now) });
}

/** How many cards and notes a filter would put in a deck (for the new-deck form). */
export function countDeckCards(filter: string): { cards: number; notes: number } {
  const titles = sourceTitles(filter);
  const withCards = titles.map((title) => parseCards(title, fieldsOf(title)).length).filter(Boolean);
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
 * Stores a new durable id in the card's source tiddler and returns it. The note can have changed since
 * the queue was loaded, so the card is looked up again: undefined, with nothing written, if it is gone.
 */
function assignDurableId(item: QueueItem): string | undefined {
  const source = $tw.wiki.getTiddler(item.source);
  if (!source) return undefined;
  const matches = parseCards(item.source, source.fields).filter((card) => card.id === item.card.id);
  const card = matches.find((match) => match.line === item.card.line) ?? matches[0];
  if (!card) return undefined;
  const id = newCardId();
  $tw.wiki.addTiddler(new $tw.Tiddler(source, withCardId(source.fields, card, id)));
  return durableIdFor(card, id);
}

/** False when the card is no longer in its note, so nothing was saved. */
export function saveReview(item: QueueItem, grade: SrsGrade, now: Date): boolean {
  const cardId = item.card.durable ? item.cardId : assignDurableId(item);
  if (!cardId) return false;
  const { state, entry } = gradeCard(item.state, grade, now);
  $tw.wiki.addTiddler(new $tw.Tiddler(toStateFields(cardId, item.source, state)));
  const title = logTitle(now);
  const text = appendLogEntry($tw.wiki.getTiddlerText(title, ""), { ...entry, cardId });
  $tw.wiki.addTiddler(new $tw.Tiddler($tw.wiki.getTiddler(title), { title, type: "text/plain", text }));
  $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
  return true;
}
