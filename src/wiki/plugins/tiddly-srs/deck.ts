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
    for (const card of parseCards(title, fields)) {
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
