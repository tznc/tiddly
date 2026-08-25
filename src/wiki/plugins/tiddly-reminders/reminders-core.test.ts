import { describe, expect, it } from "vitest";

import {
  computeDueDate,
  countActiveReminders,
  emptyStore,
  formatScheduleSummary,
  generateReminderId,
  groupReminders,
  markReminderDone,
  parseStore,
  QUICK_PRESETS,
  removeReminder,
  restoreReminder,
  serializeStore,
  upsertReminder,
  type ReminderV1,
} from "./reminders-core";

function makeReminder(overrides: Partial<ReminderV1>): ReminderV1 {
  return {
    id: overrides.id ?? generateReminderId(),
    text: "Test reminder",
    schedule: { type: "once", at: "2026-08-13T12:00:00.000Z" },
    createdAt: "2026-08-01T00:00:00.000Z",
    done: false,
    ...overrides,
  };
}

describe("reminders-core: store", () => {
  it("parseStore accepts a v1 payload", () => {
    const raw = JSON.stringify({
      version: 1,
      items: { r1: makeReminder({ id: "r1" }) },
    });
    const store = parseStore(raw);
    expect(store.items.r1?.text).toBe("Test reminder");
  });

  it("parseStore resets invalid JSON", () => {
    expect(parseStore("{not json")).toEqual(emptyStore());
    expect(parseStore(undefined)).toEqual(emptyStore());
    expect(parseStore("")).toEqual(emptyStore());
  });

  it("upsertReminder / removeReminder round-trip through serializeStore", () => {
    let store = emptyStore();
    store = upsertReminder(store, makeReminder({ id: "a" }));
    store = upsertReminder(store, makeReminder({ id: "b" }));
    expect(Object.keys(store.items).sort()).toEqual(["a", "b"]);

    const serialized = serializeStore(store);
    expect(parseStore(serialized).items.a?.id).toBe("a");

    store = removeReminder(store, "a");
    expect(Object.keys(store.items)).toEqual(["b"]);
  });

  it("generateReminderId returns unique ids", () => {
    const ids = new Set(Array.from({ length: 20 }, () => generateReminderId()));
    expect(ids.size).toBe(20);
  });
});

describe("reminders-core: computeDueDate", () => {
  it("once: returns the scheduled instant even if in the past", () => {
    const reminder = makeReminder({ schedule: { type: "once", at: "2020-01-01T09:00:00.000Z" } });
    const due = computeDueDate(reminder, new Date("2026-08-13T00:00:00.000Z"));
    expect(due.toISOString()).toBe("2020-01-01T09:00:00.000Z");
  });

  it("interval: returns the anchor when never completed, even if in the past", () => {
    const reminder = makeReminder({
      schedule: { type: "interval", anchorAt: "2026-08-01T09:00:00.000Z", everyDays: 3 },
    });
    const due = computeDueDate(reminder, new Date("2026-08-13T00:00:00.000Z"));
    expect(due.toISOString()).toBe("2026-08-01T09:00:00.000Z");
  });

  it("interval: advances to the next occurrence strictly after lastCompletedAt", () => {
    const reminder = makeReminder({
      schedule: { type: "interval", anchorAt: "2026-08-01T09:00:00.000Z", everyDays: 3 },
      lastCompletedAt: "2026-08-13T10:00:00.000Z",
    });
    const due = computeDueDate(reminder, new Date("2026-08-13T10:00:00.000Z"));
    // anchor + N*3days must be the first occurrence after Aug 13 10:00 -> Aug 16 09:00
    expect(due.toISOString()).toBe("2026-08-16T09:00:00.000Z");
  });

  it("weekly: finds the next matching weekday/time after creation when never completed", () => {
    // 2026-08-13 is a Thursday (day 4). Schedule fires Mon/Wed at 09:00.
    const reminder = makeReminder({
      schedule: { type: "weekly", time: "09:00", daysOfWeek: [1, 3] },
      createdAt: "2026-08-13T00:00:00.000Z",
    });
    const due = computeDueDate(reminder, new Date("2026-08-13T00:00:00.000Z"));
    expect(due.getDay()).toBe(1); // next Monday
    expect(due.getHours()).toBe(9);
    expect(due.getTime()).toBeGreaterThan(new Date("2026-08-13T00:00:00.000Z").getTime());
  });

  it("weekly: advances to next matching day strictly after lastCompletedAt, wrapping the week", () => {
    // Completed on a Monday; only fires Mondays -> next occurrence is 7 days later.
    const reminder = makeReminder({
      schedule: { type: "weekly", time: "09:00", daysOfWeek: [1] },
      createdAt: "2026-08-01T00:00:00.000Z",
      lastCompletedAt: "2026-08-10T09:00:00.000Z", // a Monday at exactly the fire time
    });
    const due = computeDueDate(reminder, new Date("2026-08-10T09:00:00.000Z"));
    expect(due.toISOString()).toBe("2026-08-17T09:00:00.000Z");
  });
});

describe("reminders-core: markReminderDone / restoreReminder", () => {
  it("once: marks done permanently", () => {
    const reminder = makeReminder({ schedule: { type: "once", at: "2026-08-13T09:00:00.000Z" } });
    const now = new Date("2026-08-13T09:30:00.000Z");
    const done = markReminderDone(reminder, now);
    expect(done.done).toBe(true);
    expect(done.doneAt).toBe(now.toISOString());

    const restored = restoreReminder(done);
    expect(restored.done).toBe(false);
    expect(restored.doneAt).toBeUndefined();
  });

  it("recurring: marking done never sets `done`, just advances lastCompletedAt", () => {
    const reminder = makeReminder({
      schedule: { type: "interval", anchorAt: "2026-08-01T09:00:00.000Z", everyDays: 1 },
    });
    const now = new Date("2026-08-13T09:00:00.000Z");
    const done = markReminderDone(reminder, now);
    expect(done.done).toBe(false);
    expect(done.lastCompletedAt).toBe(now.toISOString());

    const restored = restoreReminder(done);
    expect(restored.lastCompletedAt).toBeUndefined();
  });
});

describe("reminders-core: groupReminders", () => {
  const now = new Date("2026-08-13T12:00:00.000Z");

  it("buckets by done / overdue / today / upcoming", () => {
    const items: ReminderV1[] = [
      makeReminder({ id: "done", done: true, doneAt: "2026-08-12T00:00:00.000Z" }),
      makeReminder({ id: "overdue", schedule: { type: "once", at: "2026-08-01T09:00:00.000Z" } }),
      makeReminder({ id: "today-early", schedule: { type: "once", at: "2026-08-13T01:00:00.000Z" } }),
      makeReminder({ id: "today-late", schedule: { type: "once", at: "2026-08-13T23:00:00.000Z" } }),
      makeReminder({ id: "upcoming", schedule: { type: "once", at: "2026-08-20T09:00:00.000Z" } }),
    ];
    const groups = groupReminders(items, now);
    expect(groups.completed.map((r) => r.id)).toEqual(["done"]);
    expect(groups.overdue.map((r) => r.id)).toEqual(["overdue"]);
    expect(groups.today.map((r) => r.id)).toEqual(["today-early", "today-late"]);
    expect(groups.upcoming.map((r) => r.id)).toEqual(["upcoming"]);
  });

  it("sorts completed items most-recently-done first", () => {
    const items: ReminderV1[] = [
      makeReminder({ id: "old", done: true, doneAt: "2026-08-01T00:00:00.000Z" }),
      makeReminder({ id: "new", done: true, doneAt: "2026-08-12T00:00:00.000Z" }),
    ];
    const groups = groupReminders(items, now);
    expect(groups.completed.map((r) => r.id)).toEqual(["new", "old"]);
  });
});

describe("reminders-core: countActiveReminders", () => {
  it("counts only overdue + today, excluding upcoming/completed", () => {
    const now = new Date("2026-08-13T12:00:00.000Z");
    const items: ReminderV1[] = [
      makeReminder({ id: "done", done: true, doneAt: "2026-08-12T00:00:00.000Z" }),
      makeReminder({ id: "overdue", schedule: { type: "once", at: "2026-08-01T09:00:00.000Z" } }),
      makeReminder({ id: "today", schedule: { type: "once", at: "2026-08-13T01:00:00.000Z" } }),
      makeReminder({ id: "upcoming", schedule: { type: "once", at: "2026-08-20T09:00:00.000Z" } }),
    ];
    expect(countActiveReminders(items, now)).toBe(2);
  });
});

describe("reminders-core: formatScheduleSummary", () => {
  it("formats once schedules as a date/time", () => {
    const summary = formatScheduleSummary({ type: "once", at: "2026-08-13T09:00:00.000Z" });
    expect(summary).not.toBe("");
    expect(summary).not.toBe("Unscheduled");
  });

  it("formats interval schedules", () => {
    expect(formatScheduleSummary({ type: "interval", anchorAt: "2026-08-13T09:00:00.000Z", everyDays: 1 })).toContain("Every day");
    expect(formatScheduleSummary({ type: "interval", anchorAt: "2026-08-13T09:00:00.000Z", everyDays: 3 })).toContain("Every 3 days");
  });

  it("formats weekly schedules, recognizing weekdays / every day", () => {
    expect(formatScheduleSummary({ type: "weekly", time: "09:00", daysOfWeek: [1, 2, 3, 4, 5] })).toBe("Every weekday at 9:00 AM");
    expect(formatScheduleSummary({ type: "weekly", time: "09:00", daysOfWeek: [0, 1, 2, 3, 4, 5, 6] })).toBe("Every day at 9:00 AM");
    expect(formatScheduleSummary({ type: "weekly", time: "18:30", daysOfWeek: [1, 3] })).toBe("Every Mon, Wed at 6:30 PM");
  });
});

describe("reminders-core: QUICK_PRESETS", () => {
  const now = new Date("2026-08-13T10:00:00.000Z"); // Thursday, 10:00

  it("every preset builds a schedule usable by computeDueDate", () => {
    for (const preset of QUICK_PRESETS) {
      const schedule = preset.build(now);
      const reminder = makeReminder({ schedule });
      const due = computeDueDate(reminder, now);
      expect(due.getTime()).not.toBeNaN();
    }
  });

  it("later-today / tomorrow / next-week produce increasingly distant once-reminders", () => {
    const laterToday = QUICK_PRESETS.find((p) => p.id === "later-today")!.build(now);
    const tomorrow = QUICK_PRESETS.find((p) => p.id === "tomorrow")!.build(now);
    const nextWeek = QUICK_PRESETS.find((p) => p.id === "next-week")!.build(now);
    expect(laterToday.type).toBe("once");
    const a = new Date((laterToday as { at: string }).at).getTime();
    const b = new Date((tomorrow as { at: string }).at).getTime();
    const c = new Date((nextWeek as { at: string }).at).getTime();
    expect(a).toBeLessThan(b);
    expect(b).toBeLessThan(c);
  });

  it("weekdays preset fires Monday-Friday at 9am", () => {
    const schedule = QUICK_PRESETS.find((p) => p.id === "weekdays")!.build(now);
    expect(schedule).toEqual({ type: "weekly", time: "09:00", daysOfWeek: [1, 2, 3, 4, 5] });
  });
});
