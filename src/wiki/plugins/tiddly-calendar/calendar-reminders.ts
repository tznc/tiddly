/**
 * Places reminders and org deadline warnings on the calendar agenda.
 * Pure: "now" is passed in, so it can be unit-tested in Node.
 */
import type { AgendaEntry } from "../tiddly-org/agenda-core";
import { computeDueDate, isRecurring, type ReminderV1 } from "../tiddly-reminders/reminders-core";
import { type CalendarEvent, dayKeyForEvent } from "./calendar-core";

interface ItemBase {
  id: string;
  text: string;
  linkedTiddler?: string;
  /** Local day the item is shown on; overdue items are pinned to today. */
  dayKey: string;
  overdue: boolean;
}

export interface CalendarReminderItem extends ItemBase {
  kind: "reminder";
  /** ISO time of the next occurrence; `null` when the stored date can't be read. */
  due: string | null;
  done: boolean;
  recurring: boolean;
}

export interface CalendarDeadlineItem extends ItemBase {
  kind: "deadline";
  linkedTiddler: string;
  daysDelta: number;
}

export type CalendarItem = CalendarReminderItem | CalendarDeadlineItem;

const localDayKey = (date: Date) => dayKeyForEvent(date.toISOString());

const addDays = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

/** Open reminders on their next due day, once-reminders completed today, and deadline warnings. */
export function reminderCalendarItems(reminders: ReminderV1[], deadlines: AgendaEntry[], now: Date): CalendarItem[] {
  const today = localDayKey(now);
  const items: CalendarItem[] = [];
  for (const r of reminders) {
    const dueDate = computeDueDate(r, now);
    const due = Number.isNaN(dueDate.getTime()) ? null : dueDate.toISOString();
    const base = {
      kind: "reminder" as const,
      id: r.id,
      text: r.text,
      linkedTiddler: r.linkedTiddler,
      recurring: isRecurring(r.schedule),
      due,
    };
    if (r.done) {
      if (r.doneAt && dayKeyForEvent(String(r.doneAt)) === today) {
        items.push({ ...base, dayKey: today, overdue: false, done: true });
      }
      continue;
    }
    const dueDay = due ? localDayKey(dueDate) : today;
    const overdue = dueDay < today;
    items.push({ ...base, dayKey: overdue ? today : dueDay, overdue, done: false });
  }
  for (const d of deadlines) {
    const overdue = d.daysDelta < 0;
    items.push({
      kind: "deadline",
      id: d.title,
      text: d.title,
      linkedTiddler: d.title,
      daysDelta: d.daysDelta,
      dayKey: overdue ? today : localDayKey(addDays(now, d.daysDelta)),
      overdue,
    });
  }
  return items;
}

export type AgendaRow = { type: "event"; event: CalendarEvent } | { type: "reminder"; item: CalendarItem };

export interface AgendaDayGroup {
  dayKey: string;
  entries: AgendaRow[];
}

/** 0 = overdue, 1 = untimed (all-day events, deadlines, unscheduled reminders), 2 = timed. */
function rank(row: AgendaRow): number {
  if (row.type === "event") return row.event.allDay ? 1 : 2;
  if (row.item.overdue) return 0;
  return row.item.kind === "deadline" || !row.item.due ? 1 : 2;
}

function time(row: AgendaRow): number {
  if (row.type === "event") return row.event.allDay ? 0 : new Date(row.event.start).getTime();
  return row.item.kind === "reminder" && row.item.due ? new Date(row.item.due).getTime() : 0;
}

const label = (row: AgendaRow) => (row.type === "event" ? row.event.title : row.item.text);

/** Day groups of events and reminders, in day order; see `rank` for order within a day. */
export function groupAgendaByDay(events: CalendarEvent[], items: CalendarItem[]): AgendaDayGroup[] {
  const byDay = new Map<string, AgendaRow[]>();
  const add = (dayKey: string, row: AgendaRow) => byDay.set(dayKey, [...(byDay.get(dayKey) ?? []), row]);
  for (const event of events) add(dayKeyForEvent(event.start), { type: "event", event });
  for (const item of items) add(item.dayKey, { type: "reminder", item });
  return [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dayKey, rows]) => ({
      dayKey,
      entries: rows.sort((a, b) => rank(a) - rank(b) || time(a) - time(b) || label(a).localeCompare(label(b))),
    }));
}
