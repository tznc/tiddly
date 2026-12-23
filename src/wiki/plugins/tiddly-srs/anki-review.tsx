import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";

import type { AnkiCard, AnkiDeck, AnkiRating, TauriBridge } from "../../bridge";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent } from "../components/ui/card";
import { cardDocument, inlineMedia, mediaNames } from "./anki-html";

type AnkiBridge = Pick<
  TauriBridge,
  "anki_status" | "anki_decks" | "anki_due_cards" | "anki_card" | "anki_answer" | "anki_media"
>;

declare const window: Window & typeof globalThis & { __TW_TAURI_BRIDGE__?: Partial<AnkiBridge> };

/** Deck selection key prefix for an Anki deck, next to tiddly filter deck titles. */
export const ANKI_DECK_PREFIX = "anki:";

function bridge(): AnkiBridge | null {
  const candidate = window.__TW_TAURI_BRIDGE__;
  return candidate?.anki_status ? (candidate as AnkiBridge) : null;
}

const GRADES: { rating: AnkiRating; label: string; key: string }[] = [
  { rating: "again", label: "Again", key: "1" },
  { rating: "hard", label: "Hard", key: "2" },
  { rating: "good", label: "Good", key: "3" },
  { rating: "easy", label: "Easy", key: "4" },
];

/** Anki's decks while Anki runs with AnkiConnect (an empty list otherwise), and a reload. */
export function useAnkiDecks(): [AnkiDeck[], () => void] {
  const [decks, setDecks] = useState<AnkiDeck[]>([]);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const api = bridge();
    if (!api) return;
    let live = true;
    void api
      .anki_status()
      .then((status) => (status.connected ? api.anki_decks() : []))
      .then((list) => live && setDecks(list))
      .catch(() => live && setDecks([]));
    return () => {
      live = false;
    };
  }, [version]);
  return [decks, useCallback(() => setVersion((n) => n + 1), [])];
}

async function withMedia(api: AnkiBridge, card: AnkiCard): Promise<AnkiCard> {
  const names = mediaNames(card.questionHtml + card.answerHtml);
  const urls = Object.fromEntries(
    await Promise.all(names.map(async (name) => [name, await api.anki_media(name).catch(() => "")] as const)),
  );
  return {
    ...card,
    questionHtml: inlineMedia(card.questionHtml, urls),
    answerHtml: inlineMedia(card.answerHtml, urls),
  };
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

/** Reviews an Anki deck in place: Anki schedules each answer and keeps the history. */
export function AnkiReviewSession({ deck, onAnswered }: { deck: string; onAnswered: () => void }): ReactElement {
  const [queue, setQueue] = useState<string[] | null>(null);
  const [card, setCard] = useState<AnkiCard | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [reviewed, setReviewed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const shownAt = useRef(Date.now());

  const load = useCallback(() => {
    const api = bridge();
    if (!api) return;
    setError(null);
    api.anki_due_cards(deck).then(setQueue, (reason: unknown) => setError(String(reason)));
  }, [deck]);

  useEffect(load, [load]);

  const currentId = queue?.[0];
  useEffect(() => {
    const api = bridge();
    setCard(null);
    setRevealed(false);
    if (!api || !currentId) return;
    let live = true;
    api
      .anki_card(currentId)
      .then((loaded) => withMedia(api, loaded))
      .then((loaded) => {
        if (!live) return;
        shownAt.current = Date.now();
        setCard(loaded);
      })
      .catch((reason: unknown) => live && setError(String(reason)));
    return () => {
      live = false;
    };
  }, [currentId]);

  const answer = useCallback(
    (rating: AnkiRating) => {
      const api = bridge();
      if (!api || !card || !revealed) return;
      api.anki_answer(card.id, rating, card.stateToken, Date.now() - shownAt.current).then(
        () => {
          setReviewed((n) => n + 1);
          setQueue((ids) => ids?.slice(1) ?? null);
          onAnswered();
        },
        (reason: unknown) => setError(String(reason)),
      );
    },
    [card, revealed, onAnswered],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!card || isTyping(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === " " && !revealed) {
        event.preventDefault();
        setRevealed(true);
      } else {
        const match = GRADES.find((g) => g.key === event.key);
        if (match) answer(match.rating);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [card, revealed, answer]);

  if (error) {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 p-6">
          <p className="text-base font-medium">Anki is unavailable</p>
          <p className="text-sm text-muted-foreground">{error}</p>
          <Button onClick={load}>Try again</Button>
        </CardContent>
      </Card>
    );
  }

  if (queue && queue.length === 0) {
    return (
      <Card className="tiddly-srs-done">
        <CardContent className="flex flex-col items-start gap-3 p-6">
          <p className="text-base font-medium">All caught up</p>
          <p className="text-sm text-muted-foreground">
            {reviewed > 0 ? `You reviewed ${reviewed} card${reviewed === 1 ? "" : "s"} in Anki. ` : ""}
            Nothing in {deck} is due.
          </p>
          <Button onClick={load}>Check again</Button>
        </CardContent>
      </Card>
    );
  }

  const labels = Object.fromEntries(card?.answers.map((a) => [a.rating, a.label]) ?? []);
  return (
    <div className="tiddly-srs-review flex flex-col gap-3">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Badge>{queue?.length ?? 0} due</Badge>
        <span>Scheduled by Anki</span>
        {reviewed > 0 && <span>· {reviewed} reviewed</span>}
      </div>
      <Card>
        <CardContent className="p-2">
          {card ? (
            <iframe
              className="tiddly-srs-anki-card h-64 w-full border-0"
              aria-label={revealed ? "Anki card answer" : "Anki card question"}
              sandbox=""
              srcDoc={cardDocument(revealed ? card.answerHtml : card.questionHtml, card.css)}
            />
          ) : (
            <p className="p-4 text-sm text-muted-foreground">Loading card…</p>
          )}
        </CardContent>
      </Card>
      {revealed ? (
        <div className="grid grid-cols-4 gap-2">
          {GRADES.filter(({ rating }) => labels[rating]).map(({ rating, label, key }) => (
            <Button key={rating} onClick={() => answer(rating)}>
              <span>{label}</span>
              <span className="ml-1 text-xs text-muted-foreground">
                {labels[rating]} · {key}
              </span>
            </Button>
          ))}
        </div>
      ) : (
        <Button disabled={!card} onClick={() => setRevealed(true)}>
          Show answer (Space)
        </Button>
      )}
    </div>
  );
}
