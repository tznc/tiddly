import { useCallback, useState, type ReactElement } from "react";

import { ANKI_DECK_PREFIX, useAnkiDecks } from "./anki-review";
import { pendingLines } from "./deck";
import { useRecheck } from "./use-recheck";
import {
  listDecks,
  loadDueCards,
  loadReview,
  NEW_CARDS_PER_DAY,
  selectDeck,
  selectedDeckTitle,
} from "./wiki-cards";

/** Home grid tile: how many cards are due, per deck, and a button into the Review view when any are,
 * here or in Anki. */
export function SrsHomeTile({ startReview }: { startReview: () => void }): ReactElement {
  const [, setTick] = useState(0);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  const [ankiDecks] = useAnkiDecks();
  const now = new Date();
  const review = loadReview(now);
  const due = review.queue.length;
  useRecheck(review, reload);
  const pending = due > 0 ? [] : pendingLines(review, now, NEW_CARDS_PER_DAY);
  const decks = listDecks().map((deck) => ({ name: deck.name, due: loadDueCards(now, deck.filter).length }));
  // A deck's counts include its subdecks, so only top-level decks are added up.
  const ankiDue = ankiDecks
    .filter((deck) => !ankiDecks.some((parent) => deck.name.startsWith(`${parent.name}::`)))
    .map((deck) => ({ name: deck.name, due: deck.new + deck.learning + deck.review }))
    .filter((deck) => deck.due > 0);
  const ankiTotal = ankiDue.reduce((sum, deck) => sum + deck.due, 0);
  // The Review page opens the deck chosen last, which must not hide the cards counted here.
  const start = () => {
    const chosen = selectedDeckTitle();
    if (due > 0) {
      selectDeck("");
    } else if (!ankiDue.some((deck) => ANKI_DECK_PREFIX + deck.name === chosen)) {
      selectDeck(ANKI_DECK_PREFIX + ankiDue[0]!.name);
    }
    startReview();
  };
  return (
    <div>
      <p className="tiddly-tile-text">
        {due > 0 ? `${due} due` : ankiTotal > 0 ? `${ankiTotal} due in Anki` : pending.join(" ") || "All caught up"}
      </p>
      {decks.length > 0 && (
        <ul className="tiddly-tile-list">
          {decks.map((deck) => (
            <li key={deck.name} className="flex justify-between py-1">
              <span>{deck.name}</span>
              <span className="tabular-nums text-muted-foreground">{deck.due}</span>
            </li>
          ))}
        </ul>
      )}
      {(due > 0 || ankiTotal > 0) && (
        <div className="tiddly-tile-actions">
          <button type="button" className="tiddly-tile-action" onClick={start}>
            Start review
          </button>
        </div>
      )}
    </div>
  );
}
