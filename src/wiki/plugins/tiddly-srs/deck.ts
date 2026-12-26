/** Joins the cards found in tiddlers with their saved state into a review queue. Pure. */
import { parseCards, type ParsedCard } from "./cards";
import { dueQueue, fromStateFields, newCardState, type CardState } from "./srs-core";

export interface QueueItem {
  cardId: string;
  source: string;
  card: ParsedCard;
  state: CardState;
}

export interface SourceTiddler {
  title: string;
  fields: Record<string, unknown>;
}

// TiddlyWiki replaces a tiddler's fields when it changes, so the same object holds the same cards.
const parsed = new WeakMap<object, ParsedCard[]>();

/** `parseCards`, run once for each version of a tiddler. */
export function cardsIn(title: string, fields: Record<string, unknown>): ParsedCard[] {
  let cards = parsed.get(fields);
  if (!cards) parsed.set(fields, (cards = parseCards(title, fields)));
  return cards;
}

export function buildQueue(
  tiddlers: SourceTiddler[],
  stateFields: Record<string, unknown>[],
  now: Date,
  options: { newLimit?: number } = {},
): QueueItem[] {
  const saved = new Map<string, CardState>();
  for (const fields of stateFields) {
    const stored = fromStateFields(fields);
    if (stored) saved.set(stored.cardId, stored.state);
  }
  const items: QueueItem[] = [];
  for (const { title, fields } of tiddlers) {
    for (const card of cardsIn(title, fields)) {
      items.push({ cardId: card.id, source: title, card, state: saved.get(card.id) ?? newCardState(now) });
    }
  }
  return dueQueue(items, now, options);
}

/** Short label for the time from `from` to `to`, as shown on grade buttons. */
export function formatInterval(from: Date, to: Date): string {
  const minutes = (to.getTime() - from.getTime()) / 60_000;
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${Math.round(minutes)}m`;
  const hours = minutes / 60;
  if (hours < 24) return `${Math.round(hours)}h`;
  const days = hours / 24;
  if (days < 30) return `${Math.round(days)}d`;
  if (days < 365) return `${Math.round(days / 30)}mo`;
  return `${(days / 365).toFixed(1)}y`;
}

export const DECK_TAG = "$:/tags/tiddly-srs/Deck" as const;
export const DECK_PREFIX = "$:/plugins/tiddly-srs/decks/" as const;
export const SELECTED_DECK_STATE = "$:/state/tiddly-srs/deck" as const;

export interface Deck {
  title: string;
  name: string;
  /** TiddlyWiki filter selecting the notes whose cards belong to the deck. */
  filter: string;
}

export function parseDeck(title: string, fields: Record<string, unknown>): Deck | null {
  const name = typeof fields.caption === "string" ? fields.caption.trim() : "";
  const filter = typeof fields.filter === "string" ? fields.filter.trim() : "";
  return name && filter ? { title, name, filter } : null;
}

export function deckTitleForName(name: string, existing: Iterable<string>): string {
  const taken = new Set(existing);
  const slug =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "deck";
  let title = `${DECK_PREFIX}${slug}`;
  for (let n = 2; taken.has(title); n += 1) title = `${DECK_PREFIX}${slug}-${n}`;
  return title;
}

/** Cards only come from user notes, so system tiddlers a filter returns are dropped. */
export function deckSourceTitles(titles: string[]): string[] {
  return titles.filter((title) => !title.startsWith("$:/"));
}
