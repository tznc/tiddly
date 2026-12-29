/**
 * Pure agenda builder: buckets items with `scheduled` / `deadline` fields into
 * days, following Org agenda rules. Overdue items and deadline warnings show
 * on today only; repeating dates show on every occurrence in the range.
 */
import type { OrgItem } from "../../../lib/types";
import {
  DEADLINE_FIELD,
  effectiveTodo,
  type Fields,
  isDoneKeyword,
  parseTimestamp,
  PRIORITY_FIELD,
  type Repeater,
  SCHEDULED_FIELD,
  shiftDate,
  type Timestamp,
  type TodoSequence,
} from "./org-core";

export type AgendaKind = "scheduled" | "deadline" | "scheduled-overdue" | "deadline-overdue" | "deadline-upcoming";

export type AgendaEntry = {
  title: string;
  kind: AgendaKind;
  todo: string;
  priority: string;
  time?: string;
  /** Days from the planning date to today (negative = overdue); 0 for on-date entries. */
  daysDelta: number;
  /** Set for a heading of an `.org` note; `title` is then the note. */
  heading?: OrgItem;
};

export type AgendaDay = { date: string; entries: AgendaEntry[] };

export type AgendaOptions = {
  start: string;
  days: number;
  today: string;
  seq: TodoSequence;
  /** Org's `org-deadline-warning-days`. */
  warningDays?: number;
};

const DAY_MS = 86_400_000;
const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00Z`) - Date.parse(`${from}T00:00Z`)) / DAY_MS);

const WARNING_UNIT_DAYS = { h: 0, d: 1, w: 7, m: 30, y: 365 } as const;
/** Steps a repeating date forward; bounded so a bad repeater can't loop forever. */
const MAX_STEPS = 5000;

/** A repeat at or before the first one on or after `from`, so that old dates need no walk. */
const repeatsBefore = (start: string, { value, unit }: Repeater, from: string): number => {
  if (unit === "h" || value <= 0 || from <= start) return 0;
  if (unit === "d" || unit === "w") return Math.ceil(daysBetween(start, from) / (value * (unit === "w" ? 7 : 1)));
  const month = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
  // One earlier, as a month's overflow can put a repeat in the month after its own.
  return Math.max(0, Math.floor((month(from) - month(start)) / (value * (unit === "y" ? 12 : 1))) - 1);
};

/** Every date in [from, to] on which `ts` occurs. */
const occurrences = (ts: Timestamp, from: string, to: string): string[] => {
  const out: string[] = [];
  const rep = ts.repeater;
  const skipped = rep ? repeatsBefore(ts.date, rep, from) : 0;
  let date = rep && skipped ? shiftDate(ts.date, skipped * rep.value, rep.unit) : ts.date;
  for (let n = skipped + 1; n <= skipped + MAX_STEPS && date <= to; n++) {
    if (date >= from) out.push(date);
    if (!rep || rep.unit === "h" || rep.value <= 0) break;
    // Counted from the first date: stepping from the last one would carry a month's overflow forward.
    date = shiftDate(ts.date, n * rep.value, rep.unit);
  }
  return out;
};

const str = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

type AgendaItem = { title: string; fields: Fields; heading?: OrgItem };

export const buildAgenda = (items: AgendaItem[], opts: AgendaOptions): AgendaDay[] => {
  const dates = Array.from({ length: opts.days }, (_, i) => shiftDate(opts.start, i, "d"));
  const end = dates[dates.length - 1] ?? opts.start;
  const buckets = new Map<string, AgendaEntry[]>(dates.map((d) => [d, []]));
  const todayInRange = buckets.has(opts.today);

  for (const { title, fields, heading } of items) {
    const todo = effectiveTodo(fields);
    if (isDoneKeyword(todo, opts.seq)) continue;
    const base = {
      title,
      heading,
      todo,
      priority: str(fields[PRIORITY_FIELD]),
    };
    const add = (date: string, entry: Omit<AgendaEntry, keyof typeof base>) =>
      buckets.get(date)?.push({ ...base, ...entry });

    for (const [field, kind] of [
      [SCHEDULED_FIELD, "scheduled"],
      [DEADLINE_FIELD, "deadline"],
    ] as const) {
      const ts = parseTimestamp(str(fields[field]));
      if (!ts) continue;
      const hits = occurrences(ts, opts.start, end);
      const delta = daysBetween(opts.today, ts.date);
      // A task stays overdue on a day it repeats; a note with no state has nothing to miss.
      const overdue = todayInRange && delta < 0 && (todo !== "" || !hits.includes(opts.today));
      for (const date of hits) {
        if (!(overdue && date === opts.today)) add(date, { kind, time: ts.time, daysDelta: 0 });
      }
      if (overdue) {
        add(opts.today, { kind: `${kind}-overdue`, daysDelta: delta });
      } else if (todayInRange && !hits.includes(opts.today) && kind === "deadline" && delta > 0) {
        const warn = ts.warning ? ts.warning.value * WARNING_UNIT_DAYS[ts.warning.unit] : (opts.warningDays ?? 14);
        if (delta <= warn) add(opts.today, { kind: "deadline-upcoming", daysDelta: delta });
      }
    }
  }

  // Most urgent first: overdue, then due on the day, then warnings.
  const kindRank: Record<AgendaKind, number> = {
    "deadline-overdue": 0,
    "scheduled-overdue": 1,
    deadline: 2,
    scheduled: 3,
    "deadline-upcoming": 4,
  };
  const rank = (e: AgendaEntry) => (e.priority ? e.priority.charCodeAt(0) : 0x7f);
  return dates.map((date) => ({
    date,
    entries: (buckets.get(date) ?? []).sort(
      (a, b) =>
        (a.time ? 0 : 1) - (b.time ? 0 : 1) ||
        (a.time ?? "").localeCompare(b.time ?? "") ||
        rank(a) - rank(b) ||
        kindRank[a.kind] - kindRank[b.kind] ||
        a.daysDelta - b.daysDelta ||
        a.title.localeCompare(b.title),
    ),
  }));
};

const dayCount = (days: number): string => `${days} ${days === 1 ? "day" : "days"}`;

/** Short label shown before an entry, in the spirit of Org's agenda leaders. */
export const entryLabel = (entry: AgendaEntry): string => {
  switch (entry.kind) {
    case "scheduled-overdue":
      return `Scheduled ${dayCount(-entry.daysDelta)} ago`;
    case "deadline-overdue":
    case "deadline-upcoming":
      return deadlineLabel(entry);
    default:
      return entry.time ?? (entry.kind === "deadline" ? "Deadline" : "Scheduled");
  }
};

/** The Monday on or before `date` (Org's default `org-agenda-start-on-weekday`). */
export const startOfWeek = (date: string): string => {
  const weekday = new Date(`${date}T00:00Z`).getUTCDay();
  return shiftDate(date, -((weekday + 6) % 7), "d");
};

/**
 * Open deadlines whose warning window (`-Nd`, else `warningDays`) covers
 * `today`, plus overdue ones: what Org's agenda flags on today's date.
 */
export const deadlineWarnings = (
  items: { title: string; fields: Fields }[],
  today: string,
  seq: TodoSequence,
  warningDays?: number,
): AgendaEntry[] =>
  buildAgenda(items, { start: today, days: 1, today, seq, warningDays })[0]
    .entries.filter((e) => e.kind.startsWith("deadline"))
    .sort((a, b) => a.daysDelta - b.daysDelta || a.title.localeCompare(b.title));

/** "Due in 3 days" style text for a deadline that is past or ahead. */
export const deadlineLabel = ({ daysDelta: d }: AgendaEntry): string =>
  d < 0 ? `Overdue by ${dayCount(-d)}` : d === 0 ? "Due today" : d === 1 ? "Due tomorrow" : `Due in ${dayCount(d)}`;
