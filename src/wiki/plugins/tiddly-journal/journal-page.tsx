import { ArrowUpRight, ChevronDown } from "lucide-react";
import { type ReactElement, useEffect, useRef, useState } from "react";
import { Button } from "../components/ui/button";
import { cn } from "../lib/utils";
import { relativeDayLabel } from "../tiddly-calendar/calendar-core";
import { dateOfDay, type Journal } from "./journal-core";

const DAYS_PER_LOAD = 10;

const dayInWords = new Intl.DateTimeFormat(undefined, {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});

interface JournalPageProps {
  journal: Journal;
  today: string;
  /** Set when tiddly-editor is off: opens a new entry in TiddlyWiki's own editor instead. */
  writeEntry: (() => void) | undefined;
  mountEntry: (container: HTMLElement, title: string) => () => void;
  openNote: (title: string) => void;
}

export function JournalPage({ journal, today, ...entry }: JournalPageProps): ReactElement {
  const [loaded, setLoaded] = useState(DAYS_PER_LOAD);
  const earlier = [...journal.days.keys()].filter((day) => day < today);
  return (
    <section className="mx-auto w-full max-w-[720px] p-4 pb-14">
      <div className="mb-6 text-lg font-semibold text-foreground">Journal</div>
      <div className="space-y-14">
        {/* One list, so that an entry keeps its editor and the cursor when today becomes yesterday. */}
        {[today, ...earlier.slice(0, loaded)].map((day) => (
          <Day key={day} day={day} today={today} journal={journal} {...entry} />
        ))}
      </div>
      {loaded < earlier.length ? <LoadMore key={loaded} onLoad={() => setLoaded(loaded + DAYS_PER_LOAD)} /> : null}
    </section>
  );
}

type DayProps = JournalPageProps & { day: string };

function Day({ day, today, journal, mountEntry, openNote, writeEntry }: DayProps): ReactElement {
  const label = relativeDayLabel(day, dateOfDay(today));
  const words = dayInWords.format(dateOfDay(day));
  const written = journal.days.has(day);
  const titles = [...new Set([...(day === today ? [journal.entryOf(day)] : []), ...(journal.days.get(day) ?? [])])];
  return (
    <section aria-label={words} data-day={day}>
      <div className="flex items-start justify-between gap-2">
        <h2 className="m-0 flex flex-wrap items-baseline gap-x-2 text-base font-semibold text-foreground">
          <time dateTime={day}>{words}</time>
          {label === "Today" || label === "Yesterday" ? (
            <span className="text-sm font-normal text-muted-foreground">{label}</span>
          ) : null}
        </h2>
        {written && titles[0] === journal.entryOf(day) ? <OpenNote title={titles[0]} openNote={openNote} /> : null}
      </div>
      {titles.map((title) => (
        <div key={title}>
          {title === journal.entryOf(day) ? null : (
            <div className="mt-4 flex items-center justify-between gap-2 text-sm font-medium text-foreground">
              {title} <OpenNote title={title} openNote={openNote} />
            </div>
          )}
          {!written && writeEntry ? (
            <Button type="button" className="mt-2" onClick={writeEntry}>
              Write today's entry
            </Button>
          ) : (
            <Entry title={title} isToday={day === today} mount={mountEntry} />
          )}
        </div>
      ))}
    </section>
  );
}

function OpenNote({ title, openNote }: { title: string; openNote: (title: string) => void }): ReactElement {
  return (
    <Button
      type="button"
      variant="ghost"
      className="-my-1 size-8 shrink-0 justify-center p-0 text-muted-foreground"
      aria-label={`Open the note ${title}`}
      title="Open note"
      onClick={() => openNote(title)}
    >
      <ArrowUpRight className="size-4" aria-hidden />
    </Button>
  );
}

/** The editor's toolbar floats above the text. Here it goes below, in the gap before the next day, to keep the date in view. */
const ENTRY =
  "[&_[class*='group/editor']]:mt-2 [&_.bottom-full]:top-full [&_.bottom-full]:bottom-auto [&_.bottom-full]:mt-1 [&_.bottom-full]:mb-0";
/** Earlier days read as plain text, and get the editor's box while they are edited. */
const EARLIER_ENTRY =
  "[&_[class*='group/editor']]:mt-0 [&_.min-h-32]:min-h-0 [&_.bg-card_.ProseMirror]:min-h-0 [&_[class*='group/editor']:not(:focus-within)>.bg-card]:border-transparent [&_[class*='group/editor']:not(:focus-within)>.bg-card]:bg-transparent [&_[class*='group/editor']>.bg-card]:-mx-4";

interface EntryProps {
  title: string;
  isToday: boolean;
  mount: JournalPageProps["mountEntry"];
}

function Entry({ title, isToday, mount }: EntryProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => (ref.current ? mount(ref.current, title) : undefined), [mount, title]);
  return <div ref={ref} className={cn(ENTRY, isToday ? "" : EARLIER_ENTRY)} />;
}

/** Loads by itself just before it scrolls into view. It is a button for the keyboard. */
function LoadMore({ onLoad }: { onLoad: () => void }): ReactElement {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && onLoad(), { rootMargin: "600px" });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [onLoad]);
  return (
    <Button ref={ref} type="button" variant="ghost" className="mt-6" onClick={onLoad}>
      <ChevronDown className="size-4" aria-hidden /> Show earlier days
    </Button>
  );
}
