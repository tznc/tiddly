/**
 * One flashcard with its grade buttons and keys. Takes all it shows as props and uses no `$tw`,
 * so the docs on tiddly.app show the same card as the wiki.
 */
import { useCallback, useEffect, useMemo, useState, type MouseEvent, type ReactElement } from "react";

import { Button } from "../components/ui/button";
import { Card, CardContent } from "../components/ui/card";
import { formatInterval } from "./deck";
import { isReviewKey } from "./review-keys";
import { gradeCard, type CardState, type SrsGrade } from "./srs-core";

const GRADES: { grade: SrsGrade; label: string; key: string }[] = [
  { grade: "again", label: "Again", key: "1" },
  { grade: "hard", label: "Hard", key: "2" },
  { grade: "good", label: "Good", key: "3" },
  { grade: "easy", label: "Easy", key: "4" },
];

export interface ReviewCardProps {
  question: string;
  answer: string;
  /** Turns a side's text into HTML each time it is drawn. Without it, the text is HTML. */
  toHtml?: (text: string) => string;
  /** Names the note the card comes from. */
  from: string;
  state: CardState;
  /** The time the intervals count from. Defaults to the time the card appears. */
  now?: Date;
  onGrade: (grade: SrsGrade) => void;
  /** Opens the card's note. Without it, `from` is plain text. */
  onOpenSource?: () => void;
  onClickCard?: (event: MouseEvent) => void;
}

export function ReviewCard(props: ReviewCardProps): ReactElement {
  const { question, answer, toHtml = (text) => text, from, state, now, onGrade, onOpenSource, onClickCard } = props;
  const [revealed, setRevealed] = useState(false);

  const previews = useMemo(() => {
    const at = now ?? new Date();
    return Object.fromEntries(
      GRADES.map(({ grade }) => [grade, formatInterval(at, gradeCard(state, grade, at, { fuzz: false }).state.due)]),
    ) as Record<SrsGrade, string>;
  }, [state, now]);

  const grade = useCallback(
    (value: SrsGrade) => {
      if (!revealed) return;
      setRevealed(false);
      onGrade(value);
    },
    [revealed, onGrade],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!isReviewKey(event)) return;
      if (event.key === " " && !revealed) {
        event.preventDefault();
        setRevealed(true);
      } else if (event.key === "o") {
        onOpenSource?.();
      } else {
        const match = GRADES.find((g) => g.key === event.key);
        if (match) grade(match.grade);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [revealed, grade, onOpenSource]);

  return (
    <>
      <Card>
        <CardContent className="flex flex-col gap-4 p-6" onClick={onClickCard}>
          <div className="tiddly-srs-question text-lg" dangerouslySetInnerHTML={{ __html: toHtml(question) }} />
          {revealed && (
            <>
              <hr className="border-border" />
              <div className="tiddly-srs-answer" dangerouslySetInnerHTML={{ __html: toHtml(answer) }} />
            </>
          )}
          {onOpenSource ? (
            <button
              type="button"
              className="self-start text-xs text-muted-foreground underline-offset-2 hover:underline"
              onClick={onOpenSource}
            >
              {from} (O)
            </button>
          ) : (
            <span className="text-xs text-muted-foreground">{from}</span>
          )}
        </CardContent>
      </Card>
      {revealed ? (
        <div className="grid grid-cols-4 gap-2">
          {GRADES.map(({ grade: value, label, key }) => (
            <Button key={value} onClick={() => grade(value)}>
              <span>{label}</span>
              <span className="ml-1 text-xs text-muted-foreground">
                {previews[value]} · {key}
              </span>
            </Button>
          ))}
        </div>
      ) : (
        <Button onClick={() => setRevealed(true)}>Show answer (Space)</Button>
      )}
    </>
  );
}
