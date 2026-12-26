//@ lean-module calendar-core

/**
 * Pure calendar-event helpers for tiddly-calendar: tiddler <-> event field mapping,
 * day grouping for the agenda ("sunrise"-style) view, and Google Calendar / .ics
 * builders. Kept free of `$tw` and DOM so it can be unit-tested in Node.
 */

export const CALENDAR_EVENT_TAG = "CalendarEvent" as const;
export const CALENDAR_VIEW_TITLE = "$:/plugins/tiddly-calendar/ui/CalendarView" as const;

const FIELD_UID = "calendar-uid";
const FIELD_START = "calendar-start";
const FIELD_END = "calendar-end";
const FIELD_ALL_DAY = "calendar-all-day";
const FIELD_LOCATION = "calendar-location";
const FIELD_STATUS = "calendar-status";
const FIELD_ORGANIZER = "calendar-organizer";
const FIELD_RRULE = "calendar-rrule";
const FIELD_SOURCE = "calendar-source";

export interface CalendarEvent {
  /** Tiddler title -- also the display summary. */
  title: string;
  uid: string;
  start: string;
  end: string;
  allDay: boolean;
  location: string;
  description: string;
  status: string;
  organizer: string;
  rrule: string;
  source: string;
}

export interface CalendarEventDraft {
  title: string;
  uid?: string;
  start: string;
  end: string;
  allDay: boolean;
  location?: string;
  description?: string;
  status?: string;
  organizer?: string;
  rrule?: string;
  source?: string;
}

/** Deterministic slug for stable synthetic UIDs (no randomness -> testable). */
function slugify(value: string): string {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "event";
}

export function synthesizeUid(title: string): string {
  return `${slugify(title)}@tiddly.local`;
}

function fieldString(fields: Record<string, unknown>, name: string): string {
  const value = fields[name];
  return typeof value === "string" ? value : "";
}

/**
 * Reads a tiddler's fields into a `CalendarEvent`, or `null` if it isn't a
 * calendar event (missing `calendar-start`). Tolerant of missing end / uid.
 */
export function parseCalendarEvent(title: string, fields: Record<string, unknown>): CalendarEvent | null {
  const start = fieldString(fields, FIELD_START);
  if (!start) return null;
  const allDay = fieldString(fields, FIELD_ALL_DAY) === "yes";
  const uid = fieldString(fields, FIELD_UID) || synthesizeUid(title);
  const end = fieldString(fields, FIELD_END) || defaultEnd(start, allDay);
  return {
    title,
    uid,
    start,
    end,
    allDay,
    location: fieldString(fields, FIELD_LOCATION),
    description: typeof fields.text === "string" ? fields.text : "",
    status: fieldString(fields, FIELD_STATUS),
    organizer: fieldString(fields, FIELD_ORGANIZER),
    rrule: fieldString(fields, FIELD_RRULE),
    source: fieldString(fields, FIELD_SOURCE),
  };
}

/** Inverse of `parseCalendarEvent` -- fields to save via `wiki.addTiddler`. */
export function toTiddlerFields(draft: CalendarEventDraft): Record<string, string> {
  const fields: Record<string, string> = {
    tags: `[[${CALENDAR_EVENT_TAG}]]`,
    type: "text/vnd.tiddlywiki",
    [FIELD_UID]: draft.uid || synthesizeUid(draft.title),
    [FIELD_START]: draft.start,
    [FIELD_END]: draft.end,
    [FIELD_ALL_DAY]: draft.allDay ? "yes" : "no",
    text: draft.description ?? "",
  };
  if (draft.location) fields[FIELD_LOCATION] = draft.location;
  if (draft.status) fields[FIELD_STATUS] = draft.status;
  if (draft.organizer) fields[FIELD_ORGANIZER] = draft.organizer;
  if (draft.rrule) fields[FIELD_RRULE] = draft.rrule;
  if (draft.source) fields[FIELD_SOURCE] = draft.source;
  return fields;
}

/** `current`, with the values that differ between `base` and `edited` taken from `edited`. */
export function applyEdits<T extends object>(base: T, edited: T, current: T): T {
  const result = { ...current };
  for (const key of Object.keys(edited) as (keyof T)[]) {
    if (edited[key] !== base[key]) result[key] = edited[key];
  }
  return result;
}

/** The fields to write to turn `before` into `after`; an empty string clears one. */
export function changedFields(before: Record<string, string>, after: Record<string, string>): Record<string, string> {
  const names = Object.keys({ ...before, ...after }).filter((name) => before[name] !== after[name]);
  return Object.fromEntries(names.map((name) => [name, after[name] ?? ""]));
}

/** Dedupes `base` against `existingTitles`, ignoring a collision with `ignoreTitle` itself
 * (the tiddler being edited/renamed back to its own title). */
export function uniqueEventTitle(
  base: string,
  existingTitles: ReadonlySet<string>,
  ignoreTitle?: string | null,
): string {
  //@ verify
  //@ type counter nat
  //@ ensures !existingTitles.has(\result) || \result === ignoreTitle
  //@ ensures !existingTitles.has(base) ==> \result === base
  if (base === ignoreTitle || !existingTitles.has(base)) return base;
  let counter = 2;
  let candidate = `${base} (${counter})`;
  while (candidate !== ignoreTitle && existingTitles.has(candidate)) {
    //@ invariant candidate === base + " (" + counter + ")"
    //@ decreases takenFrom(existingTitles, base + " (", ")", counter)
    counter += 1;
    candidate = `${base} (${counter})`;
  }
  return candidate;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function formatDayKeyLocal(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** All-day values are floating dates (no timezone); timed values convert to local. */
export function dayKeyForEvent(value: string): string {
  if (!value.includes("T")) return value.slice(0, 10);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  return formatDayKeyLocal(date);
}

function addDaysToDayKey(dayKey: string, days: number): string {
  const [y, m, d] = dayKey.split("-").map(Number);
  const date = new Date(y, (m ?? 1) - 1, (d ?? 1) + days);
  return formatDayKeyLocal(date);
}

function defaultEnd(start: string, allDay: boolean): string {
  if (allDay) return addDaysToDayKey(dayKeyForEvent(start), 1);
  const date = new Date(start);
  if (Number.isNaN(date.getTime())) return start;
  date.setHours(date.getHours() + 1);
  return start.includes("Z") ? date.toISOString().replace(/\.\d+Z$/, "Z") : toFloatingIso(date);
}

function toFloatingIso(date: Date): string {
  return `${formatDayKeyLocal(date)}T${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

export interface DayGroup {
  dayKey: string;
  events: CalendarEvent[];
}

/** Groups events by local day, all-day events first within a day, then by start time. */
export function groupEventsByDay(events: CalendarEvent[]): DayGroup[] {
  const byDay = new Map<string, CalendarEvent[]>();
  for (const event of events) {
    const key = dayKeyForEvent(event.start);
    const bucket = byDay.get(key);
    if (bucket) bucket.push(event);
    else byDay.set(key, [event]);
  }
  const groups: DayGroup[] = [...byDay.entries()].map(([dayKey, dayEvents]) => ({
    dayKey,
    events: [...dayEvents].sort((a, b) => {
      if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
      return a.start.localeCompare(b.start) || a.title.localeCompare(b.title);
    }),
  }));
  groups.sort((a, b) => a.dayKey.localeCompare(b.dayKey));
  return groups;
}

const WEEKDAY_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function dateFromDayKey(dayKey: string): Date {
  const [y, m, d] = dayKey.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

/** "Today" / "Tomorrow" / "Yesterday" / weekday name (within a week) / "Wed, Jan 14", with the year when it is not this one. */
export function relativeDayLabel(dayKey: string, today: Date): string {
  const todayKey = formatDayKeyLocal(today);
  if (dayKey === todayKey) return "Today";
  const diffDays = Math.round((dateFromDayKey(dayKey).getTime() - dateFromDayKey(todayKey).getTime()) / 86_400_000);
  if (diffDays === 1) return "Tomorrow";
  if (diffDays === -1) return "Yesterday";
  const date = dateFromDayKey(dayKey);
  if (diffDays > 1 && diffDays < 7) return WEEKDAY_LONG[date.getDay()];
  const year = date.getFullYear() === today.getFullYear() ? "" : `, ${date.getFullYear()}`;
  return `${WEEKDAY_LONG[date.getDay()].slice(0, 3)}, ${MONTH_SHORT[date.getMonth()]} ${date.getDate()}${year}`;
}

function formatClock(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  let hours = date.getHours();
  const minutes = date.getMinutes();
  const suffix = hours >= 12 ? "PM" : "AM";
  hours = hours % 12 || 12;
  return minutes === 0 ? `${hours} ${suffix}` : `${hours}:${pad2(minutes)} ${suffix}`;
}

/** The last day an event runs on, never before its start day. */
export function lastDayKey({ start, end, allDay }: CalendarEventDraft): string {
  const startKey = dayKeyForEvent(start);
  const time = new Date(end).getTime();
  let key = dayKeyForEvent(end);
  // An all-day end is the day after the last one.
  if (allDay) key = addDaysToDayKey(key, -1);
  // A timed end at 00:00 belongs to the day before.
  else if (end.includes("T") && !Number.isNaN(time)) key = formatDayKeyLocal(new Date(time - 1));
  return key > startKey ? key : startKey;
}

export function formatEventTimeRange(event: CalendarEvent): string {
  const lastKey = lastDayKey(event);
  const last = dateFromDayKey(lastKey);
  const until =
    lastKey > dayKeyForEvent(event.start) ? `, until ${MONTH_SHORT[last.getMonth()]} ${last.getDate()}` : "";
  if (event.allDay) return `All day${until}`;
  const start = formatClock(event.start);
  const end = formatClock(event.end);
  return `${!end || end === start ? start : `${start} \u2013 ${end}`}${until}`;
}

export interface SourceColor {
  dot: string;
  bg: string;
  fg: string;
}

const PALETTE: SourceColor[] = [
  { dot: "#3b82f6", bg: "rgba(59,130,246,0.10)", fg: "#1d4ed8" },
  { dot: "#f59e0b", bg: "rgba(245,158,11,0.10)", fg: "#b45309" },
  { dot: "#10b981", bg: "rgba(16,185,129,0.10)", fg: "#047857" },
  { dot: "#ec4899", bg: "rgba(236,72,153,0.10)", fg: "#be185d" },
  { dot: "#8b5cf6", bg: "rgba(139,92,246,0.10)", fg: "#6d28d9" },
  { dot: "#06b6d4", bg: "rgba(6,182,212,0.10)", fg: "#0e7490" },
  { dot: "#ef4444", bg: "rgba(239,68,68,0.10)", fg: "#b91c1c" },
];

function hashString(value: string): number {
  let hash = 5381;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 33) ^ value.charCodeAt(i);
  }
  return Math.abs(hash);
}

export function colorForSource(source: string): SourceColor {
  const key = source.trim() || "Tiddly";
  return PALETTE[hashString(key) % PALETTE.length];
}

/** Strips separators and fractions. A trailing `Z` stays; a time without one stays floating. */
function toCompactDateTime(value: string): string {
  return value.replace(/[-:]/g, "").replace(/\.\d+/, "");
}

function toCompactDate(value: string): string {
  return value.slice(0, 10).replace(/-/g, "");
}

/**
 * Builds a Google Calendar "quick add" URL. UTC times keep their `Z`; Google
 * reads bare `dates` as the viewer's local time.
 */
export function buildGoogleCalendarUrl(event: CalendarEvent): string {
  const dates = event.allDay
    ? `${toCompactDate(event.start)}/${toCompactDate(event.end)}`
    : `${toCompactDateTime(event.start)}/${toCompactDateTime(event.end)}`;
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: event.title,
    dates,
  });
  if (event.description) params.set("details", event.description);
  if (event.location) params.set("location", event.location);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function escapeIcsText(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
}

function toIcsUtcStamp(date: Date): string {
  return `${date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z")}`;
}

function foldIcsLine(line: string): string {
  // RFC 5545 recommends folding lines longer than 75 octets; not required for
  // correctness with modern calendar clients, so left unfolded for simplicity.
  return line;
}

/** Serializes a single event to a standalone `.ics` (VCALENDAR + one VEVENT). */
export function buildIcsForEvent(event: CalendarEvent, now: Date = new Date()): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Tiddly//Calendar//EN", "BEGIN:VEVENT"];
  lines.push(`UID:${event.uid}`);
  lines.push(`DTSTAMP:${toIcsUtcStamp(now)}`);
  lines.push(
    event.allDay ? `DTSTART;VALUE=DATE:${toCompactDate(event.start)}` : `DTSTART:${toCompactDateTime(event.start)}`,
  );
  lines.push(event.allDay ? `DTEND;VALUE=DATE:${toCompactDate(event.end)}` : `DTEND:${toCompactDateTime(event.end)}`);
  lines.push(`SUMMARY:${escapeIcsText(event.title)}`);
  if (event.location) lines.push(`LOCATION:${escapeIcsText(event.location)}`);
  if (event.description) lines.push(`DESCRIPTION:${escapeIcsText(event.description)}`);
  if (event.status) lines.push(`STATUS:${event.status.toUpperCase()}`);
  lines.push("END:VEVENT", "END:VCALENDAR");
  return lines.map(foldIcsLine).join("\r\n") + "\r\n";
}

/** Filename for a single-event `.ics` export -- ASCII-safe, no path separators. */
export function icsFileNameForEvent(event: CalendarEvent): string {
  const base = slugify(event.title).slice(0, 60) || "event";
  return `${base}.ics`;
}
