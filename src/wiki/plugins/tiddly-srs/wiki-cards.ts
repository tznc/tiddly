/** Reads cards and saves reviews through `$tw.wiki`. Shared by the review page and the sidebar badge. */
import { buildQueue, type QueueItem } from "./deck";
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
  };
  rootWidget: { dispatchEvent: (event: Record<string, unknown>) => void };
};

export const NEW_CARDS_PER_DAY = 20;

export const fieldsOf = (title: string) => $tw.wiki.getTiddler(title)?.fields ?? {};

function newCardsLeftToday(now: Date): number {
  const seen = parseLog($tw.wiki.getTiddlerText(logTitle(now), "")).filter((e) => e.phaseBefore === "new").length;
  return Math.max(0, NEW_CARDS_PER_DAY - seen);
}

/** The cards due now, read from the wiki. Also used for the sidebar badge. */
export function loadDueCards(now = new Date()): QueueItem[] {
  const sources = $tw.wiki
    .filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]]")
    .map((title) => ({ title, fields: fieldsOf(title) }));
  const states = $tw.wiki.filterTiddlers(`[prefix[${SRS_STATE_PREFIX}]]`).map(fieldsOf);
  return buildQueue(sources, states, now, { newLimit: newCardsLeftToday(now) });
}

export function saveReview(item: QueueItem, grade: SrsGrade, now: Date): void {
  const { state, entry } = gradeCard(item.state, grade, now);
  $tw.wiki.addTiddler(new $tw.Tiddler(toStateFields(item.cardId, item.source, state)));
  const title = logTitle(now);
  const text = appendLogEntry($tw.wiki.getTiddlerText(title, ""), { ...entry, cardId: item.cardId });
  $tw.wiki.addTiddler(new $tw.Tiddler($tw.wiki.getTiddler(title), { title, type: "text/plain", text }));
  $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
}

