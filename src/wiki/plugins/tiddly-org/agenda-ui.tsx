import { type ReactElement, useEffect, useMemo, useState } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Tabs, TabsTrigger } from "../components/ui/tabs";
import { cn } from "../lib/utils";
import {
  type AgendaEntry,
  buildAgenda,
  entryLabel,
  startOfWeek,
} from "./agenda-core";
import { shiftDate } from "./org-core";
import {
  nextTodoPatch,
  readTodoSequence,
  TODO_KEYWORDS_CONFIG,
  toFloating,
} from "./todo-actions";

declare const $tw: {
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    filterTiddlers(filter: string): string[];
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerText(title: string): string | undefined;
    addTiddler(tiddler: unknown): void;
    addEventListener(type: "change", fn: () => void): void;
    removeEventListener(type: "change", fn: () => void): void;
  };
  rootWidget: { dispatchEvent: (e: Record<string, unknown>) => void };
};

export const AGENDA_ITEMS_FILTER =
  "[has[scheduled]] [has[deadline]] +[!is[system]!has[draft.of]]";

type Span = "day" | "week";

export const useWikiVersion = (): number => {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const onChange = () => setVersion((v) => v + 1);
    $tw.wiki.addEventListener("change", onChange);
    return () => $tw.wiki.removeEventListener("change", onChange);
  }, []);
  return version;
};

const cycleState = (title: string): void => {
  const tiddler = $tw.wiki.getTiddler(title);
  if (!tiddler) return;
  const seq = readTodoSequence($tw.wiki.getTiddlerText(TODO_KEYWORDS_CONFIG));
  $tw.wiki.addTiddler(
    new $tw.Tiddler(
      tiddler,
      nextTodoPatch(tiddler.fields, seq, toFloating(new Date())),
    ),
  );
  $tw.rootWidget.dispatchEvent({ type: "tm-auto-save-wiki" });
};

const dayHeading = (date: string, today: string): string => {
  const label = new Date(`${date}T12:00Z`).toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  return date === today ? `Today · ${label}` : label;
};

const urgent = (entry: AgendaEntry) =>
  entry.kind === "deadline-overdue" || entry.kind === "deadline";

function EntryRow({
  entry,
  navigate,
}: {
  entry: AgendaEntry;
  navigate: (title: string) => void;
}): ReactElement {
  return (
    <li
      className="flex items-center gap-3 py-1.5"
      data-agenda-entry={entry.title}
    >
      <span
        className={cn(
          "w-28 shrink-0 text-[12px] tabular-nums text-muted-foreground",
          urgent(entry) && "font-medium text-destructive",
        )}
      >
        {entryLabel(entry)}
      </span>
      <button
        type="button"
        title="Cycle task state"
        onClick={() => cycleState(entry.title)}
        className={cn(
          "min-w-12 cursor-pointer rounded border border-current px-1.5 py-0.5 text-[11px] font-semibold",
          !entry.todo && "border-dashed opacity-50",
        )}
      >
        {entry.todo || "—"}
      </button>
      {entry.priority && <Badge>#{entry.priority}</Badge>}
      <button
        type="button"
        className="min-w-0 cursor-pointer truncate text-left text-sm hover:underline"
        onClick={() => navigate(entry.title)}
      >
        {entry.title}
      </button>
    </li>
  );
}

export function AgendaPage({
  navigate,
}: {
  navigate: (title: string) => void;
}): ReactElement {
  const version = useWikiVersion();
  const today = toFloating(new Date()).slice(0, 10);
  const [span, setSpan] = useState<Span>("week");
  const [anchor, setAnchor] = useState(today);

  const days = useMemo(() => {
    const seq = readTodoSequence($tw.wiki.getTiddlerText(TODO_KEYWORDS_CONFIG));
    const items = $tw.wiki
      .filterTiddlers(AGENDA_ITEMS_FILTER)
      .flatMap((title) => {
        const tiddler = $tw.wiki.getTiddler(title);
        return tiddler ? [{ title, fields: tiddler.fields }] : [];
      });
    const start = span === "week" ? startOfWeek(anchor) : anchor;
    return buildAgenda(items, {
      start,
      days: span === "week" ? 7 : 1,
      today,
      seq,
    });
    // `version` re-runs the query after any wiki change.
  }, [anchor, span, today, version]);

  const step = span === "week" ? 7 : 1;
  const empty = days.every((d) => d.entries.length === 0);

  return (
    <div className="flex flex-col gap-3" data-tiddly-part="org-agenda">
      <div className="flex flex-wrap items-center gap-2">
        <Tabs className="gap-1 border-b border-border">
          <TabsTrigger active={span === "day"} onClick={() => setSpan("day")}>
            Day
          </TabsTrigger>
          <TabsTrigger active={span === "week"} onClick={() => setSpan("week")}>
            Week
          </TabsTrigger>
        </Tabs>
        <div className="ml-auto flex gap-1">
          <Button
            variant="ghost"
            aria-label="Previous"
            onClick={() => setAnchor(shiftDate(anchor, -step, "d"))}
          >
            ‹
          </Button>
          <Button variant="ghost" onClick={() => setAnchor(today)}>
            Today
          </Button>
          <Button
            variant="ghost"
            aria-label="Next"
            onClick={() => setAnchor(shiftDate(anchor, step, "d"))}
          >
            ›
          </Button>
        </div>
      </div>
      {empty && (
        <p className="text-sm text-muted-foreground">
          Nothing scheduled. Give a note a <code>scheduled</code> or{" "}
          <code>deadline</code> date to see it here.
        </p>
      )}
      {days.map((day) => (
        <section
          key={day.date}
          className={cn(
            day.entries.length === 0 && span === "week" && "opacity-60",
          )}
        >
          <h3
            className={cn(
              "text-sm font-semibold",
              day.date === today && "text-primary",
            )}
          >
            {dayHeading(day.date, today)}
          </h3>
          <ul className="divide-y divide-border">
            {day.entries.map((entry) => (
              <EntryRow
                key={`${entry.kind}:${entry.title}`}
                entry={entry}
                navigate={navigate}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
