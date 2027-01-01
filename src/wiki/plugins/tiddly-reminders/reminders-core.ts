/**
 * Pure JSON + scheduling helpers for the TiddlyWiki reminders store (`$:/plugins/tiddly-reminders/Store`).
 * Kept free of `$tw` so it can be unit-tested in Node. All "now" values are passed in explicitly.
 */

export const REMINDERS_STORE_TITLE = "$:/plugins/tiddly-reminders/Store" as const;
export const REMINDERS_VIEW_TITLE = "$:/plugins/tiddly-reminders/ui/RemindersView" as const;

export type ReminderScheduleOnce = { type: "once"; at: string };
/** Fires every `everyDays` days, starting at `anchorAt` (ISO datetime of the first occurrence). */
export type ReminderScheduleInterval = { type: "interval"; anchorAt: string; everyDays: number };
/** Fires on each of `daysOfWeek` (0 = Sunday … 6 = Saturday) at `time` ("HH:MM", 24h, local). */
export type ReminderScheduleWeekly = { type: "weekly"; time: string; daysOfWeek: number[] };
export type ReminderSchedule = ReminderScheduleOnce | ReminderScheduleInterval | ReminderScheduleWeekly;

export type ReminderV1 = {
  id: string;
  text: string;
  /** Optional tiddler this reminder is about; clicking the reminder navigates there. */
  linkedTiddler?: string;
  schedule: ReminderSchedule;
  createdAt: string;
  /** Only meaningful for `once` reminders — recurring reminders never set this. */
  done: boolean;
  doneAt?: string;
  /** When a recurring reminder was marked done, or its due time if marked early; advances the next occurrence. */
  lastCompletedAt?: string;
  /** When the current occurrence of a recurring reminder is due instead, after a snooze. */
  snoozedUntil?: string;
  /** The `snoozedUntil` and `lastCompletedAt` at the time of the snooze. */
  snoozedAt?: { until: string; lastCompletedAt?: string };
};

export type ReminderStoreV1 = {
  version: 1;
  items: Record<string, ReminderV1>;
};

export function emptyStore(): ReminderStoreV1 {
  return { version: 1, items: {} };
}

export function parseStore(raw: string | undefined | null): ReminderStoreV1 {
  if (!raw?.trim()) return emptyStore();
  try {
    const parsed = JSON.parse(raw) as Partial<ReminderStoreV1>;
    if (
      parsed &&
      parsed.version === 1 &&
      parsed.items &&
      typeof parsed.items === "object" &&
      !Array.isArray(parsed.items)
    ) {
      return { version: 1, items: parsed.items as Record<string, ReminderV1> };
    }
  } catch {
    /* invalid JSON — reset */
  }
  return emptyStore();
}

export function serializeStore(store: ReminderStoreV1): string {
  return JSON.stringify(store, null, 2);
}

let idCounter = 0;

export function generateReminderId(): string {
  idCounter += 1;
  return `r-${Date.now().toString(36)}-${idCounter.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function upsertReminder(store: ReminderStoreV1, reminder: ReminderV1): ReminderStoreV1 {
  return { version: 1, items: { ...store.items, [reminder.id]: reminder } };
}

export function removeReminder(store: ReminderStoreV1, id: string): ReminderStoreV1 {
  const nextItems = { ...store.items };
  delete nextItems[id];
  return { version: 1, items: nextItems };
}

export function listReminders(store: ReminderStoreV1): ReminderV1[] {
  return Object.values(store.items);
}

export function isRecurring(schedule: ReminderSchedule): boolean {
  return schedule.type !== "once";
}

/** Marking a `once` reminder done hides it permanently (until restored); recurring reminders advance instead. */
export function markReminderDone(reminder: ReminderV1, now: Date): ReminderV1 {
  if (reminder.schedule.type === "once") {
    return { ...reminder, done: true, doneAt: now.toISOString() };
  }
  const { snoozedUntil: _snoozedUntil, snoozedAt: _snoozedAt, ...rest } = reminder;
  // A tick before the due time completes the occurrence shown, so the next date must be after it.
  // The scheduled time counts here: a snoozed time would skip every occurrence before it.
  const due = computeDueDate(rest, now);
  const completed = due.getTime() > now.getTime() ? due : now;
  return { ...rest, lastCompletedAt: completed.toISOString() };
}

/** Delays a `once` reminder, or only the current occurrence of a recurring one. */
export function snoozeReminder(reminder: ReminderV1, until: string): ReminderV1 {
  if (reminder.schedule.type === "once") return { ...reminder, schedule: { type: "once", at: until } };
  return { ...reminder, snoozedUntil: until, snoozedAt: { until, lastCompletedAt: reminder.lastCompletedAt } };
}

/** The snooze, unless a later tick ended it: an older app version ticks without removing `snoozedUntil`. */
export function activeSnooze({ snoozedUntil, snoozedAt, lastCompletedAt }: ReminderV1): string | undefined {
  // Another version can snooze again without `snoozedAt`, and then it describes an earlier snooze.
  if (snoozedAt && snoozedAt.until === snoozedUntil) {
    return snoozedAt.lastCompletedAt === lastCompletedAt ? snoozedUntil : undefined;
  }
  return snoozedUntil && lastCompletedAt && snoozedUntil < lastCompletedAt ? undefined : snoozedUntil;
}

/** Undo `markReminderDone` — restores a completed `once` reminder, or resets a recurring reminder's cycle. */
export function restoreReminder(reminder: ReminderV1): ReminderV1 {
  if (reminder.schedule.type === "once") {
    const { doneAt: _doneAt, ...rest } = reminder;
    return { ...rest, done: false };
  }
  const { lastCompletedAt: _lastCompletedAt, ...rest } = reminder;
  return { ...rest };
}

/** Without seconds: the schedule editor drops them, and that is not a new date. */
function scheduleKey(schedule: ReminderSchedule): string {
  if (schedule.type === "once") return `once ${String(schedule.at).slice(0, 16)}`;
  if (schedule.type === "interval") return `interval ${String(schedule.anchorAt).slice(0, 16)} ${schedule.everyDays}`;
  return `weekly ${schedule.time} ${schedule.daysOfWeek.join()}`;
}

/** Applies an edit. A new schedule counts from now, and makes a completed reminder due again. */
export function editReminder(reminder: ReminderV1, text: string, schedule: ReminderSchedule, now: Date): ReminderV1 {
  if (scheduleKey(schedule) === scheduleKey(reminder.schedule)) return { ...reminder, text, schedule };
  const { snoozedUntil: _snoozedUntil, snoozedAt: _snoozedAt, ...rest } = reminder;
  const edited = { ...rest, text, schedule };
  if (!reminder.done) {
    // An early tick stored the due time of the old schedule.
    const early = Date.parse(edited.lastCompletedAt ?? "") > now.getTime();
    return early ? { ...edited, lastCompletedAt: now.toISOString() } : edited;
  }
  const { doneAt, ...open } = edited;
  // If it now repeats, the next date follows the completion, not the day it was created.
  return { ...open, done: false, lastCompletedAt: doneAt };
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function addHours(date: Date, hours: number): Date {
  return new Date(date.getTime() + hours * 60 * 60 * 1000);
}

function atTime(date: Date, hours: number, minutes: number): Date {
  const next = new Date(date);
  next.setHours(hours, minutes, 0, 0);
  return next;
}

/** `hh:mm` today, or tomorrow if that time has already passed. */
function atTimeOnOrAfter(now: Date, hours: number, minutes: number): Date {
  const candidate = atTime(now, hours, minutes);
  return candidate.getTime() > now.getTime() ? candidate : atTime(addDays(now, 1), hours, minutes);
}

function parseTimeOfDay(time: string): { hours: number; minutes: number } {
  const [h, m] = time.split(":").map((part) => Number(part));
  return { hours: Number.isFinite(h) ? h : 0, minutes: Number.isFinite(m) ? m : 0 };
}

/** First date/time strictly after `after` that lands on one of `daysOfWeek` at `hh:mm`. */
export function nextWeeklyOccurrence(daysOfWeek: number[], hours: number, minutes: number, after: Date): Date {
  for (let dayOffset = 0; dayOffset <= 7; dayOffset += 1) {
    const candidate = atTime(addDays(after, dayOffset), hours, minutes);
    if (daysOfWeek.includes(candidate.getDay()) && candidate.getTime() > after.getTime()) {
      return candidate;
    }
  }
  // Unreachable when daysOfWeek is non-empty (a week always contains a matching day).
  return after;
}

/**
 * The reminder's current due date. For recurring schedules this is the next occurrence after
 * `lastCompletedAt` (or the schedule's anchor/creation time if never completed) — independent of
 * `now`, so a long-untouched recurring reminder correctly reports as overdue rather than skipping
 * ahead to "the next one after today".
 */
export function computeDueDate(reminder: ReminderV1, _now: Date): Date {
  const snooze = activeSnooze(reminder);
  if (snooze) return new Date(snooze);
  const schedule = reminder.schedule;
  if (schedule.type === "once") {
    return new Date(schedule.at);
  }
  if (schedule.type === "interval") {
    const anchor = new Date(schedule.anchorAt);
    const stepMs = Math.max(1, schedule.everyDays) * 24 * 60 * 60 * 1000;
    const reference = reminder.lastCompletedAt ? new Date(reminder.lastCompletedAt) : null;
    if (!reference || anchor.getTime() > reference.getTime()) {
      return anchor;
    }
    const stepsNeeded = Math.ceil((reference.getTime() - anchor.getTime() + 1) / stepMs);
    return new Date(anchor.getTime() + stepsNeeded * stepMs);
  }
  // weekly
  const { hours, minutes } = parseTimeOfDay(schedule.time);
  const reference = reminder.lastCompletedAt ? new Date(reminder.lastCompletedAt) : new Date(reminder.createdAt);
  return nextWeeklyOccurrence(schedule.daysOfWeek, hours, minutes, reference);
}

function isSameCalendarDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export type ReminderBucket = "overdue" | "today" | "upcoming" | "completed";

export type GroupedReminders = Record<ReminderBucket, ReminderV1[]>;

export function groupReminders(items: ReminderV1[], now: Date): GroupedReminders {
  const groups: GroupedReminders = { overdue: [], today: [], upcoming: [], completed: [] };
  for (const item of items) {
    if (item.done) {
      groups.completed.push(item);
      continue;
    }
    const due = computeDueDate(item, now);
    if (isSameCalendarDay(due, now)) {
      groups.today.push(item);
    } else if (due.getTime() < now.getTime()) {
      groups.overdue.push(item);
    } else {
      groups.upcoming.push(item);
    }
  }
  groups.overdue.sort((a, b) => computeDueDate(a, now).getTime() - computeDueDate(b, now).getTime());
  groups.today.sort((a, b) => computeDueDate(a, now).getTime() - computeDueDate(b, now).getTime());
  groups.upcoming.sort((a, b) => computeDueDate(a, now).getTime() - computeDueDate(b, now).getTime());
  groups.completed.sort((a, b) => {
    const aTime = a.doneAt ?? a.lastCompletedAt ?? "";
    const bTime = b.doneAt ?? b.lastCompletedAt ?? "";
    return bTime.localeCompare(aTime);
  });
  return groups;
}

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

function formatTimeOfDay(hours: number, minutes: number): string {
  const period = hours >= 12 ? "PM" : "AM";
  const twelveHour = hours % 12 === 0 ? 12 : hours % 12;
  return `${twelveHour}:${String(minutes).padStart(2, "0")} ${period}`;
}

function formatDateTime(date: Date): string {
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatScheduleSummary(schedule: ReminderSchedule): string {
  if (schedule.type === "once") {
    const date = new Date(schedule.at);
    return Number.isNaN(date.getTime()) ? "Unscheduled" : formatDateTime(date);
  }
  if (schedule.type === "interval") {
    const { hours, minutes } = {
      hours: new Date(schedule.anchorAt).getHours(),
      minutes: new Date(schedule.anchorAt).getMinutes(),
    };
    const days = Math.max(1, schedule.everyDays);
    const cadence = days === 1 ? "Every day" : `Every ${days} days`;
    return `${cadence} at ${formatTimeOfDay(hours, minutes)}`;
  }
  const { hours, minutes } = parseTimeOfDay(schedule.time);
  const sorted = [...schedule.daysOfWeek].sort((a, b) => a - b);
  const isWeekdays = sorted.length === 5 && sorted.every((d, i) => d === i + 1);
  const isEveryDay = sorted.length === 7;
  const dayLabel = isEveryDay
    ? "Every day"
    : isWeekdays
      ? "Every weekday"
      : `Every ${sorted.map((d) => WEEKDAY_LABELS[d]).join(", ")}`;
  return `${dayLabel} at ${formatTimeOfDay(hours, minutes)}`;
}

/** "Done Today, 2:23 PM", or "Done Dec 23, 2026" for another day. `null` when `doneAt` can't be read. */
export function formatDoneSummary(doneAt: string | undefined, now: Date): string | null {
  const date = new Date(doneAt ?? "");
  if (Number.isNaN(date.getTime())) return null;
  return isSameCalendarDay(date, now)
    ? `Done Today, ${date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`
    : `Done ${date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`;
}

/** Reminders that are due now (overdue or due today) — used for the sidebar badge count. */
export function countActiveReminders(items: ReminderV1[], now: Date): number {
  const groups = groupReminders(items, now);
  return groups.overdue.length + groups.today.length;
}

export type QuickPreset = {
  id: string;
  label: string;
  build: (now: Date) => ReminderSchedule;
};

export const QUICK_PRESETS: QuickPreset[] = [
  {
    id: "later-today",
    label: "Later today",
    build: (now) => ({ type: "once", at: addHours(now, 3).toISOString() }),
  },
  {
    id: "this-evening",
    label: "This evening",
    build: (now) => ({ type: "once", at: atTimeOnOrAfter(now, 18, 0).toISOString() }),
  },
  {
    id: "tomorrow",
    label: "Tomorrow morning",
    build: (now) => ({ type: "once", at: atTime(addDays(now, 1), 9, 0).toISOString() }),
  },
  {
    id: "next-week",
    label: "Next week",
    build: (now) => ({ type: "once", at: atTime(addDays(now, 7), 9, 0).toISOString() }),
  },
  {
    id: "every-day",
    label: "Every day",
    build: (now) => ({ type: "interval", anchorAt: atTime(addDays(now, 1), 9, 0).toISOString(), everyDays: 1 }),
  },
  {
    id: "weekdays",
    label: "Every weekday",
    build: () => ({ type: "weekly", time: "09:00", daysOfWeek: [1, 2, 3, 4, 5] }),
  },
  {
    id: "weekly",
    label: "Every week",
    build: (now) => ({ type: "weekly", time: "09:00", daysOfWeek: [now.getDay()] }),
  },
];

/** The presets whose label is true at `now`. The first one is what Enter and Save use. */
export function quickPresets(now: Date): QuickPreset[] {
  return QUICK_PRESETS.filter((preset) => {
    if (preset.id === "this-evening") return now.getHours() < 18;
    if (preset.id === "later-today") return isSameCalendarDay(addHours(now, 3), now);
    return true;
  });
}
