import { useCallback, useEffect, useMemo, useState, type ReactElement } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent } from "../components/ui/card";
import { ANKI_DECK_PREFIX, AnkiReviewSession, useAnkiDecks } from "./anki-review";
import { formatInterval, type QueueItem } from "./deck";
import { gradeCard, type SrsGrade } from "./srs-core";
import { DeckBar } from "./deck-bar";
import {
  countDeckCards,
  fieldsOf,
  listDecks,
  loadDueCards,
  saveReview,
  selectDeck,
  selectedDeckTitle,
} from "./wiki-cards";

declare const $tw: {
  wiki: {
    addEventListener(type: "change", listener: () => void): void;
    removeEventListener(type: "change", listener: () => void): void;
    filterTiddlers(filter: string): string[];
    renderText(outputType: string, textType: string, text: string): string;
  };
  utils: { htmlEncode(text: string): string };
};

const GRADES: { grade: SrsGrade; label: string; key: string }[] = [
  { grade: "again", label: "Again", key: "1" },
  { grade: "hard", label: "Hard", key: "2" },
  { grade: "good", label: "Good", key: "3" },
  { grade: "easy", label: "Easy", key: "4" },
];

function renderCardText(source: string, text: string): string {
  const type = String(fieldsOf(source).type || "text/vnd.tiddlywiki");
  try {
    return $tw.wiki.renderText("text/html", type, text);
  } catch (error) {
    // A widget that throws here would empty the whole Review page.
    console.error(error);
    return $tw.utils.htmlEncode(text);
  }
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

// What an Anki import changes: the cards, and the hash of a note's imported text. A grade or an
// ordinary edit changes neither.
const ankiVersion = () => {
  const hashes = $tw.wiki.filterTiddlers("[has[anki-note-id]!has[draft.of]get[anki-text-hash]sort[]]");
  return `${countDeckCards("[has[anki-note-id]]").cards} ${hashes.join()}`;
};

export function ReviewPage({ navigate }: { navigate: (title: string) => void }): ReactElement {
  const [decks, setDecks] = useState(() => listDecks());
  const [deckTitle, setDeckTitle] = useState(() => selectedDeckTitle());
  const [ankiDecks, reloadAnkiDecks] = useAnkiDecks();
  const ankiDeck = deckTitle.startsWith(ANKI_DECK_PREFIX) ? deckTitle.slice(ANKI_DECK_PREFIX.length) : null;
  const deck = decks.find((d) => d.title === deckTitle);
  // An Anki import can finish while this view is open: load its cards.
  const [anki, setAnki] = useState(ankiVersion);
  useEffect(() => {
    const onChange = () => setAnki(ankiVersion());
    $tw.wiki.addEventListener("change", onChange);
    return () => $tw.wiki.removeEventListener("change", onChange);
  }, []);
  const choose = (title: string) => {
    selectDeck(title);
    setDeckTitle(title);
  };
  return (
    <div className="flex flex-col gap-3">
      <DeckBar
        decks={decks}
        ankiDecks={ankiDecks}
        selected={ankiDeck ? deckTitle : (deck?.title ?? "")}
        onSelect={choose}
        onCreated={(created) => {
          setDecks(listDecks());
          choose(created.title);
        }}
      />
      {ankiDeck ? (
        <AnkiReviewSession key={deckTitle} deck={ankiDeck} onAnswered={reloadAnkiDecks} />
      ) : (
        <ReviewSession key={`${deck?.title ?? ""} ${anki}`} filter={deck?.filter} navigate={navigate} />
      )}
    </div>
  );
}

function ReviewSession({ navigate, filter }: { navigate: (title: string) => void; filter?: string }): ReactElement {
  const [queue, setQueue] = useState<QueueItem[]>(() => loadDueCards(new Date(), filter));
  const [revealed, setRevealed] = useState(false);
  const [reviewed, setReviewed] = useState(0);
  const current = queue[0];

  const previews = useMemo(() => {
    if (!current) return {} as Record<SrsGrade, string>;
    const now = new Date();
    return Object.fromEntries(
      GRADES.map(({ grade }) => [
        grade,
        formatInterval(now, gradeCard(current.state, grade, now, { fuzz: false }).state.due),
      ]),
    ) as Record<SrsGrade, string>;
  }, [current]);

  const grade = useCallback(
    (value: SrsGrade) => {
      if (!current || !revealed) return;
      if (saveReview(current, value, new Date())) setReviewed((n) => n + 1);
      setRevealed(false);
      setQueue(loadDueCards(new Date(), filter));
    },
    [current, revealed, filter],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!current || isTyping(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === " " && !revealed) {
        event.preventDefault();
        setRevealed(true);
      } else if (event.key === "o") {
        navigate(current.source);
      } else {
        const match = GRADES.find((g) => g.key === event.key);
        if (match) grade(match.grade);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, revealed, grade, navigate]);

  if (!current) {
    return (
      <Card className="tiddly-srs-done">
        <CardContent className="flex flex-col items-start gap-3 p-6">
          <p className="text-base font-medium">All caught up</p>
          <p className="text-sm text-muted-foreground">
            {reviewed > 0 ? `You reviewed ${reviewed} card${reviewed === 1 ? "" : "s"}. ` : ""}
            Add cards to any note with a <code>question :: answer</code> line.
          </p>
          <Button onClick={() => setQueue(loadDueCards(new Date(), filter))}>Check again</Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="tiddly-srs-review flex flex-col gap-3">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Badge>{queue.length} due</Badge>
        {reviewed > 0 && <span>{reviewed} reviewed</span>}
      </div>
      <Card>
        <CardContent className="flex flex-col gap-4 p-6">
          <div
            className="tiddly-srs-question text-lg"
            dangerouslySetInnerHTML={{ __html: renderCardText(current.source, current.card.question) }}
          />
          {revealed && (
            <>
              <hr className="border-border" />
              <div
                className="tiddly-srs-answer"
                dangerouslySetInnerHTML={{ __html: renderCardText(current.source, current.card.answer) }}
              />
            </>
          )}
          <button
            type="button"
            className="self-start text-xs text-muted-foreground underline-offset-2 hover:underline"
            onClick={() => navigate(current.source)}
          >
            From {current.source} (O)
          </button>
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
    </div>
  );
}
