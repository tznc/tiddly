import { afterEach, describe, expect, it } from "vitest";

import {
  computeDueDate,
  countActiveReminders,
  editReminder,
  emptyStore,
  formatScheduleSummary,
  generateReminderId,
  groupReminders,
  markReminderDone,
  parseStore,
  QUICK_PRESETS,
  quickPresets,
  removeReminder,
  restoreReminder,
  serializeStore,
  snoozeReminder,
  upsertReminder,
  type ReminderSchedule,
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
    expect(due.toISOString()).toBe("2026-08-16T09:00:00.000Z");
  });

  it("weekly: finds the next matching weekday/time after creation when never completed", () => {
    const reminder = makeReminder({
      schedule: { type: "weekly", time: "09:00", daysOfWeek: [1, 3] },
      createdAt: "2026-08-13T00:00:00.000Z",
    });
    const due = computeDueDate(reminder, new Date("2026-08-13T00:00:00.000Z"));
    expect(due.getDay()).toBe(1);
    expect(due.getHours()).toBe(9);
    expect(due.getTime()).toBeGreaterThan(new Date("2026-08-13T00:00:00.000Z").getTime());
  });

  it("weekly: advances to next matching day strictly after lastCompletedAt, wrapping the week", () => {
    const reminder = makeReminder({
      schedule: { type: "weekly", time: "09:00", daysOfWeek: [1] },
      createdAt: "2026-08-01T00:00:00.000Z",
      lastCompletedAt: "2026-08-10T09:00:00.000Z",
    });
    const due = computeDueDate(reminder, new Date("2026-08-10T09:00:00.000Z"));
    expect(due.toISOString()).toBe("2026-08-17T09:00:00.000Z");
  });
});

describe("reminders-core: a repeat across a clock change", () => {
  const zone = process.env.TZ;
  afterEach(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });

  it.each([
    ["spring", 1, 2, 14],
    ["autumn", 1, 10, 7],
    ["spring", 3, 2, 14],
    ["autumn", 3, 10, 7],
  ])("%s: every %i days stays at 09:00", (_season, everyDays, month, changeDay) => {
    process.env.TZ = "America/New_York";
    const day = (offset: number) => new Date(2027, month, changeDay + offset, 9);
    let reminder = makeReminder({
      schedule: { type: "interval", anchorAt: day(-everyDays).toISOString(), everyDays },
    });
    for (const offset of [0, everyDays, 2 * everyDays]) {
      reminder = markReminderDone(reminder, computeDueDate(reminder, day(0)));
      expect(computeDueDate(reminder, day(0))).toEqual(day(offset));
    }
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

  const at = (day: number, hours: number) => new Date(2026, 7, day, hours);
  const createdAt = at(12, 8).toISOString();
  const repeating = [
    {
      kind: "interval",
      schedule: { type: "interval" as const, anchorAt: at(13, 9).toISOString(), everyDays: 1 },
      next: at(14, 9),
    },
    { kind: "weekly", schedule: { type: "weekly" as const, time: "09:00", daysOfWeek: [4] }, next: at(20, 9) },
  ];

  it.each(repeating)("$kind: a tick before the due time completes that occurrence", ({ schedule, next }) => {
    const done = markReminderDone(makeReminder({ schedule, createdAt }), at(13, 8));
    expect(computeDueDate(done, at(13, 8))).toEqual(next);
  });

  it.each(repeating)("$kind: a tick after the due time records the time of the tick", ({ schedule, next }) => {
    const done = markReminderDone(makeReminder({ schedule, createdAt }), at(13, 10));
    expect(done.lastCompletedAt).toBe(at(13, 10).toISOString());
    expect(computeDueDate(done, at(13, 10))).toEqual(next);
  });

  it("records the time of the tick when the stored date can't be read", () => {
    const reminder = makeReminder({ schedule: { type: "interval", anchorAt: "not a date", everyDays: 1 } });
    expect(markReminderDone(reminder, at(13, 8)).lastCompletedAt).toBe(at(13, 8).toISOString());
  });
});

describe("reminders-core: editReminder", () => {
  const now = new Date("2026-08-13T15:00:00.000Z");
  const completed = makeReminder({
    schedule: { type: "once", at: "2026-08-13T12:00:35.120Z" },
    done: true,
    doneAt: "2026-08-13T14:00:00.000Z",
  });

  it("makes a completed reminder due again when its date changes", () => {
    const edited = editReminder(completed, "Pay rent", { type: "once", at: "2026-09-01T09:00:00.000Z" }, now);
    expect(edited).toMatchObject({ text: "Pay rent", done: false });
    expect(edited.doneAt).toBeUndefined();
    expect(computeDueDate(edited, new Date()).toISOString()).toBe("2026-09-01T09:00:00.000Z");
  });

  it("counts from the completion when a completed reminder starts to repeat", () => {
    const edited = editReminder(completed, "Pay rent", { type: "weekly", time: "09:00", daysOfWeek: [1] }, now);
    expect(edited.done).toBe(false);
    expect(computeDueDate(edited, new Date()).getTime()).toBeGreaterThan(new Date(completed.doneAt!).getTime());
  });

  it("keeps a completed reminder completed when only its text changes", () => {
    const edited = editReminder(completed, "Pay rent", { type: "once", at: "2026-08-13T12:00:00.000Z" }, now);
    expect(edited).toMatchObject({ text: "Pay rent", done: true, doneAt: completed.doneAt });
  });

  it("keeps the cycle of an open repeating reminder", () => {
    const weekly = makeReminder({
      schedule: { type: "weekly", time: "09:00", daysOfWeek: [1] },
      lastCompletedAt: "2026-08-10T10:00:00.000Z",
    });
    const edited = editReminder(weekly, "Water ferns", { type: "weekly", time: "10:00", daysOfWeek: [1] }, now);
    expect(edited.lastCompletedAt).toBe(weekly.lastCompletedAt);
  });

  const tickedEarly = makeReminder({
    schedule: { type: "interval", anchorAt: new Date(2027, 0, 20, 9, 0).toISOString(), everyDays: 30 },
    lastCompletedAt: new Date(2027, 0, 20, 9, 0).toISOString(),
  });
  const ticked = new Date(2026, 11, 26, 12, 0);

  it("counts a new schedule from now after an early tick", () => {
    const anchorAt = new Date(2026, 11, 27, 9, 0).toISOString();
    const edited = editReminder(tickedEarly, "Filter", { type: "interval", anchorAt, everyDays: 30 }, ticked);
    expect(computeDueDate(edited, ticked).toISOString()).toBe(anchorAt);
  });

  it("keeps an early tick when only the text changes", () => {
    const edited = editReminder(tickedEarly, "New filter", tickedEarly.schedule, ticked);
    expect(edited.lastCompletedAt).toBe(tickedEarly.lastCompletedAt);
  });
});

describe("reminders-core: snoozeReminder", () => {
  const weekly: ReminderSchedule = { type: "weekly", time: "09:00", daysOfWeek: [1] };
  const snoozed = snoozeReminder(makeReminder({ schedule: weekly }), "2030-01-01T09:00:00.000Z");

  it("ends the snooze when the occurrence is done", () => {
    const done = markReminderDone(snoozed, new Date("2030-01-01T10:00:00.000Z"));
    expect(done.snoozedUntil).toBeUndefined();
    expect(computeDueDate(done, new Date()).getDay()).toBe(1);
  });

  it("keeps the snooze on a text edit and drops it on a new schedule", () => {
    expect(editReminder(snoozed, "New name", weekly, new Date()).snoozedUntil).toBe("2030-01-01T09:00:00.000Z");
    expect(editReminder(snoozed, "New name", { ...weekly, time: "10:00" }, new Date()).snoozedUntil).toBeUndefined();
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
    expect(formatScheduleSummary({ type: "interval", anchorAt: "2026-08-13T09:00:00.000Z", everyDays: 1 })).toContain(
      "Every day",
    );
    expect(formatScheduleSummary({ type: "interval", anchorAt: "2026-08-13T09:00:00.000Z", everyDays: 3 })).toContain(
      "Every 3 days",
    );
  });

  it("formats weekly schedules, recognizing weekdays / every day", () => {
    expect(formatScheduleSummary({ type: "weekly", time: "09:00", daysOfWeek: [1, 2, 3, 4, 5] })).toBe(
      "Every weekday at 9:00 AM",
    );
    expect(formatScheduleSummary({ type: "weekly", time: "09:00", daysOfWeek: [0, 1, 2, 3, 4, 5, 6] })).toBe(
      "Every day at 9:00 AM",
    );
    expect(formatScheduleSummary({ type: "weekly", time: "18:30", daysOfWeek: [1, 3] })).toBe(
      "Every Mon, Wed at 6:30 PM",
    );
  });
});

describe("reminders-core: QUICK_PRESETS", () => {
  const now = new Date("2026-08-13T10:00:00.000Z");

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

describe("reminders-core: quickPresets", () => {
  const at = (hours: number, minutes: number) => new Date(2026, 11, 26, hours, minutes);
  const ids = (now: Date) => quickPresets(now).map((preset) => preset.id);

  it("offers every preset in the afternoon", () => {
    expect(ids(at(17, 59))).toEqual(QUICK_PRESETS.map((preset) => preset.id));
  });

  it("leaves out This evening from 18:00", () => {
    expect(ids(at(18, 0)).slice(0, 2)).toEqual(["later-today", "tomorrow"]);
    expect(ids(at(20, 59)).slice(0, 2)).toEqual(["later-today", "tomorrow"]);
  });

  it("also leaves out Later today once three hours from now is tomorrow", () => {
    expect(ids(at(21, 0))[0]).toBe("tomorrow");
    expect(ids(at(22, 40))[0]).toBe("tomorrow");
    expect(ids(at(22, 40))).not.toContain("this-evening");
  });
});
