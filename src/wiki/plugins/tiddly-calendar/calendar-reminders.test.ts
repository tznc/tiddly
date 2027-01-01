import { describe, expect, it } from "vitest";

import type { AgendaEntry } from "../tiddly-org/agenda-core";
import type { ReminderV1 } from "../tiddly-reminders/reminders-core";
import type { CalendarEvent } from "./calendar-core";
import { groupAgendaByDay, isPast, reminderCalendarItems } from "./calendar-reminders";

const MONDAY_AUG_10_NOON_LOCAL = new Date(2026, 7, 10, 12, 0);
const local = (d: number, h: number, m = 0) => new Date(2026, 7, d, h, m).toISOString();

function reminder(overrides: Partial<ReminderV1> = {}): ReminderV1 {
  return {
    id: "r1",
    text: "Call Sam",
    schedule: { type: "once", at: local(12, 9) },
    createdAt: local(1, 9),
    done: false,
    ...overrides,
  };
}

function deadline(overrides: Partial<AgendaEntry> = {}): AgendaEntry {
  return { title: "Report", kind: "deadline", todo: "TODO", priority: "", daysDelta: 2, ...overrides };
}

function event(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    title: "Standup",
    uid: "standup@tiddly.local",
    start: "2026-08-10T10:00:00",
    end: "2026-08-10T10:15:00",
    allDay: false,
    location: "",
    description: "",
    status: "",
    organizer: "",
    rrule: "",
    source: "",
    ...overrides,
  };
}

describe("reminderCalendarItems", () => {
  it("places an open reminder on the local day it is due", () => {
    const [item] = reminderCalendarItems([reminder()], [], MONDAY_AUG_10_NOON_LOCAL);
    expect(item).toMatchObject({
      kind: "reminder",
      id: "r1",
      text: "Call Sam",
      dayKey: "2026-08-12",
      overdue: false,
      done: false,
      due: local(12, 9),
    });
  });

  it("pins overdue reminders to today and flags them", () => {
    const [item] = reminderCalendarItems(
      [reminder({ schedule: { type: "once", at: local(7, 9) } })],
      [],
      MONDAY_AUG_10_NOON_LOCAL,
    );
    expect(item).toMatchObject({ dayKey: "2026-08-10", overdue: true });
  });

  it("does not flag a reminder due earlier today as overdue", () => {
    const [item] = reminderCalendarItems(
      [reminder({ schedule: { type: "once", at: local(10, 8) } })],
      [],
      MONDAY_AUG_10_NOON_LOCAL,
    );
    expect(item).toMatchObject({ dayKey: "2026-08-10", overdue: false });
  });

  it("shows only the next occurrence of a recurring reminder", () => {
    const items = reminderCalendarItems(
      [reminder({ schedule: { type: "interval", anchorAt: local(11, 9), everyDays: 1 } })],
      [],
      MONDAY_AUG_10_NOON_LOCAL,
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ dayKey: "2026-08-11", recurring: true });
  });

  it("keeps once-reminders completed today on today, and hides older completions", () => {
    const items = reminderCalendarItems(
      [
        reminder({ id: "today", done: true, doneAt: local(10, 11) }),
        reminder({ id: "old", done: true, doneAt: local(9, 11) }),
      ],
      [],
      MONDAY_AUG_10_NOON_LOCAL,
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: "today", dayKey: "2026-08-10", done: true, overdue: false });
  });

  it("shows a reminder with an unreadable date on today, without a time", () => {
    const items = reminderCalendarItems(
      [reminder({ schedule: { type: "once", at: "next tuesday" } })],
      [],
      MONDAY_AUG_10_NOON_LOCAL,
    );
    expect(items).toEqual([
      expect.objectContaining({ id: "r1", dayKey: "2026-08-10", due: null, overdue: false, done: false }),
    ]);
  });

  it("hides a completed reminder with an unreadable completion time", () => {
    const unreadable = ["Tuesday", 1754820000 as unknown as string];
    for (const doneAt of unreadable) {
      expect(reminderCalendarItems([reminder({ done: true, doneAt })], [], MONDAY_AUG_10_NOON_LOCAL)).toEqual([]);
    }
  });

  it("places deadline warnings on their deadline date, overdue ones on today", () => {
    const items = reminderCalendarItems(
      [],
      [deadline({ daysDelta: 2 }), deadline({ title: "Late", daysDelta: -3 })],
      MONDAY_AUG_10_NOON_LOCAL,
    );
    expect(items).toEqual([
      expect.objectContaining({
        kind: "deadline",
        id: "Report",
        linkedTiddler: "Report",
        dayKey: "2026-08-12",
        overdue: false,
      }),
      expect.objectContaining({ kind: "deadline", id: "Late", dayKey: "2026-08-10", overdue: true }),
    ]);
  });
});

describe("groupAgendaByDay", () => {
  it("merges events and reminders into sorted day groups", () => {
    const items = reminderCalendarItems([reminder()], [], MONDAY_AUG_10_NOON_LOCAL);
    const groups = groupAgendaByDay([event()], items);
    expect(groups.map((g) => g.dayKey)).toEqual(["2026-08-10", "2026-08-12"]);
    expect(groups[1].entries).toEqual([{ type: "reminder", item: items[0] }]);
  });

  it("orders a day: overdue, then all-day and deadlines, then timed entries by time", () => {
    const items = reminderCalendarItems(
      [
        reminder({ id: "late", text: "Late", schedule: { type: "once", at: local(3, 9) } }),
        reminder({ id: "noon", text: "Noon", schedule: { type: "once", at: local(10, 12, 30) } }),
        reminder({ id: "early", text: "Early", schedule: { type: "once", at: local(10, 9) } }),
      ],
      [deadline({ daysDelta: 0 })],
      MONDAY_AUG_10_NOON_LOCAL,
    );
    const groups = groupAgendaByDay(
      [event(), event({ title: "Holiday", start: "2026-08-10", end: "2026-08-11", allDay: true })],
      items,
    );
    expect(groups).toHaveLength(1);
    const labels = groups[0].entries.map((e) => (e.type === "event" ? e.event.title : e.item.text));
    expect(labels).toEqual(["Late", "Holiday", "Report", "Early", "Standup", "Noon"]);
  });

  it("lists an event that started earlier and still runs under today", () => {
    const allDay = (title: string, start: string, end: string) => event({ title, start, end, allDay: true });
    const groups = groupAgendaByDay(
      [
        allDay("Conference", "2026-08-09", "2026-08-12"),
        allDay("Over", "2026-08-08", "2026-08-10"),
        allDay("Later", "2026-08-11", "2026-08-13"),
        event({ title: "Night shift", start: "2026-08-09T22:00:00", end: "2026-08-10T06:00:00" }),
      ],
      [],
      "2026-08-10",
    );
    expect(groups.map((g) => [g.dayKey, g.entries.map((e) => e.type === "event" && e.event.title)])).toEqual([
      ["2026-08-08", ["Over"]],
      ["2026-08-10", ["Conference", "Night shift"]],
      ["2026-08-11", ["Later"]],
    ]);
  });

  it("keeps a recurring event under its start day", () => {
    const groups = groupAgendaByDay(
      [event({ title: "Standup", start: "2026-08-03T09:00:00", end: "2026-08-03T09:15:00", rrule: "FREQ=WEEKLY" })],
      [],
      "2026-08-10",
    );
    expect(groups.map((g) => g.dayKey)).toEqual(["2026-08-03"]);
  });

  it("does not run an evening that ends at midnight into the next day", () => {
    const party = event({ title: "Party", start: "2026-08-09T20:00:00", end: "2026-08-10T00:00:00" });
    expect(isPast(party, "2026-08-10")).toBe(true);
    expect(groupAgendaByDay([party], [], "2026-08-10").map((g) => g.dayKey)).toEqual(["2026-08-09"]);
    const instant = event({ start: "2026-08-10T00:00:00", end: "2026-08-10T00:00:00" });
    expect(isPast(instant, "2026-08-10")).toBe(false);
  });
});
