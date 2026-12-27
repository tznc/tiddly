import { Fragment, useMemo, useState, type ReactElement } from "react";
import { Ellipsis, Pencil, Trash2 } from "lucide-react";

import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { Input } from "../components/ui/input";
import { confirmInWiki } from "../lib/confirm";
import { cn } from "../lib/utils";
import type { AnkiDeck, TauriBridge } from "../../bridge";
import { ANKI_DECK_PREFIX } from "./anki-review";
import type { Deck } from "./deck";
import { countDeckCards, deleteDeck, loadDueCards, saveDeck } from "./wiki-cards";

declare const window: Window & typeof globalThis & { __TW_TAURI_BRIDGE__?: Partial<TauriBridge> };

interface DeckBarProps {
  decks: Deck[];
  /** Decks in Anki, reviewed through AnkiConnect. */
  ankiDecks: AnkiDeck[];
  /** Selected deck title, or `anki:` + an Anki deck name; "" for all notes. */
  selected: string;
  onSelect: (title: string) => void;
  /** A deck was created or changed. */
  onSaved: (deck: Deck) => void;
  onDeleted: () => void;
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

/** Creates a deck, or edits `deck`. Mounted only while open. */
function DeckDialog({
  deck,
  decks,
  onClose,
  onSaved,
}: {
  deck?: Deck;
  decks: Deck[];
  onClose: () => void;
  onSaved: (deck: Deck) => void;
}) {
  const [name, setName] = useState(deck?.name ?? "");
  const [filter, setFilter] = useState(deck?.filter ?? "");
  const counts = useMemo(() => (filter.trim() ? countDeckCards(filter) : null), [filter]);
  const key = (value: string) => value.trim().toLowerCase();
  // An unchanged name is allowed, so decks that already share one can still be edited.
  const taken =
    key(name) !== key(deck?.name ?? "") && decks.some((d) => d.title !== deck?.title && key(d.name) === key(name));
  const canSave = Boolean(name.trim() && filter.trim()) && !taken;
  const save = () => {
    if (!canSave) return;
    onSaved(saveDeck(name, filter, deck?.title));
    onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{deck ? "Edit deck" : "New deck"}</DialogTitle>
          <DialogDescription>
            A deck is a filter: it reviews the cards in every note the filter returns.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <label className="flex flex-col gap-1 text-sm">
            Deck name
            <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Spanish" />
          </label>
          {taken && <p className="text-xs text-destructive">A deck named “{name.trim()}” already exists.</p>}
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
            <Button type="button" variant="ghost" onClick={onClose}>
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

function DeckMenu({ deck, onEdit, onDeleted }: { deck: Deck; onEdit: () => void; onDeleted: () => void }) {
  const remove = async () => {
    const confirmed = await confirmInWiki({
      title: `Delete the deck “${deck.name}”?`,
      text: "Your notes, cards and review history are kept.",
      action: "Delete deck",
    });
    if (!confirmed) return;
    deleteDeck(deck.title);
    onDeleted();
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="-ml-1 size-8" aria-label={`Deck menu for ${deck.name}`}>
          <Ellipsis aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onSelect={onEdit}>
          <Pencil aria-hidden /> Edit
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void remove()}>
          <Trash2 aria-hidden /> Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function DeckBar({ decks, ankiDecks, selected, onSelect, onSaved, onDeleted }: DeckBarProps): ReactElement {
  // The deck in the open dialog: null for a new one, undefined while the dialog is closed.
  const [editing, setEditing] = useState<Deck | null | undefined>(undefined);
  const now = new Date();
  const importAnki = window.__TW_TAURI_BRIDGE__?.import_anki_deck;
  return (
    <div className="tiddly-srs-decks flex flex-wrap items-center gap-2">
      <DeckChip
        label="All notes"
        due={loadDueCards(now).length}
        active={selected === ""}
        onClick={() => onSelect("")}
      />
      {decks.map((deck) => (
        <Fragment key={deck.title}>
          <DeckChip
            label={deck.name}
            due={loadDueCards(now, deck.filter).length}
            active={selected === deck.title}
            onClick={() => onSelect(deck.title)}
          />
          {selected === deck.title && <DeckMenu deck={deck} onEdit={() => setEditing(deck)} onDeleted={onDeleted} />}
        </Fragment>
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
      <Button variant="ghost" className="h-8 px-2 text-xs" onClick={() => setEditing(null)}>
        New deck
      </Button>
      {importAnki && (
        <Button variant="ghost" className="h-8 px-2 text-xs" onClick={importAnki}>
          Import Anki deck
        </Button>
      )}
      {editing !== undefined && (
        <DeckDialog deck={editing ?? undefined} decks={decks} onClose={() => setEditing(undefined)} onSaved={onSaved} />
      )}
    </div>
  );
}
