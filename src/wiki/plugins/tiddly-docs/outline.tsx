import { useState, type FormEvent, type ReactElement } from "react";
import { ArrowDown, ArrowUp, X } from "lucide-react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";

type Fields = Record<string, unknown>;

/** The part of `$tw.wiki` the outline needs; `addTiddler` takes plain fields. */
export type OutlineWiki = {
  getTiddler(title: string): { fields: Fields } | undefined;
  addTiddler(fields: Fields): void;
};

export const moveSection = (
  list: string[],
  index: number,
  delta: number,
): string[] => {
  const to = index + delta;
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
};

export const removeSection = (list: string[], index: number): string[] =>
  list.filter((_, i) => i !== index);

export const addSection = (list: string[], title: string): string[] => {
  const trimmed = title.trim();
  return !trimmed || list.includes(trimmed) ? list : [...list, trimmed];
};

const iconButton =
  "tc-btn-invisible !border-0 !bg-transparent !px-1.5 !shadow-none";

/** The ordered sections of a document tiddler (its `list` field), editable in place. */
export function Outline({
  title,
  list,
  wiki,
  onNavigate,
}: {
  title: string;
  list: string[];
  wiki: OutlineWiki;
  onNavigate: (title: string) => void;
}): ReactElement {
  const [draft, setDraft] = useState("");

  const save = (next: string[]) => {
    const doc = wiki.getTiddler(title);
    if (doc && next !== list) wiki.addTiddler({ ...doc.fields, list: next });
  };

  const add = (event: FormEvent) => {
    event.preventDefault();
    const name = draft.trim();
    if (!name) return;
    if (!wiki.getTiddler(name))
      wiki.addTiddler({ title: name, type: "text/x-markdown", text: "" });
    save(addSection(list, name));
    setDraft("");
  };

  return (
    <section className="mt-4 flex flex-col gap-2 rounded-lg border p-3">
      <h3 className="m-0 text-sm font-medium">Sections</h3>
      {list.length === 0 && (
        <p className="m-0 text-sm text-muted-foreground">
          No sections yet. Add notes below; they export in this order.
        </p>
      )}
      <ol
        aria-label="Sections"
        className="m-0 flex list-none flex-col gap-1 p-0"
      >
        {list.map((section, index) => (
          <li key={section} className="flex min-w-0 items-center gap-1 text-sm">
            <span className="w-6 shrink-0 text-right text-muted-foreground">
              {index + 1}.
            </span>
            <button
              type="button"
              className="tc-btn-invisible min-w-0 flex-1 truncate text-left hover:underline"
              onClick={() => onNavigate(section)}
            >
              {section}
            </button>
            {!wiki.getTiddler(section) && (
              <span className="text-xs text-destructive">missing</span>
            )}
            <Button
              type="button"
              variant="ghost"
              className={iconButton}
              aria-label={`Move ${section} up`}
              disabled={index === 0}
              onClick={() => save(moveSection(list, index, -1))}
            >
              <ArrowUp className="size-4" aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              className={iconButton}
              aria-label={`Move ${section} down`}
              disabled={index === list.length - 1}
              onClick={() => save(moveSection(list, index, 1))}
            >
              <ArrowDown className="size-4" aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              className={iconButton}
              aria-label={`Remove ${section}`}
              onClick={() => save(removeSection(list, index))}
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ol>
      <form className="flex gap-2" onSubmit={add}>
        <Input
          aria-label="Add a section"
          placeholder="Note title (new or existing)"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <Button
          type="submit"
          className="justify-center"
          disabled={!draft.trim()}
        >
          Add
        </Button>
      </form>
    </section>
  );
}
