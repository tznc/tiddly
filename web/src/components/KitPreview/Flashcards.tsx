import { useState } from "react";
import { formatInterval } from "@tiddly/srs/deck";
import { ReviewCard } from "@tiddly/srs/review-card";
import { type CardState, gradeCard, newCardState, type SrsGrade } from "@tiddly/srs/srs-core";
import styles from "@tiddly/srs-styles";
import type { FlashcardsProps } from "@site/src/components/FlashcardExample";

// A .tid file's header ends at the first blank line.
const css = styles.slice(styles.indexOf("\n\n"));

/** The Flashcards plugin's own card and scheduler, without a wiki. Each grade moves that card's
 * clock to its next due date, so the card can return at once with its next intervals. */
export default function Flashcards({ from, cards }: FlashcardsProps) {
  const [now] = useState(() => new Date());
  const [states, setStates] = useState<CardState[]>(() => cards.map(() => newCardState(now)));
  const [index, setIndex] = useState(0);
  const [last, setLast] = useState("");
  const state = states[index]!;

  const grade = (value: SrsGrade) => {
    const next = gradeCard(state, value, state.due, { fuzz: false }).state;
    setStates(states.map((each, i) => (i === index ? next : each)));
    setLast(
      `You chose ${value[0]!.toUpperCase()}${value.slice(1)}. Next review in ${formatInterval(state.due, next.due)}.`,
    );
    setIndex((index + 1) % cards.length);
  };

  return (
    <div className="flex flex-col gap-3">
      <style>{css}</style>
      <ReviewCard {...cards[index]!} from={from} state={state} now={state.due} onGrade={grade} />
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {last || "New card"}
      </p>
    </div>
  );
}
