import { ArrowUpRight, ChevronDown, ChevronUp } from "lucide-react";
import { type ReactElement, useEffect, useRef, useState } from "react";
import { Button } from "../components/ui/button";
import { cn } from "../lib/utils";
import { relativeDayLabel } from "../tiddly-calendar/calendar-core";
import { JournalCalendar } from "./journal-calendar";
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
  writeEntry: ((day: string) => void) | undefined;
  prepareDay: (day: string) => void;
  mountEntry: (container: HTMLElement, title: string) => () => void;
  openNote: (title: string) => void;
}

export function JournalPage({ journal, today, prepareDay, ...entry }: JournalPageProps): ReactElement {
  // The list starts at `from`, or yesterday. A far day opens there, without loading all the days between.
  const [{ from, count }, setLoaded] = useState<{ from?: string; count: number }>({ count: DAYS_PER_LOAD });
  // The day picked in the calendar. A missed one shows an empty entry until another is picked.
  const [picked, setPicked] = useState<{ day: string }>();
  const page = useRef<HTMLElement>(null);
  const earlier = [...new Set([...journal.days.keys(), ...(picked ? [picked.day] : [])])]
    .filter((day) => day < today)
    .sort()
    .reverse();
  const later = from ? earlier.filter((day) => day > from).length : 0;
  const shown = earlier.slice(later, later + count);

  useEffect(() => {
    if (!picked) return;
    const section = page.current?.querySelector<HTMLElement>(`section[data-day="${picked.day}"]`);
    section?.scrollIntoView({ block: "start" });
    const editor = journal.days.has(picked.day) ? null : section?.querySelector<HTMLElement>(".ProseMirror");
    (editor ?? section?.querySelector("h2"))?.focus({ preventScroll: true });
  }, [picked]);

  // An entry that is deleted while its day is picked becomes an empty one again.
  useEffect(() => {
    if (picked && !journal.days.has(picked.day)) prepareDay(picked.day);
  }, [journal, picked, prepareDay]);

  const pickDay = (day: string) => {
    if (!journal.days.has(day)) prepareDay(day);
    const loaded = (!from || day <= from) && day >= (shown.at(-1) ?? today);
    if (day < today && !loaded) setLoaded({ from: day, count: DAYS_PER_LOAD });
    setPicked({ day });
  };

  const showLater = () => {
    const more = Math.min(later, DAYS_PER_LOAD);
    setLoaded({ from: later > more ? earlier[later - more] : undefined, count: count + more });
  };

  return (
    <section ref={page} className="@container mx-auto w-full max-w-[960px] p-4 pb-14">
      <div className="mb-6 text-lg font-semibold text-foreground">Journal</div>
      <div className="flex flex-col gap-8 @2xl:flex-row-reverse @2xl:gap-10">
        <div className="w-full max-w-80 shrink-0 self-start @2xl:sticky @2xl:top-4 @2xl:w-60">
          <JournalCalendar journal={journal} today={today} onSelectDay={pickDay} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="space-y-7">
            {/* One list, so that an entry keeps its editor and the cursor when today becomes yesterday. */}
            {[today, ...shown].flatMap((day, index) => [
              index === 1 && later > 0 ? (
                <Button key="later" type="button" variant="ghost" onClick={showLater}>
                  <ChevronUp aria-hidden /> Show later days
                </Button>
              ) : null,
              <Day key={day} day={day} today={today} journal={journal} {...entry} />,
            ])}
          </div>
          {later + count < earlier.length ? (
            <LoadMore key={count} onLoad={() => setLoaded({ from, count: count + DAYS_PER_LOAD })} />
          ) : null}
        </div>
      </div>
    </section>
  );
}

type DayProps = Omit<JournalPageProps, "prepareDay"> & { day: string };

function Day({ day, today, journal, mountEntry, openNote, writeEntry }: DayProps): ReactElement {
  const label = relativeDayLabel(day, dateOfDay(today));
  const words = dayInWords.format(dateOfDay(day));
  const written = journal.days.has(day);
  const titles = journal.days.get(day) ?? [journal.entryOf(day)];
  return (
    <section aria-label={words} data-day={day} className="scroll-mt-4">
      <div className="flex items-start justify-between gap-2">
        <h2
          tabIndex={-1}
          className="m-0 flex flex-wrap items-baseline gap-x-2 text-base font-semibold text-foreground outline-none"
        >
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
            <div className="mt-7 flex items-center justify-between gap-2 text-sm font-medium text-foreground">
              {title} <OpenNote title={title} openNote={openNote} />
            </div>
          )}
          {!written && writeEntry ? (
            <Button type="button" className="mt-2" onClick={() => writeEntry(day)}>
              Write this entry
            </Button>
          ) : (
            <Entry title={title} mount={mountEntry} />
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
      size="icon"
      className="-my-1 text-muted-foreground"
      aria-label={`Open the note ${title}`}
      title="Open note"
      onClick={() => openNote(title)}
    >
      <ArrowUpRight aria-hidden />
    </Button>
  );
}

/**
 * Entries read as plain text in line with their dates, with no more height than their text. The editor's empty last line,
 * after a list or a heading, takes no room. It shows in the gap before the next day.
 */
const ENTRY = cn(
  "[&_[class*='group/editor']]:mt-0 [&_.tiddly-note-body_.ProseMirror]:min-h-0 [&_.tiddly-note-body_.ProseMirror]:px-0 [&_.tiddly-note-body_.ProseMirror]:pb-0",
  // flow-root keeps that line out of the editor's height, and so out of the toolbar's position.
  "[&_.tiddly-note-body_.ProseMirror]:flow-root",
  "[&_.ProseMirror:not(.ProseMirror-focused)>p:last-child:not(:only-child):has(>br:only-child)]:-mb-[1lh]",
  "[&_.ProseMirror>:has(+p:last-child>br:only-child)]:mb-0",
  // The toolbar goes below the text, and sticks to the bottom of the screen in a long entry. Its box opens only while
  // you write, by what the gap before the next day lacks: days at rest stay close, and the line you write does not move.
  "[&_[class*='group/editor']]:flex [&_[class*='group/editor']]:flex-col",
  "[&_[class*='group/editor']>.sticky]:order-last [&_[class*='group/editor']>.sticky]:top-auto [&_[class*='group/editor']>.sticky]:bottom-8",
  "[&_[aria-label=Formatting]]:top-1 [&_[aria-label=Formatting]]:bottom-auto [&_[aria-label=Formatting]]:mb-0 [&_[aria-label=Formatting]]:shadow-lg",
  // It closes late: a day further down must not move between the two clicks of a double-click.
  "[&_[class*='group/editor']>.sticky]:delay-300 [&_[class*='group/editor']>.sticky]:motion-safe:transition-[height]",
  "[&_[class*='group/editor']:focus-within>.sticky]:h-[calc(var(--icon-button)-6px)] [&_[class*='group/editor']:focus-within>.sticky]:delay-0",
  // A toolbar menu takes the focus out of the editor.
  "[&_[class*='group/editor']>.sticky:has([aria-expanded=true])]:h-[calc(var(--icon-button)-6px)]",
);

interface EntryProps {
  title: string;
  mount: JournalPageProps["mountEntry"];
}

function Entry({ title, mount }: EntryProps): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => (ref.current ? mount(ref.current, title) : undefined), [mount, title]);
  return <div ref={ref} data-toolbar-below className={ENTRY} />;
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
      <ChevronDown aria-hidden /> Show earlier days
    </Button>
  );
}
