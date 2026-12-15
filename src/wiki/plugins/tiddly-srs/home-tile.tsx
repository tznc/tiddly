import type { ReactElement } from "react";

import { Button } from "../components/ui/button";
import { listDecks, loadDueCards } from "./wiki-cards";

/** Home grid tile: how many cards are due, per deck, and a button into the Review view. */
export function SrsHomeTile({ startReview }: { startReview: () => void }): ReactElement {
  const now = new Date();
  const due = loadDueCards(now).length;
  const decks = listDecks().map((deck) => ({ name: deck.name, due: loadDueCards(now, deck.filter).length }));
  return (
    <div className="flex flex-col gap-2">
      <h2 className="m-0 text-sm font-medium">Flashcards</h2>
      <p className="m-0 text-2xl font-semibold">{due > 0 ? `${due} due` : "All caught up"}</p>
      {decks.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-xs text-muted-foreground">
          {decks.map((deck) => (
            <li key={deck.name} className="flex justify-between">
              <span>{deck.name}</span>
              <span>{deck.due}</span>
            </li>
          ))}
        </ul>
      )}
      <Button className="self-start" onClick={startReview}>
        Start review
      </Button>
    </div>
  );
}
