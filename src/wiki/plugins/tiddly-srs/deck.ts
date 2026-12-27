/** Joins the cards found in tiddlers with their saved state into a review queue. Pure. */
import { parseCards, reviewedLineIds, type ParsedCard } from "./cards";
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
  const reviewed = reviewedLineIds(saved.keys());
  for (const { title, fields } of tiddlers) {
    for (const card of parseCards(title, fields, reviewed)) {
      items.push({ cardId: card.id, source: title, card, state: saved.get(card.id) ?? newCardState(now) });
    }
  }
  // After one cloze card of a line, the line's others wait a day: each question shows their answers.
  // Filtered before dueQueue, so that a card held back does not use up the new-card limit.
  const today = now.toDateString();
  const doneToday = ({ state }: QueueItem) => state.lastReview?.toDateString() === today;
  const lineOf = ({ source, card }: QueueItem) => `${source}\n${card.line}`;
  const cloze = items.filter((item) => item.card.kind === "cloze");
  const started = new Set(cloze.filter(doneToday).map(lineOf));
  const held = new Set(cloze.filter((item) => !doneToday(item) && started.has(lineOf(item))));
  return dueQueue(
    items.filter((item) => !held.has(item)),
    now,
    options,
  );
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
