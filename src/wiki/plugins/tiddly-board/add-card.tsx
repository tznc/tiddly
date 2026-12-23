import { Plus } from "lucide-react";
import { useId, useRef, useState, type ReactElement } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { cn } from "../lib/utils";

const SUGGESTIONS = 6;

interface AddCardProps {
  /** The board's own title, which is not offered as a card. */
  board: string;
  wiki: { filterTiddlers(filter: string): string[] };
  /** Returns what went wrong, or null. */
  onAdd: (title: string) => string | null;
}

/** "Add card": type to find a note, or create one with that title. */
export function AddCard({ board, wiki, onAdd }: AddCardProps): ReactElement {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const [problem, setProblem] = useState("");
  /** Escape closes the field and puts the focus back on the button. */
  const escaped = useRef(false);
  const typed = text.replace(/\s+/g, " ").trim();

  const titles = open ? wiki.filterTiddlers("[all[tiddlers]!is[system]!has[draft.of]sort[title]]") : [];
  const findOptions = () => {
    const needle = typed.toLowerCase();
    if (!needle) return [];
    const found = titles.filter((title) => title !== board && title.toLowerCase().includes(needle));
    const rank = (title: string) =>
      title.toLowerCase() === needle ? 0 : title.toLowerCase().startsWith(needle) ? 1 : 2;
    found.sort((a, b) => rank(a) - rank(b));
    const existing = found.slice(0, SUGGESTIONS).map((title) => ({ title, isNew: false }));
    // Titles that differ only in case would be the same file on most disks.
    const taken = titles.some((title) => title.toLowerCase() === needle);
    return taken ? existing : [...existing, { title: typed, isNew: true }];
  };
  const options = findOptions();
  const message = problem || (typed.toLowerCase() === board.toLowerCase() ? "A board cannot be a card on itself." : "");

  const pick = (title: string | undefined) => {
    if (!title) return;
    const error = onAdd(title);
    setProblem(error ?? "");
    if (!error) setText("");
    setActive(0);
  };

  if (!open) {
    return (
      <Button
        autoFocus={escaped.current}
        className="w-full justify-start gap-1 px-2 py-1 text-xs text-muted-foreground"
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
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        setOpen(false);
        setText("");
        setProblem("");
      }}
    >
      <Input
        aria-activedescendant={options.length ? `${id}-${active}` : undefined}
        aria-controls={id}
        aria-expanded={options.length > 0}
        aria-label="Card title"
        autoFocus
        className="h-8 text-xs"
        onChange={(event) => {
          setText(event.target.value);
          setActive(0);
          setProblem("");
        }}
        onKeyDown={(event) => {
          const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
          if (step && options.length) {
            event.preventDefault();
            setActive((active + step + options.length) % options.length);
          }
          if (event.key === "Enter" && !event.nativeEvent.isComposing) pick(options[active]?.title);
          if (event.key === "Escape") {
            escaped.current = true;
            setOpen(false);
            setText("");
            setProblem("");
          }
        }}
        placeholder="Find a note or type a new title"
        role="combobox"
        value={text}
      />
      <div aria-label="Notes" className="mt-1 max-h-48 overflow-y-auto" id={id} role="listbox">
        {options.map((option, index) => (
          <div
            aria-selected={index === active}
            className={cn("cursor-pointer break-words rounded-sm px-2 py-1 text-xs", index === active && "bg-accent")}
            id={`${id}-${index}`}
            key={`${option.isNew}${option.title}`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => pick(option.title)}
            role="option"
          >
            {option.isNew ? `Create “${option.title}”` : option.title}
          </div>
        ))}
      </div>
      {message && (
        <p className="px-1 py-1 text-xs text-destructive" role="alert">
          {message}
        </p>
      )}
    </div>
  );
}
