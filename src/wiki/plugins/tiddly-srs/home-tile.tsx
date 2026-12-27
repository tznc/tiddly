import type { ReactElement } from "react";

import { listDecks, loadDueCards, selectDeck } from "./wiki-cards";

/** Home grid tile: how many cards are due, per deck, and a button into the Review view when any are. */
export function SrsHomeTile({ startReview }: { startReview: () => void }): ReactElement {
  const now = new Date();
  const due = loadDueCards(now).length;
  const decks = listDecks().map((deck) => ({ name: deck.name, due: loadDueCards(now, deck.filter).length }));
  const review = () => {
    // The tile counts every due card, so the review starts on "All cards".
    selectDeck("");
    startReview();
  };
  return (
    <div>
      <p className="tiddly-tile-text">{due > 0 ? `${due} due` : "All caught up"}</p>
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
          <button type="button" className="tiddly-tile-action" onClick={review}>
            Start review
          </button>
        </div>
      )}
    </div>
  );
}
