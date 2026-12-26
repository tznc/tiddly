import { useMemo, useState, type ReactElement } from "react";

import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { cn } from "../lib/utils";
import type { AnkiDeck, TauriBridge } from "../../bridge";
import { ANKI_DECK_PREFIX } from "./anki-review";
import type { Deck } from "./deck";
import { countDeckCards, loadDueCards, saveDeck } from "./wiki-cards";

declare const window: Window & typeof globalThis & { __TW_TAURI_BRIDGE__?: Partial<TauriBridge> };

interface DeckBarProps {
  decks: Deck[];
  /** Decks in Anki, reviewed through AnkiConnect. */
  ankiDecks: AnkiDeck[];
  /** Selected deck title, or `anki:` + an Anki deck name; "" for all cards. */
  selected: string;
  onSelect: (title: string) => void;
  onCreated: (deck: Deck) => void;
}

function DeckChip({
  label,
  due,
  active,
  onClick,
}: {
  label: string;
  due: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      variant="ghost"
      aria-pressed={active}
      className={cn(
        "h-8 rounded-full border border-border px-3 py-1 text-xs",
        active && "border-foreground bg-accent font-medium",
      )}
      onClick={onClick}
    >
      {label}
      <span className="text-muted-foreground">{due}</span>
    </Button>
  );
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function NewDeckDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (deck: Deck) => void;
}) {
  const [name, setName] = useState("");
  const [filter, setFilter] = useState("");
  const counts = useMemo(() => (filter.trim() ? countDeckCards(filter) : null), [filter]);
  const canSave = Boolean(name.trim() && filter.trim());
  const save = () => {
    if (!canSave) return;
    onCreated(saveDeck(name, filter));
    setName("");
    setFilter("");
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New deck</DialogTitle>
          <DialogDescription>
            A deck is a filter: it reviews the cards in every note the filter returns.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3 pt-2"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <label className="flex flex-col gap-1 text-sm">
            Deck name
            <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Spanish" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Filter
            <Input
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="[tag[Spanish]]"
              className="font-mono"
            />
          </label>
          {counts && (
            <p className="text-xs text-muted-foreground">
              Matches {plural(counts.cards, "card")} in {plural(counts.notes, "note")}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canSave}>
              Save deck
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function DeckBar({ decks, ankiDecks, selected, onSelect, onCreated }: DeckBarProps): ReactElement {
  const [creating, setCreating] = useState(false);
  const now = new Date();
  const importAnki = window.__TW_TAURI_BRIDGE__?.import_anki_deck;
  return (
    <div className="tiddly-srs-decks flex flex-wrap items-center gap-2">
      <DeckChip
        label="All cards"
        due={loadDueCards(now).length}
        active={selected === ""}
        onClick={() => onSelect("")}
      />
      {decks.map((deck) => (
        <DeckChip
          key={deck.title}
          label={deck.name}
          due={loadDueCards(now, deck.filter).length}
          active={selected === deck.title}
          onClick={() => onSelect(deck.title)}
        />
      ))}
      {ankiDecks.map((deck) => (
        <DeckChip
          key={deck.id}
          label={`Anki · ${deck.name}`}
          due={deck.new + deck.learning + deck.review}
          active={selected === ANKI_DECK_PREFIX + deck.name}
          onClick={() => onSelect(ANKI_DECK_PREFIX + deck.name)}
        />
      ))}
      <Button variant="ghost" className="h-8 px-2 text-xs" onClick={() => setCreating(true)}>
        New deck
      </Button>
      {importAnki && (
        <Button variant="ghost" className="h-8 px-2 text-xs" onClick={importAnki}>
          Import Anki deck
        </Button>
      )}
      <NewDeckDialog open={creating} onOpenChange={setCreating} onCreated={onCreated} />
    </div>
  );
}
