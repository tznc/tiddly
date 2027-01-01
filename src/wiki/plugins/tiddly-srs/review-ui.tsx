import { useCallback, useEffect, useState, type MouseEvent, type ReactElement } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Card, CardContent } from "../components/ui/card";
import { ANKI_DECK_PREFIX, AnkiReviewSession, useAnkiDecks } from "./anki-review";
import { pendingLines, SELECTED_DECK_STATE } from "./deck";
import type { SrsGrade } from "./srs-core";
import { DeckBar } from "./deck-bar";
import { ReviewCard } from "./review-card";
import { inOtherNote, watchPresses } from "./review-keys";
import { useRecheck } from "./use-recheck";
import {
  countDeckCards,
  fieldsOf,
  listDecks,
  loadReview,
  NEW_CARDS_PER_DAY,
  saveReview,
  selectDeck,
  selectedDeckTitle,
} from "./wiki-cards";

declare const window: Window & typeof globalThis & { __TW_TAURI_BRIDGE__?: { open_url?: (url: string) => void } };

declare const $tw: {
  wiki: {
    addEventListener(type: "change", listener: (changes: Record<string, unknown>) => void): void;
    removeEventListener(type: "change", listener: (changes: Record<string, unknown>) => void): void;
    filterTiddlers(filter: string): string[];
    renderText(outputType: string, textType: string, text: string, options: { variables: object }): string;
  };
  utils: { htmlEncode(text: string): string };
};

function renderCardText(source: string, text: string): string {
  const type = String(fieldsOf(source).type || "text/vnd.tiddlywiki");
  try {
    return $tw.wiki.renderText("text/html", type, text, { variables: { currentTiddler: source } });
  } catch (error) {
    // A widget that throws here would empty the whole Review page.
    console.error(error);
    return $tw.utils.htmlEncode(text);
  }
}

// A card is plain HTML: a followed link would load its page in place of the whole app.
function openCardLink(event: MouseEvent) {
  const link = (event.target as Element).closest("a, area");
  const href = link?.getAttribute("href") ?? link?.getAttribute("xlink:href");
  if (href == null || href.startsWith("#")) return;
  event.preventDefault();
  if (/^\s*(https?|mailto):/i.test(href)) {
    window.__TW_TAURI_BRIDGE__?.open_url?.(href.trim());
  }
}

// A button clicked with the mouse would keep the focus, and Space would press it again instead of revealing.
function blurClickedButton(event: globalThis.MouseEvent) {
  const button = event.detail > 0 ? (event.target as Element).closest("button") : null;
  if (button && !inOtherNote(button)) button.blur();
}

/** Focuses the note that O opened once it has rendered, so the review keys leave it alone. */
function focusOpenedNote(title: string, tries = 20) {
  const note = [...document.querySelectorAll<HTMLElement>(".tc-tiddler-frame")].find(
    (frame) => frame.dataset.tiddlerTitle === title,
  );
  if (!note) {
    if (tries > 0) setTimeout(() => focusOpenedNote(title, tries - 1), 50);
    return;
  }
  note.tabIndex = -1;
  note.style.outline = "none";
  note.focus({ preventScroll: true });
}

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
  // The button that opened this page keeps the focus, and Space would press it instead of revealing.
  useEffect(() => {
    const opener = document.activeElement;
    if (opener instanceof HTMLButtonElement && !opener.closest(".tc-tiddler-frame")) opener.blur();
    // On the document, because the sidebar's "Review" button is outside this page.
    document.addEventListener("click", blurClickedButton);
    return () => document.removeEventListener("click", blurClickedButton);
  }, []);
  // Home's "Start review" changes the deck while this page can already be open.
  useEffect(() => {
    const follow = (changes: Record<string, unknown>) => {
      if (changes[SELECTED_DECK_STATE]) setDeckTitle(selectedDeckTitle());
    };
    $tw.wiki.addEventListener("change", follow);
    return () => $tw.wiki.removeEventListener("change", follow);
  }, []);
  useEffect(watchPresses, []);
  return (
    <div className="flex flex-col gap-3">
      <DeckBar
        decks={decks}
        ankiDecks={ankiDecks}
        selected={ankiDeck ? deckTitle : (deck?.title ?? "")}
        onSelect={choose}
        onSaved={(saved) => {
          setDecks(listDecks());
          choose(saved.title);
        }}
        onDeleted={() => {
          setDecks(listDecks());
          choose("");
        }}
      />
      {ankiDeck ? (
        <AnkiReviewSession key={deckTitle} deck={ankiDeck} onAnswered={reloadAnkiDecks} />
      ) : (
        // A changed filter or an Anki import starts a new queue.
        <ReviewSession key={`${deck?.title}\n${deck?.filter}\n${anki}`} filter={deck?.filter} navigate={navigate} />
      )}
    </div>
  );
}

function ReviewSession({ navigate, filter }: { navigate: (title: string) => void; filter?: string }): ReactElement {
  const [review, setReview] = useState(() => loadReview(new Date(), filter));
  const [reviewed, setReviewed] = useState(0);
  const { queue } = review;
  const current = queue[0];
  const reload = useCallback(() => setReview(loadReview(new Date(), filter)), [filter]);
  // Not while a card is on screen: a reload could swap it for another one.
  useRecheck(current ? null : review, reload);

  const grade = useCallback(
    (value: SrsGrade) => {
      if (!current) return;
      if (saveReview(current, value, new Date())) setReviewed((n) => n + 1);
      reload();
    },
    [current, reload],
  );

  const source = current?.source;
  const openSource = useCallback(() => {
    if (!source) return;
    navigate(source);
    focusOpenedNote(source);
  }, [navigate, source]);

  if (!current) {
    const pending = pendingLines(review, new Date(), NEW_CARDS_PER_DAY);
    return (
      <Card className="tiddly-srs-done">
        <CardContent className="flex flex-col items-start gap-3 p-6">
          <p className="text-base font-medium">{pending.length ? "Done for now" : "All caught up"}</p>
          {pending.map((line) => (
            <p key={line} className="text-sm">
              {line}
            </p>
          ))}
          <p className="text-sm text-muted-foreground">
            {reviewed > 0 ? `You reviewed ${reviewed} card${reviewed === 1 ? "" : "s"}. ` : ""}
            Add cards to any note with a <code>question :: answer</code> line.
          </p>
          <Button onClick={reload}>Check again</Button>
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
      <ReviewCard
        question={current.card.question}
        answer={current.card.answer}
        toHtml={(text) => renderCardText(current.source, text)}
        // An outline line's title holds the answer.
        from={current.card.kind === "outline" ? "From an outline line" : `From ${current.source}`}
        state={current.state}
        onGrade={grade}
        onOpenSource={openSource}
        onClickCard={openCardLink}
      />
    </div>
  );
}
