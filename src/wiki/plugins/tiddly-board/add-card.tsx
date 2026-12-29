import { Plus } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type ReactElement } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { cn } from "../lib/utils";

const SUGGESTIONS = 6;

/** Titles that look alike: they differ only in case, or in the kind or number of spaces. */
export const titleKey = (title: string) => title.replace(/\s+/g, " ").trim().toLowerCase();

interface AddCardProps {
  /** The board's own title, which is not offered as a card. */
  board: string;
  wiki: { filterTiddlers(filter: string): string[] };
  /** The titles of the board's cards, which are not offered again. */
  onBoard: string[];
  /** Returns what went wrong, or null. */
  onAdd: (title: string) => string | null;
  /** Set on the button that Enter in this note's title goes to. */
  titleNext?: string;
}

/** "Add card": type to find a note, or create one with that title. */
export function AddCard({ board, wiki, onBoard, onAdd, titleNext }: AddCardProps): ReactElement {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  /** The row that the arrow keys or the mouse went to; null until they do. */
  const [moved, setMoved] = useState<number | null>(null);
  const [problem, setProblem] = useState("");
  const [added, setAdded] = useState("");
  const list = useRef<HTMLDivElement>(null);
  /** The mouse picked the active row, so the list must not scroll from under it. */
  const pointed = useRef(false);
  /** Escape closes the field and puts the focus back on the button. */
  const escaped = useRef(false);
  const typed = text.replace(/\s+/g, " ").trim();

  const titles = open ? wiki.filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]sort[title]]") : [];
  const needle = typed.toLowerCase();
  // The card that the typed title reads like, unless it is exactly the title of another note.
  const exact = text.trim();
  const already =
    needle && (onBoard.includes(exact) || !titles.includes(exact))
      ? (onBoard.find((title) => title === exact) ?? onBoard.find((title) => titleKey(title) === needle))
      : undefined;
  const findOptions = () => {
    if (!needle) return [];
    const keyed = titles.map((title) => ({ title, key: titleKey(title) }));
    const found = keyed.filter(({ title, key }) => title !== board && !onBoard.includes(title) && key.includes(needle));
    const rank = ({ title, key }: (typeof keyed)[number]) =>
      title === text.trim() ? -1 : key === needle ? 0 : key.startsWith(needle) ? 1 : 2;
    found.sort((a, b) => rank(a) - rank(b));
    const existing = found.slice(0, SUGGESTIONS).map(({ title }) => ({ title, isNew: false }));
    // Titles that differ only in case would be the same file on most disks.
    const taken = already !== undefined || keyed.some(({ key }) => key === needle);
    return taken ? existing : [...existing, { title: typed, isNew: true }];
  };
  const options = findOptions();
  // Enter takes a note only if its title starts with what was typed, and otherwise creates one.
  const startsAsTyped = options[0] && titleKey(options[0].title).startsWith(needle);
  const active = moved ?? (already ? -1 : startsAsTyped ? 0 : options.findIndex((option) => option.isNew));

  // The list scrolls to the highlighted row. scrollIntoView would move the page too.
  useLayoutEffect(() => {
    if (pointed.current) {
      pointed.current = false;
      return;
    }
    const box = list.current;
    const row = box?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!box || !row) return;
    box.scrollTop = Math.max(
      Math.min(box.scrollTop, row.offsetTop),
      row.offsetTop + row.offsetHeight - box.clientHeight,
    );
  }, [active, typed]);
  const message =
    problem ||
    (needle === titleKey(board) ? "A board cannot be a card on itself." : "") ||
    (already ? `“${already}” is already on this board.` : "");

  const pick = (title: string | undefined) => {
    if (!title) return;
    const error = onAdd(title);
    setProblem(error ?? "");
    setAdded(error ? "" : `“${title}” added.`);
    if (!error) setText("");
    setMoved(null);
  };
  const close = () => {
    setOpen(false);
    setText("");
    setMoved(null);
    setProblem("");
    setAdded("");
  };

  if (!open) {
    return (
      <Button
        autoFocus={escaped.current}
        className="w-full justify-start gap-1 px-2 py-1 text-muted-foreground pointer-coarse:min-h-(--control-h)"
        data-title-next={titleNext}
        onClick={() => {
          escaped.current = false;
          setOpen(true);
        }}
        type="button"
        variant="ghost"
      >
        <Plus aria-hidden />
        Add card
      </Button>
    );
  }
  return (
    <div
      className="px-0.5"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) close();
      }}
    >
      <Input
        aria-activedescendant={options[active] ? `${id}-${active}` : undefined}
        aria-controls={id}
        aria-expanded={options.length > 0}
        aria-label="Card title"
        autoFocus
        // The field looks like a card in the column above it.
        className="h-11.5 border-border bg-card px-2 text-[14px] font-medium leading-snug text-card-foreground shadow-sm placeholder:font-normal focus-visible:ring-2 focus-visible:ring-ring md:text-[14px] dark:bg-card"
        onChange={(event) => {
          setText(event.target.value);
          setMoved(null);
          setProblem("");
          setAdded("");
        }}
        onKeyDown={(event) => {
          // These keys belong to an input method while it converts what was typed.
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
          if (step && options.length) {
            event.preventDefault();
            // With no row highlighted, Up goes to the last one.
            setMoved((Math.max(active, step < 0 ? 0 : -1) + step + options.length) % options.length);
          }
          if (event.key === "Enter") pick(options[active]?.title);
          if (event.key === "Escape") {
            escaped.current = true;
            close();
          }
        }}
        placeholder="Find or create a note"
        role="combobox"
        value={text}
      />
      <div aria-label="Notes" className="relative mt-1 max-h-48 overflow-y-auto" id={id} ref={list} role="listbox">
        {options.map((option, index) => (
          <div
            aria-selected={index === active}
            className={cn(
              "cursor-pointer break-words rounded-sm px-2 py-1 text-sm pointer-coarse:py-[calc((var(--control-h)-1.25rem)/2)]",
              index === active && "bg-accent",
            )}
            id={`${id}-${index}`}
            key={`${option.isNew}${option.title}`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => pick(option.title)}
            // Not mouseenter, which a list sends when it scrolls or redraws under a resting mouse.
            onMouseMove={() => {
              if (index === active) return;
              pointed.current = true;
              setMoved(index);
            }}
            role="option"
          >
            {option.isNew ? `Create “${option.title}”` : option.title}
          </div>
        ))}
      </div>
      <p className="sr-only" role="status">
        {added}
      </p>
      {message && (
        <p className="px-1 py-1 text-[12px] text-destructive" role="alert">
          {message}
        </p>
      )}
    </div>
  );
}
