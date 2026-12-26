import { useCallback, useState, type ReactElement } from "react";

import { pendingLines } from "./deck";
import { useRecheck } from "./use-recheck";
import { listDecks, loadDueCards, loadReview, NEW_CARDS_PER_DAY, selectDeck } from "./wiki-cards";

/** Home grid tile: how many cards are due, per deck, and a button into the Review view when any are. */
export function SrsHomeTile({ startReview }: { startReview: () => void }): ReactElement {
  const [, setTick] = useState(0);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  const now = new Date();
  const review = loadReview(now);
  const due = review.queue.length;
  useRecheck(review, reload);
  const pending = due > 0 ? [] : pendingLines(review, now, NEW_CARDS_PER_DAY);
  const decks = listDecks().map((deck) => ({ name: deck.name, due: loadDueCards(now, deck.filter).length }));
  const start = () => {
    // The tile counts every due card, so the review starts on "All cards".
    selectDeck("");
    startReview();
  };
  return (
    <div>
      <p className="tiddly-tile-text">{due > 0 ? `${due} due` : pending.join(" ") || "All caught up"}</p>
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
      {due > 0 && (
        <div className="tiddly-tile-actions">
          <button type="button" className="tiddly-tile-action" onClick={start}>
            Start review
          </button>
        </div>
      )}
    </div>
  );
}
