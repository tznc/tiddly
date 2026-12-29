import { type ReactElement, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Tabs, TabsTrigger } from "../components/ui/tabs";
import { orgSnippet } from "../lib/snippet";
import { cn } from "../lib/utils";
import { type AgendaEntry, buildAgenda, entryLabel, startOfWeek } from "./agenda-core";
import { loadAgendaItems, loadTodoSequence } from "./agenda-wiki";
import type { OrgItem } from "../../../lib/types";
import { useHeadingName } from "./heading-name";
import { headingItems, useOrgHeadings } from "./org-headings";
import { DEADLINE_FIELD, type Fields, SCHEDULED_FIELD, shiftDate } from "./org-core";
import { showTaskNotice } from "./task-notice";
import { nextTodoPatch, readTodoSequence, TODO_KEYWORDS_CONFIG, toFloating } from "./todo-actions";

declare const $tw: {
  Tiddler: new (...parts: unknown[]) => unknown;
  wiki: {
    filterTiddlers(filter: string): string[];
    getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    getTiddlerText(title: string): string | undefined;
    addTiddler(tiddler: unknown): void;
    addEventListener(type: "change", fn: (changes: Record<string, unknown>) => void): void;
    removeEventListener(type: "change", fn: (changes: Record<string, unknown>) => void): void;
  };
  rootWidget: { dispatchEvent: (e: Record<string, unknown>) => void };
};

type Span = "day" | "week";

export const useWikiVersion = (): number => {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    // No task view reads a temporary or state tiddler.
    const onChange = (changes: Record<string, unknown>) => {
      if (Object.keys(changes).some((title) => !/^\$:\/(temp|state)\//.test(title))) setVersion((v) => v + 1);
    };
    $tw.wiki.addEventListener("change", onChange);
    return () => $tw.wiki.removeEventListener("change", onChange);
  }, []);
  return version;
};

const localDate = () => toFloating(new Date()).slice(0, 10);

/** The local date; renders again when it changes. */
export const useToday = (): string => {
  const [, setDate] = useState(localDate);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      setDate(localDate());
      const now = new Date();
      clearTimeout(timer);
      timer = setTimeout(check, +new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1) - +now);
    };
    check();
    // A sleeping computer delays timers.
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return localDate();
};

/** What the Agenda shows; its owner keeps it while the Board is open. */
export const useAgendaView = () => {
  const today = useToday();
  const [span, setSpan] = useState<Span>("week");
  const [shown, setShown] = useState({ anchor: today, today });
  // The current day or week moves on with the date; one the user paged to stays.
  if (shown.today !== today) {
    const period = span === "week" ? startOfWeek : (date: string) => date;
    setShown({ anchor: period(shown.anchor) === period(shown.today) ? today : shown.anchor, today });
  }
  const setAnchor = (anchor: string) => setShown({ anchor, today });
  return { today, span, setSpan, anchor: shown.anchor, setAnchor };
};

const cycleState = (title: string): void => {
  const tiddler = $tw.wiki.getTiddler(title);
  if (!tiddler) return;
  const seq = readTodoSequence($tw.wiki.getTiddlerText(TODO_KEYWORDS_CONFIG));
  $tw.wiki.addTiddler(new $tw.Tiddler(tiddler, nextTodoPatch(tiddler.fields, seq, toFloating(new Date()))));
  showTaskNotice(title, tiddler.fields);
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

const rangeLabel = (from: string, to: string): string =>
  new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).formatRange(
    new Date(`${from}T12:00Z`),
    new Date(`${to}T12:00Z`),
  );

export const howToAdd = (commands: string) =>
  `To add a task, open a note and choose ${commands} in the command menu (Cmd/Ctrl+K).`;

export const ADD_DATED_TASK = howToAdd("Schedule… or Set deadline…");

export const hasDate = (items: { fields: Fields }[]) =>
  items.some(({ fields }) => fields[SCHEDULED_FIELD] || fields[DEADLINE_FIELD]);

const urgent = (entry: AgendaEntry) => entry.kind === "deadline-overdue" || entry.kind === "deadline";

/** The row that held focus and went away, then its neighbours, nearest first. */
let lost: { view?: string; rows: string[] } | undefined;

const rowsOf = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>("[data-row]")];

const rememberRow = (row: HTMLElement) => {
  const root = row.closest<HTMLElement>("[data-tiddly-part]")!;
  const rows = rowsOf(root);
  const at = rows.indexOf(row);
  const near = [row, ...rows.slice(at + 1), ...rows.slice(0, at).reverse()];
  const mine = { view: root.dataset.tiddlyPart, rows: near.map((r) => r.dataset.row!) };
  lost = mine;
  // Home draws its tiles again at once; a view opened later must not take focus.
  setTimeout(() => lost === mine && (lost = undefined), 100);
};

/** Keeps the keyboard in the list when the focused row goes away. */
export const useRowFocus = (ref: RefObject<HTMLDivElement | null>): void =>
  useLayoutEffect(() => {
    const root = ref.current!;
    if (lost?.view !== root.dataset.tiddlyPart || document.activeElement !== document.body) return;
    const rows = rowsOf(root);
    const next = lost!.rows.map((id) => rows.find((r) => r.dataset.row === id)).find(Boolean);
    lost = undefined;
    const target = next?.querySelector("button") ?? root.querySelector<HTMLElement>("[data-today]");
    target?.focus({ preventScroll: true });
  });

export function EntryRow({
  entry,
  navigate,
  cycle,
  date,
  showNote = true,
  titleClassName = "min-w-0 basis-full cursor-pointer wrap-break-word text-left hover:underline @lg:max-w-fit @lg:basis-0 @lg:grow @lg:truncate pointer-coarse:min-h-[44px]",
}: {
  entry: AgendaEntry;
  navigate: (title: string) => void;
  cycle: (heading: OrgItem) => void;
  /** The Agenda day that holds the row. */
  date?: string;
  /** Names a heading's note beside it; the narrow Home tile leaves it to the tooltip. */
  showNote?: boolean;
  titleClassName?: string;
}): ReactElement {
  const { heading } = entry;
  const { name = entry.title, progress } = useHeadingName(heading);
  const row = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    const li = row.current!;
    // Runs while the row is still on the page.
    return () => void (li.contains(document.activeElement) && rememberRow(li));
  }, []);
  return (
    <li
      ref={row}
      className="@container flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 pointer-coarse:gap-y-0 pointer-coarse:py-0"
      data-agenda-entry={entry.title}
      data-row={[date, entry.kind, entry.title, heading?.path.join("/")].join("\n")}
    >
      <span
        className={cn(
          "shrink-0 text-[12px] tabular-nums text-muted-foreground @lg:w-40",
          urgent(entry) && "font-medium text-destructive",
        )}
      >
        {entryLabel(entry)}
      </span>
      <button
        type="button"
        title="Cycle task state"
        onClick={() => (heading ? cycle(heading) : cycleState(entry.title))}
        // On touch the button is a finger tall, and the chip inside keeps its size.
        className="min-w-12 cursor-pointer rounded p-0 text-[11px] font-semibold pointer-coarse:min-h-[44px] pointer-coarse:min-w-[44px]"
      >
        <span
          className={cn("block rounded border border-current px-1.5 py-0.5", !entry.todo && "border-dashed opacity-50")}
        >
          {entry.todo || "—"}
        </span>
      </button>
      {entry.priority && <Badge>#{entry.priority}</Badge>}
      {progress.map((count, index) => (
        <Badge className="tabular-nums" key={index} title="Subtasks done">
          {count}
        </Badge>
      ))}
      <button
        type="button"
        title={heading ? `${entry.title}: ${heading.path.map((part) => orgSnippet(part)).join(" / ")}` : entry.title}
        className={titleClassName}
        onClick={() => navigate(entry.title)}
      >
        {name}
        {heading && showNote && <span className="ml-2 text-muted-foreground">{entry.title}</span>}
      </button>
    </li>
  );
}

export function AgendaPage({
  navigate,
  view,
}: {
  navigate: (title: string) => void;
  view: ReturnType<typeof useAgendaView>;
}): ReactElement {
  const version = useWikiVersion();
  const { today, span, setSpan, anchor, setAnchor } = view;
  const [jumps, setJumps] = useState(0);
  const todayRef = useRef<HTMLElement>(null);
  const root = useRef<HTMLDivElement>(null);
  useRowFocus(root);

  const { headings, loaded, error, cycle } = useOrgHeadings();
  const atOpen = useRef(headings);
  const settled = useRef(false);

  // On open, move only if today does not fit in the window. The headings of `.org` files load later and
  // can push it down, so look once more then, unless the user has done something meanwhile.
  useEffect(() => {
    const section = todayRef.current;
    if (settled.current || !section) return;
    settled.current = headings !== atOpen.current;
    if (section.getBoundingClientRect().bottom > window.innerHeight) section.scrollIntoView({ block: "start" });
  }, [headings]);
  useEffect(() => {
    const settle = () => void (settled.current = true);
    const events = ["wheel", "touchmove", "pointerdown", "keydown"];
    for (const event of events) window.addEventListener(event, settle, { passive: true });
    return () => events.forEach((event) => window.removeEventListener(event, settle));
  }, []);
  // "Today" always moves to it.
  useEffect(() => {
    if (jumps) todayRef.current?.scrollIntoView({ block: "start" });
  }, [jumps]);

  const step = span === "week" ? 7 : 1;
  const start = span === "week" ? startOfWeek(anchor) : anchor;

  const { days, dated } = useMemo(() => {
    const seq = loadTodoSequence($tw.wiki);
    const items = [...loadAgendaItems($tw.wiki), ...headingItems(headings)];
    return { days: buildAgenda(items, { start, days: step, today, seq }), dated: hasDate(items) };
    // `version` re-runs the query after any wiki change.
  }, [start, step, today, version, headings]);

  const empty = days.every((d) => d.entries.length === 0);

  return (
    <div ref={root} className="flex flex-col gap-3" data-tiddly-part="org-agenda">
      <div className="flex flex-wrap items-center gap-2">
        <Tabs className="gap-1 border-b border-border">
          <TabsTrigger active={span === "day"} onClick={() => setSpan("day")}>
            Day
          </TabsTrigger>
          <TabsTrigger active={span === "week"} onClick={() => setSpan("week")}>
            Week
          </TabsTrigger>
        </Tabs>
        <div className="ml-auto flex items-center gap-1">
          <span className="text-sm font-semibold">{rangeLabel(start, shiftDate(start, step - 1, "d"))}</span>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Previous"
            onClick={() => setAnchor(shiftDate(anchor, -step, "d"))}
          >
            <ChevronLeft aria-hidden />
          </Button>
          <Button
            variant="ghost"
            data-today
            onClick={() => {
              setAnchor(today);
              setJumps((n) => n + 1);
            }}
          >
            Today
          </Button>
          <Button variant="ghost" size="icon" aria-label="Next" onClick={() => setAnchor(shiftDate(anchor, step, "d"))}>
            <ChevronRight aria-hidden />
          </Button>
        </div>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {loaded && empty && (
        <p className="text-sm text-muted-foreground">
          {dated ? `Nothing ${span === "week" ? "in this week" : "on this day"}.` : ADD_DATED_TASK}
        </p>
      )}
      {days.map((day) => (
        <section
          key={day.date}
          ref={day.date === today ? todayRef : undefined}
          className={cn("scroll-mt-4", day.entries.length === 0 && span === "week" && "opacity-60")}
        >
          <h3 className={cn("text-sm font-semibold", day.date === today && "text-primary")}>
            {dayHeading(day.date, today)}
          </h3>
          <ul className="divide-y divide-border text-sm">
            {day.entries.map((entry) => (
              <EntryRow
                key={`${entry.kind}:${entry.title}:${entry.heading?.start}`}
                entry={entry}
                date={day.date}
                navigate={navigate}
                cycle={cycle}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
