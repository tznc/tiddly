import { BellIcon, CalendarDaysIcon, MapPin, RepeatIcon } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState, type FormEvent, type ReactElement } from "react";

import { Badge } from "../components/ui/badge";
import { DateField } from "../components/date-field";
import { Button } from "../components/ui/button";
import { Card } from "../components/ui/card";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Tabs, TabsTrigger } from "../components/ui/tabs";
import { cn } from "../lib/utils";
import {
  applyEdits,
  buildGoogleCalendarUrl,
  buildIcsForEvent,
  type CalendarEvent,
  type CalendarEventDraft,
  changedFields,
  colorForSource,
  dayKeyForEvent,
  formatDayKeyLocal,
  formatEventTimeRange,
  icsFileNameForEvent,
  parseCalendarEvent,
  relativeDayLabel,
  toTiddlerFields,
  uniqueEventTitle,
} from "./calendar-core";
import { type CalendarItem, groupAgendaByDay, reminderCalendarItems } from "./calendar-reminders";
import { type AgendaEntry, deadlineLabel } from "../tiddly-org/agenda-core";
import {
  editReminder,
  generateReminderId,
  markReminderDone,
  type ReminderSchedule,
  type ReminderStoreV1,
  type ReminderV1,
  restoreReminder,
  upsertReminder,
} from "../tiddly-reminders/reminders-core";
import { defaultEditorState, ScheduleEditorDialog } from "../tiddly-reminders/reminders-ui";

const REMINDERS_TAB_TITLE = "$:/plugins/tiddly-app-reminders/ui/CalendarReminders";

/** Read/write access to `CalendarEvent` tiddlers, supplied by the TW widget wrapper. */
export interface CalendarWikiAdapter {
  listEventTitles(): string[];
  /** Every tiddler title, so a new event name never lands on an existing note. */
  listTitles(): string[];
  getFields(title: string): Record<string, unknown> | undefined;
  tiddlerExists(title: string): boolean;
  /** Writes `fields` over those of the note `from`, and saves the result as `title`. */
  saveTiddler(title: string, fields: Record<string, string>, from?: string): void;
  deleteTiddler(title: string): void;
  /** Points links in other notes at a renamed event. */
  relinkTiddler(from: string, to: string): void;
  navigate(title: string): void;
  /** True once after the New… menu asks for an event. */
  takeNewRequest(): boolean;
  /** Tiddlers tagged for the `calendar-views` anchor, shown as tabs after Events. */
  listViews(): { title: string; caption: string }[];
  /** The view whose link opened the page, once. */
  takeRequestedView(): string | null;
  /** Renders a view tiddler into `container`; returns a cleanup function. */
  mountView(container: HTMLElement, title: string): () => void;
  /** False while the Reminders plugin is off. */
  remindersEnabled(): boolean;
  /** The tiddly-reminders store. */
  readReminders(): ReminderStoreV1;
  writeReminders(store: ReminderStoreV1): void;
  /** tiddly-org deadlines inside their warning window. */
  deadlineWarnings(now: Date): AgendaEntry[];
}

type CalendarBridge = {
  pick_ics_files?: () => Promise<string[]>;
  import_tiddler_files?: (
    paths: string[],
  ) => Promise<{ imported: string[]; errors: Array<{ path: string; message: string }> }>;
  calendar_open_url?: (url: string) => Promise<void>;
  calendar_export_ics_file?: (fileName: string, contents: string) => Promise<string>;
};

declare const window: Window &
  typeof globalThis & {
    __TW_TAURI_BRIDGE__?: CalendarBridge;
  };

function getBridge(): CalendarBridge | undefined {
  return window.__TW_TAURI_BRIDGE__;
}

function basenameForDisplay(path: string): string {
  const segments = path.split(/[/\\]/);
  return segments[segments.length - 1] || path;
}

function loadEvents(wiki: CalendarWikiAdapter): CalendarEvent[] {
  return wiki
    .listEventTitles()
    .map((title) => parseCalendarEvent(title, wiki.getFields(title) ?? {}))
    .filter((event): event is CalendarEvent => event !== null);
}

interface EventFormState {
  title: string;
  date: string;
  /** The last day of the event. */
  endDate: string;
  startTime: string;
  endTime: string;
  allDay: boolean;
  location: string;
  description: string;
  source: string;
  /** The times the dialog last filled in on its own, to tell them from the user's. */
  filled?: Pick<EventFormState, "startTime" | "endTime">;
}

const DAY_MS = 86_400_000;

/** Calendar-day arithmetic in UTC, so DST and two-digit years do not shift it. */
function addDays(dayKey: string, days: number): string {
  const time = Date.parse(dayKey) + days * DAY_MS;
  return Number.isNaN(time) ? dayKey : new Date(time).toISOString().slice(0, 10);
}

type EventStart = Pick<EventFormState, "date" | "startTime">;

/** Wall-clock time as if it were UTC, for the same reason as `addDays`. */
const wallTime = (date: string, time: string) => Date.parse(`${date}T${time}Z`);

/** Moves the start and takes the end along. `fromTime` is the last complete start time. */
export function moveStart(form: EventFormState, next: Partial<EventStart>, fromTime = form.startTime): EventFormState {
  const moved = { ...form, ...next };
  const shift = wallTime(moved.date, moved.startTime) - wallTime(form.date, fromTime);
  const end = wallTime(form.endDate, form.endTime) + shift;
  if (Number.isNaN(end)) {
    const days = (Date.parse(moved.date) - Date.parse(form.date)) / DAY_MS;
    return { ...moved, endDate: addDays(form.endDate, days) };
  }
  const [endDate, endTime] = new Date(end).toISOString().split("T") as [string, string];
  return { ...moved, endDate, endTime: endTime.slice(0, 5) };
}

const TIME_KEYS = ["date", "endDate", "startTime", "endTime", "allDay"] as const;

const sameTimes = (a: EventFormState, b: EventFormState) => TIME_KEYS.every((k) => a[k] === b[k]);

/** An all-day event can end on the day it starts; a timed one must end later. */
function endsTooEarly(form: EventFormState): boolean {
  if (form.allDay) return form.endDate < form.date;
  const end = `${form.endDate}T${form.endTime || form.startTime || "10:00"}`;
  return end <= `${form.date}T${form.startTime || "09:00"}`;
}

/** Today starts at the next full hour, at latest 23:00; other days at 09:00. */
function defaultTimes(date: string): Pick<EventFormState, "startTime" | "endTime"> {
  const now = new Date();
  if (date !== formatDayKeyLocal(now)) return { startTime: "09:00", endTime: "10:00" };
  const hour = Math.min(now.getHours() + 1, 23);
  const pad = (value: number) => String(value).padStart(2, "0");
  return { startTime: `${pad(hour)}:00`, endTime: hour === 23 ? "23:59" : `${pad(hour + 1)}:00` };
}

/** Sets the date of a new event. Times the user has not changed follow it. */
export function withDate(form: EventFormState, date: string): EventFormState {
  const untouched = form.startTime === form.filled?.startTime && form.endTime === form.filled.endTime;
  if (!untouched) return moveStart(form, { date });
  const filled = defaultTimes(date);
  return { ...moveStart(form, { date }), ...filled, filled };
}

export function blankForm(dayKey = formatDayKeyLocal(new Date())): EventFormState {
  const filled = defaultTimes(dayKey);
  return {
    title: "",
    date: dayKey,
    endDate: dayKey,
    ...filled,
    filled,
    allDay: false,
    location: "",
    description: "",
    source: "",
  };
}

/** Local "HH:mm" of a timed value (which may be UTC), or "" without a time. */
function localTime(value: string): string {
  const date = new Date(value);
  if (!value.includes("T") || Number.isNaN(date.getTime())) return "";
  return date.toTimeString().slice(0, 5);
}

export function formFromEvent(event: CalendarEvent): EventFormState {
  const date = event.allDay ? event.start.slice(0, 10) : dayKeyForEvent(event.start);
  // An all-day end is the day after the last one.
  const endDate = event.allDay ? addDays(event.end.slice(0, 10), -1) : dayKeyForEvent(event.end);
  return {
    title: event.title,
    date,
    endDate: endDate > date ? endDate : date,
    startTime: event.allDay ? "09:00" : localTime(event.start) || "09:00",
    endTime: event.allDay ? "10:00" : localTime(event.end) || "10:00",
    allDay: event.allDay,
    location: event.location,
    description: event.description,
    source: event.source,
  };
}

export function formToDraft(form: EventFormState, previous?: CalendarEvent | null): CalendarEventDraft {
  const title = form.title.trim() || "Untitled event";
  const before = previous ? formFromEvent(previous) : null;
  // An untouched time keeps its stored form: UTC marker, seconds.
  if (previous && before && sameTimes(form, before)) {
    return {
      title,
      start: previous.start,
      end: previous.end,
      allDay: previous.allDay,
      location: form.location.trim(),
      description: form.description,
      source: form.source.trim(),
    };
  }
  if (form.allDay) {
    return {
      title,
      start: form.date,
      end: addDays(form.endDate, 1),
      allDay: true,
      location: form.location.trim(),
      description: form.description,
      source: form.source.trim(),
    };
  }
  return {
    title,
    start: `${form.date}T${form.startTime || "09:00"}:00`,
    end: `${form.endDate}T${form.endTime || form.startTime || "10:00"}:00`,
    allDay: false,
    location: form.location.trim(),
    description: form.description,
    source: form.source.trim(),
  };
}

interface EventDialogProps {
  open: boolean;
  form: EventFormState;
  isEditing: boolean;
  /** The form as it opened on an existing event, or null for a new one. */
  opened: EventFormState | null;
  error: string | null;
  onChange: (form: EventFormState) => void;
  onCancel: () => void;
  onSubmit: (event: FormEvent) => void;
  onDelete?: () => void;
}

function EventDialog({
  open,
  form,
  isEditing,
  opened,
  error,
  onChange,
  onCancel,
  onSubmit,
  onDelete,
}: EventDialogProps): ReactElement {
  const lastTime = useRef(form.startTime);
  const changeStart = (next: Partial<EventStart>) => {
    // The time field reads "" while it is half typed.
    lastTime.current = form.startTime || lastTime.current;
    onChange(moveStart(form, next, lastTime.current));
  };
  // Untouched times keep their stored values, which can be in order when their clock times are not (autumn DST).
  const invalid = !(opened && sameTimes(form, opened)) && endsTooEarly(form);
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{isEditing ? "Edit event" : "New event"}</DialogTitle>
        </DialogHeader>
        <form className="flex min-h-0 flex-col" onSubmit={(e) => (invalid ? e.preventDefault() : onSubmit(e))}>
          <DialogBody className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-muted-foreground" htmlFor="cal-title">
                Title
              </label>
              <Input
                id="cal-title"
                autoFocus
                required
                value={form.title}
                onChange={(e) => onChange({ ...form, title: e.currentTarget.value })}
                placeholder="Team sync"
              />
            </div>

            <label className="flex items-center gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                checked={form.allDay}
                onChange={(e) => onChange({ ...form, allDay: e.currentTarget.checked })}
              />
              All day
            </label>

            <div className="flex gap-2">
              <div className="flex-1">
                <span className="mb-1 block text-xs font-semibold text-muted-foreground">Starts</span>
                <DateField
                  label="Starts"
                  onChange={(date) => (isEditing ? changeStart({ date }) : onChange(withDate(form, date)))}
                  value={form.date}
                />
              </div>
              {!form.allDay && (
                <div className="flex-1">
                  <label className="mb-1 block text-xs font-semibold text-muted-foreground" htmlFor="cal-start">
                    Start time
                  </label>
                  <Input
                    id="cal-start"
                    type="time"
                    value={form.startTime}
                    onChange={(e) => changeStart({ startTime: e.currentTarget.value })}
                  />
                </div>
              )}
            </div>

            <div className="flex gap-2">
              <div className="flex-1">
                <span className="mb-1 block text-xs font-semibold text-muted-foreground">Ends</span>
                <DateField
                  label="Ends"
                  min={form.date}
                  onChange={(endDate) => onChange({ ...form, endDate })}
                  value={form.endDate}
                />
              </div>
              {!form.allDay && (
                <div className="flex-1">
                  <label className="mb-1 block text-xs font-semibold text-muted-foreground" htmlFor="cal-end">
                    End time
                  </label>
                  <Input
                    id="cal-end"
                    type="time"
                    value={form.endTime}
                    onChange={(e) => onChange({ ...form, endTime: e.currentTarget.value })}
                  />
                </div>
              )}
            </div>
            {invalid ? (
              <p role="alert" className="text-xs text-destructive">
                End must be after start
              </p>
            ) : null}

            <div>
              <label className="mb-1 block text-xs font-semibold text-muted-foreground" htmlFor="cal-location">
                Location
              </label>
              <Input
                id="cal-location"
                value={form.location}
                onChange={(e) => onChange({ ...form, location: e.currentTarget.value })}
                placeholder="Optional"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-muted-foreground" htmlFor="cal-description">
                Description
              </label>
              <textarea
                id="cal-description"
                className="min-h-[72px] w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                value={form.description}
                onChange={(e) => onChange({ ...form, description: e.currentTarget.value })}
                placeholder="Optional"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-muted-foreground" htmlFor="cal-source">
                Calendar
              </label>
              <Input
                id="cal-source"
                value={form.source}
                onChange={(e) => onChange({ ...form, source: e.currentTarget.value })}
                placeholder="e.g. Work, Personal"
              />
            </div>

            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </DialogBody>
          <DialogFooter>
            {isEditing && onDelete ? (
              <Button type="button" variant="ghost" className="mr-auto text-destructive" onClick={onDelete}>
                Delete
              </Button>
            ) : null}
            <Button type="button" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit">{isEditing ? "Save" : "Create"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface ImportConfirmProps {
  paths: string[] | null;
  onCancel: () => void;
  onConfirm: () => void;
}

function ImportConfirmDialog({ paths, onCancel, onConfirm }: ImportConfirmProps): ReactElement {
  return (
    <Dialog open={paths !== null} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Import {paths?.length === 1 ? "1 calendar" : `${paths?.length ?? 0} calendars`}?</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <p className="mb-2 text-sm text-muted-foreground">
            Each event becomes a tiddler. An event's description can contain wikitext macros that run once imported —
            only import calendars you trust.
          </p>
          {paths ? (
            <ul className="m-0 max-h-40 list-none space-y-1 overflow-y-auto rounded-md border border-border bg-muted/50 p-3 text-sm">
              {paths.map((path) => (
                <li className="truncate" key={path} title={path}>
                  {basenameForDisplay(path)}
                </li>
              ))}
            </ul>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="button" onClick={onConfirm}>
            Import
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Event and reminder cards share one layout: a marker, then text on one margin. A narrow list stacks
 * the details and buttons under the title, with finger-sized targets; a wide one puts them on the right.
 * Those targets are in px because the app's rem is smaller than 16px.
 */
const CARD_ROW = "flex items-start gap-4 px-3 pb-2 @lg:gap-2.5 @lg:py-2.5";
const CARD_MARKER = "flex h-[44px] w-4 shrink-0 items-center justify-center @lg:h-5";
const CARD_BODY = "min-w-0 flex-1 @lg:flex @lg:items-start @lg:gap-3";
const CARD_TITLE =
  "block max-w-full min-w-0 cursor-pointer py-[calc((44px-1lh)/2)] text-left text-sm wrap-anywhere text-foreground hover:underline @lg:truncate @lg:py-0";
const CARD_ACTION = "h-[44px] px-2 py-0 text-xs @lg:h-7";

function EventCard({ event, onEdit }: { event: CalendarEvent; onEdit: (event: CalendarEvent) => void }): ReactElement {
  const color = colorForSource(event.source);
  const [status, setStatus] = useState<string | null>(null);

  const pushToGoogle = async () => {
    const bridge = getBridge();
    if (!bridge?.calendar_open_url) {
      setStatus("Google Calendar isn't available here.");
      return;
    }
    try {
      await bridge.calendar_open_url(buildGoogleCalendarUrl(event));
    } catch (error) {
      setStatus(`Couldn't open Google Calendar: ${String(error)}`);
    }
  };

  const exportIcs = async () => {
    const bridge = getBridge();
    if (!bridge?.calendar_export_ics_file) {
      setStatus("Exporting .ics isn't available here.");
      return;
    }
    try {
      await bridge.calendar_export_ics_file(icsFileNameForEvent(event), buildIcsForEvent(event));
      setStatus(null);
    } catch (error) {
      setStatus(`Couldn't export .ics: ${String(error)}`);
    }
  };

  return (
    <Card data-tiddly-part="calendar:event" className={CARD_ROW}>
      <span className={CARD_MARKER}>
        <CalendarDaysIcon aria-hidden style={{ color: color.dot }} />
      </span>
      <div className={CARD_BODY}>
        <div className="min-w-0 @lg:flex-1">
          <button type="button" className={cn(CARD_TITLE, "font-semibold")} onClick={() => onEdit(event)}>
            {event.title}
          </button>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span>{formatEventTimeRange(event)}</span>
            {event.location ? (
              <span className="flex min-w-0 items-center gap-1">
                <MapPin aria-hidden className="shrink-0" />
                {event.location}
              </span>
            ) : null}
            {event.source ? (
              <span className="flex items-center gap-1">
                <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: color.dot }} />
                {event.source}
              </span>
            ) : null}
          </div>
          {event.description ? (
            <div className="mt-1 line-clamp-2 text-xs text-muted-foreground">{event.description}</div>
          ) : null}
          {status ? <div className="mt-1 text-xs text-destructive">{status}</div> : null}
        </div>
        <div className="-ml-2 flex flex-wrap items-center gap-1.5 @lg:-my-1 @lg:ml-0 @lg:shrink-0">
          <Button type="button" variant="ghost" className={CARD_ACTION} onClick={() => void pushToGoogle()}>
            Google Calendar
          </Button>
          <Button type="button" variant="ghost" className={CARD_ACTION} onClick={() => void exportIcs()}>
            Export .ics
          </Button>
        </div>
      </div>
    </Card>
  );
}

function reminderWhen(item: CalendarItem): string {
  if (item.kind === "deadline") return deadlineLabel({ daysDelta: item.daysDelta } as AgendaEntry);
  if (!item.due) return "Unscheduled";
  const time = { hour: "numeric", minute: "2-digit" } as const;
  // Overdue and completed reminders are listed under Today, so the card names their own day.
  if (dayKeyForEvent(item.due) !== item.dayKey) {
    return new Date(item.due).toLocaleString(undefined, { month: "short", day: "numeric", ...time });
  }
  return new Date(item.due).toLocaleTimeString(undefined, time);
}

function ReminderCard({
  item,
  onToggleDone,
  onOpen,
}: {
  item: CalendarItem;
  onToggleDone: (id: string) => void;
  onOpen: (item: CalendarItem) => void;
}): ReactElement {
  const done = item.kind === "reminder" && item.done;
  return (
    <Card data-tiddly-part="calendar:reminder" className={cn(CARD_ROW, "border-dashed bg-muted/40 shadow-none")}>
      {item.kind === "reminder" ? (
        <label className={cn(CARD_MARKER, "-mx-[calc((44px-1rem)/2)] w-[44px] cursor-pointer")}>
          <input
            type="checkbox"
            className="size-4 cursor-pointer accent-primary"
            checked={done}
            aria-label={done ? `Restore reminder: ${item.text}` : `Mark reminder done: ${item.text}`}
            onChange={() => onToggleDone(item.id)}
          />
        </label>
      ) : (
        <span className={CARD_MARKER}>
          <BellIcon aria-hidden className="text-muted-foreground" />
        </span>
      )}
      <div className={CARD_BODY}>
        <button
          type="button"
          className={cn(CARD_TITLE, "@lg:flex-1", done && "text-muted-foreground line-through")}
          onClick={() => onOpen(item)}
        >
          {item.text}
        </button>
        <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground @lg:h-5">
          {item.overdue ? (
            <Badge className="border-transparent bg-destructive/15 text-destructive">
              {item.kind === "deadline" ? reminderWhen(item) : "Overdue"}
            </Badge>
          ) : null}
          {item.kind === "reminder" && item.recurring ? <RepeatIcon aria-label="Repeats" className="shrink-0" /> : null}
          {item.kind === "deadline" && item.overdue ? null : <span>{reminderWhen(item)}</span>}
        </div>
      </div>
    </Card>
  );
}

/**
 * A reload makes new objects, so a card is drawn again only when a value in them differs. JSON leaves the handlers
 * out: a card keeps the old ones, so they must not read state.
 */
const sameCard = (before: object, after: object) => JSON.stringify(before) === JSON.stringify(after);
const DrawnEventCard = memo(EventCard, sameCard);
const DrawnReminderCard = memo(ReminderCard, sameCard);

export const timeZone = () => new Intl.DateTimeFormat().resolvedOptions().timeZone;

function ViewHost({ title, mount }: { title: string; mount: CalendarWikiAdapter["mountView"] }): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => (ref.current ? mount(ref.current, title) : undefined), [title, mount]);
  return <div ref={ref} data-tiddly-part="calendar:view" />;
}

/** Tells an open Calendar page that a link to one of its views was followed. */
export const CALENDAR_VIEW_REQUESTED_EVENT = "tiddly-calendar:view-requested";

export interface CalendarPageProps {
  wiki: CalendarWikiAdapter;
}

export function CalendarPage({ wiki }: CalendarPageProps): ReactElement {
  const [refreshToken, setRefreshToken] = useState(0);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingTitle, setEditingTitle] = useState<string | null>(null);
  const [form, setForm] = useState<EventFormState>(blankForm());
  /** The form as the Edit dialog opened it, to tell the user's changes from those made meanwhile. */
  const [openedForm, setOpenedForm] = useState(form);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pendingImportPaths, setPendingImportPaths] = useState<string[] | null>(null);
  const [importMessage, setImportMessage] = useState<string | null>(null);
  const [activeSource, setActiveSource] = useState<string | "all">("all");
  const [activeView, setActiveView] = useState(() => wiki.takeRequestedView());
  /** `null` = closed, `"new"` = creating, else the reminder being edited. */
  const [editingReminder, setEditingReminder] = useState<ReminderV1 | "new" | null>(null);

  useEffect(() => {
    const showRequested = () => setActiveView(wiki.takeRequestedView());
    window.addEventListener(CALENDAR_VIEW_REQUESTED_EVENT, showRequested);
    return () => window.removeEventListener(CALENDAR_VIEW_REQUESTED_EVENT, showRequested);
  }, [wiki]);

  useEffect(() => {
    const handler = () => setRefreshToken((token) => token + 1);
    window.addEventListener("tiddly-calendar:changed", handler);
    return () => window.removeEventListener("tiddly-calendar:changed", handler);
  }, []);

  const events = useMemo(() => loadEvents(wiki), [wiki, refreshToken]);
  const views = useMemo(() => wiki.listViews(), [wiki, refreshToken]);
  const shownView = views.some((view) => view.title === activeView) ? activeView : null;
  const sources = useMemo(
    () => [...new Set(events.map((e) => e.source).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [events],
  );
  const visibleEvents = useMemo(
    () => (activeSource === "all" ? events : events.filter((e) => e.source === activeSource)),
    [events, activeSource],
  );
  const today = new Date();
  const remindersEnabled = wiki.remindersEnabled();
  const reminderStore = useMemo(() => wiki.readReminders(), [wiki, refreshToken]);
  // Reminders have no source, so a source filter hides them.
  const reminderItems = useMemo(
    () =>
      remindersEnabled && activeSource === "all"
        ? reminderCalendarItems(Object.values(reminderStore.items), wiki.deadlineWarnings(new Date()), new Date())
        : [],
    [wiki, remindersEnabled, reminderStore, activeSource],
  );
  const groups = useMemo(() => groupAgendaByDay(visibleEvents, reminderItems), [visibleEvents, reminderItems]);
  const reminderCount = reminderItems.filter((item) => item.kind === "reminder" && !item.done).length;
  const deadlineCount = reminderItems.filter((item) => item.kind === "deadline").length;

  const toggleReminderDone = (id: string) => {
    const store = wiki.readReminders();
    const reminder = store.items[id];
    if (!reminder) return;
    const next = reminder.done ? restoreReminder(reminder) : markReminderDone(reminder, new Date());
    wiki.writeReminders(upsertReminder(store, next));
    setRefreshToken((token) => token + 1);
  };

  const openReminderItem = (item: CalendarItem) => {
    const reminder = item.kind === "reminder" ? wiki.readReminders().items[item.id] : undefined;
    if (reminder) setEditingReminder(reminder);
    else if (item.linkedTiddler) wiki.navigate(item.linkedTiddler);
  };

  const saveReminder = (text: string, schedule: ReminderSchedule) => {
    const store = wiki.readReminders();
    const reminder: ReminderV1 =
      editingReminder && editingReminder !== "new"
        ? editReminder(editingReminder, text, schedule, new Date())
        : { id: generateReminderId(), text, schedule, createdAt: new Date().toISOString(), done: false };
    wiki.writeReminders(upsertReminder(store, reminder));
    setEditingReminder(null);
    setRefreshToken((token) => token + 1);
  };

  const openCreateDialog = () => {
    setEditingTitle(null);
    setForm(blankForm());
    setSaveError(null);
    setDialogOpen(true);
  };

  useEffect(() => {
    if (wiki.takeNewRequest()) openCreateDialog();
  }, [wiki, refreshToken]);

  const openEditDialog = (event: CalendarEvent) => {
    setEditingTitle(event.title);
    const opened = formFromEvent(event);
    setForm(opened);
    setOpenedForm(opened);
    setSaveError(null);
    setDialogOpen(true);
  };

  const closeDialog = () => setDialogOpen(false);

  const createEvent = () => {
    const draft = formToDraft(form);
    const title = uniqueEventTitle(draft.title, new Set(wiki.listTitles()));
    wiki.saveTiddler(title, toTiddlerFields({ ...draft, title }));
    return null;
  };

  /** Writes only what the user changed in the form. Returns why it saved nothing, or null. */
  const updateEvent = (from: string): string | null => {
    const event = parseCalendarEvent(from, wiki.getFields(from) ?? {});
    if (!event) return "This event was deleted or renamed while you were editing it. Nothing was saved.";
    const current = formFromEvent(event);
    const merged = applyEdits(openedForm, form, current);
    // The user's times over times changed meanwhile can put the end before the start.
    if (!sameTimes(form, openedForm) && endsTooEarly(merged)) return "End must be after start";
    const draft = formToDraft(merged, event);
    const title =
      form.title === openedForm.title ? from : uniqueEventTitle(draft.title, new Set(wiki.listTitles()), from);
    const fields = changedFields(
      toTiddlerFields({ ...formToDraft(current, event), uid: event.uid }),
      toTiddlerFields({ ...draft, uid: event.uid }),
    );
    // A renamed event keeps the UID that its old title gave it.
    if (title !== from) fields["calendar-uid"] = event.uid;
    wiki.saveTiddler(title, fields, from);
    if (title !== from) {
      wiki.deleteTiddler(from);
      wiki.relinkTiddler(from, title);
    }
    return null;
  };

  const handleSubmit = (formEvent: FormEvent) => {
    formEvent.preventDefault();
    const error = editingTitle ? updateEvent(editingTitle) : createEvent();
    if (error) {
      setSaveError(error);
      return;
    }
    setDialogOpen(false);
    setRefreshToken((token) => token + 1);
  };

  const handleDelete = () => {
    if (!editingTitle) return;
    wiki.deleteTiddler(editingTitle);
    setDialogOpen(false);
    setRefreshToken((token) => token + 1);
  };

  const startImport = async () => {
    const bridge = getBridge();
    if (!bridge?.pick_ics_files) {
      setImportMessage("Importing calendars isn't available here.");
      return;
    }
    try {
      const paths = await bridge.pick_ics_files();
      if (paths.length > 0) setPendingImportPaths(paths);
    } catch (error) {
      setImportMessage(`Couldn't open the file picker: ${String(error)}`);
    }
  };

  const confirmImport = async () => {
    const paths = pendingImportPaths;
    setPendingImportPaths(null);
    if (!paths) return;
    const bridge = getBridge();
    if (!bridge?.import_tiddler_files) {
      setImportMessage("Importing calendars isn't available here.");
      return;
    }
    try {
      const result = await bridge.import_tiddler_files(paths);
      if (result.imported.length > 0) {
        setImportMessage(`Imported ${result.imported.length} event${result.imported.length === 1 ? "" : "s"}.`);
        setRefreshToken((token) => token + 1);
      }
      if (result.errors.length > 0) {
        setImportMessage(`${result.errors.length} file(s) failed: ${result.errors.map((e) => e.message).join("; ")}`);
      }
    } catch (error) {
      setImportMessage(`Import failed: ${String(error)}`);
    }
  };

  const zone = timeZone();
  const clock = `${formatDayKeyLocal(today)} ${zone}`;
  // Typing in a dialog draws this page on each key, so the list is made again only when what it shows changes.
  const days = useMemo(
    () =>
      groups.map((group) => (
        <div key={group.dayKey} data-day={group.dayKey}>
          <div className="sticky top-0 z-10 -mx-1 mb-2 bg-background/95 px-1 py-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase backdrop-blur">
            {relativeDayLabel(group.dayKey, today)}
          </div>
          <div className="@container space-y-2">
            {group.entries.map((entry) =>
              entry.type === "event" ? (
                <DrawnEventCard key={entry.event.title} event={entry.event} onEdit={openEditDialog} />
              ) : (
                <DrawnReminderCard
                  key={`${entry.item.kind}:${entry.item.id}`}
                  item={entry.item}
                  onToggleDone={toggleReminderDone}
                  onOpen={openReminderItem}
                />
              ),
            )}
          </div>
        </div>
      )),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `clock` covers `today`; for the handlers see `sameCard`.
    [groups, clock],
  );

  return (
    <section className="mx-auto w-full max-w-[720px] bg-transparent p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-lg font-semibold text-foreground">Calendar</div>
          <div className="text-sm text-muted-foreground">
            {visibleEvents.length} event{visibleEvents.length === 1 ? "" : "s"}
            {reminderCount > 0 ? ` · ${reminderCount} reminder${reminderCount === 1 ? "" : "s"}` : ""}
            {deadlineCount > 0 ? ` · ${deadlineCount} deadline${deadlineCount === 1 ? "" : "s"}` : ""}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="ghost" onClick={() => void startImport()}>
            Import .ics
          </Button>
          {/* The Reminders tab has its own form. */}
          {remindersEnabled && shownView !== REMINDERS_TAB_TITLE ? (
            <Button type="button" variant="ghost" onClick={() => setEditingReminder("new")}>
              New reminder
            </Button>
          ) : null}
          <Button type="button" onClick={openCreateDialog}>
            New event
          </Button>
        </div>
      </div>

      {views.length > 0 ? (
        <div data-tiddly-part="calendar:tabs" className="mb-3">
          <Tabs className="gap-1 border-b border-border">
            <TabsTrigger active={shownView === null} onClick={() => setActiveView(null)}>
              Events
            </TabsTrigger>
            {views.map((view) => (
              <TabsTrigger key={view.title} active={shownView === view.title} onClick={() => setActiveView(view.title)}>
                {view.caption}
              </TabsTrigger>
            ))}
          </Tabs>
        </div>
      ) : null}

      {shownView ? <ViewHost title={shownView} mount={wiki.mountView} /> : null}

      {!shownView && sources.length > 0 ? (
        <div className="mb-3 flex flex-wrap gap-1.5">
          <button
            type="button"
            className={`rounded-full border px-2.5 py-1 text-xs ${activeSource === "all" ? "border-foreground text-foreground" : "border-border text-muted-foreground"}`}
            onClick={() => setActiveSource("all")}
          >
            All
          </button>
          {sources.map((source) => {
            const color = colorForSource(source);
            const active = activeSource === source;
            return (
              <button
                key={source}
                type="button"
                className="flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs"
                style={{
                  borderColor: active ? color.dot : "var(--border)",
                  color: active ? color.fg : undefined,
                }}
                onClick={() => setActiveSource(source)}
              >
                <span className="inline-block size-2 rounded-full" style={{ background: color.dot }} />
                {source}
              </button>
            );
          })}
        </div>
      ) : null}

      {!shownView && importMessage ? (
        <div className="mb-3 rounded border border-border bg-muted/50 p-2 text-xs text-muted-foreground">
          {importMessage}
        </div>
      ) : null}

      {shownView ? null : groups.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          No events yet. Create an event{remindersEnabled ? " or a reminder" : ""}, or import an .ics calendar.
        </div>
      ) : (
        // Cards read times in the local time zone, so another zone draws them all again.
        <div key={zone} className="space-y-5">
          {days}
        </div>
      )}

      <EventDialog
        open={dialogOpen}
        form={form}
        isEditing={editingTitle !== null}
        opened={editingTitle === null ? null : openedForm}
        error={saveError}
        onChange={setForm}
        onCancel={closeDialog}
        onSubmit={handleSubmit}
        onDelete={editingTitle ? handleDelete : undefined}
      />
      {editingReminder ? (
        <ScheduleEditorDialog
          open
          title={editingReminder === "new" ? "New reminder" : "Edit reminder"}
          initial={
            editingReminder === "new"
              ? defaultEditorState()
              : defaultEditorState(editingReminder.text, editingReminder.schedule)
          }
          onCancel={() => setEditingReminder(null)}
          onSave={saveReminder}
        />
      ) : null}
      <ImportConfirmDialog
        paths={pendingImportPaths}
        onCancel={() => setPendingImportPaths(null)}
        onConfirm={() => void confirmImport()}
      />
    </section>
  );
}
