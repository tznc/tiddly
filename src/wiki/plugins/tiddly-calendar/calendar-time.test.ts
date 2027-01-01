import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { blankForm, formFromEvent, formToDraft, moveStart, withDate } from "./calendar";
import { buildGoogleCalendarUrl, buildIcsForEvent, parseCalendarEvent } from "./calendar-core";

const originalTz = process.env.TZ;
afterAll(() => {
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

const event = (start: string, end: string, allDay = false) =>
  parseCalendarEvent("Sync", {
    "calendar-start": start,
    "calendar-end": end,
    "calendar-all-day": allDay ? "yes" : "no",
  })!;

describe.each([
  ["America/Los_Angeles", "2026-08-14", "11:00", "12:00"],
  ["Asia/Tokyo", "2026-08-15", "03:00", "04:00"],
])("event times in %s", (zone, date, startTime, endTime) => {
  const imported = () => event("2026-08-14T18:00:00Z", "2026-08-14T19:00:00Z");

  it("edits an imported event in local time", () => {
    process.env.TZ = zone;
    expect(formFromEvent(imported())).toMatchObject({ date, startTime, endTime });
  });

  it("keeps the stored start and end when they are not changed", () => {
    process.env.TZ = zone;
    const draft = formToDraft({ ...formFromEvent(imported()), location: "Room 4" }, imported());
    expect(draft).toMatchObject({ start: "2026-08-14T18:00:00Z", end: "2026-08-14T19:00:00Z", location: "Room 4" });
  });

  it("ends an all-day event on the next day", () => {
    process.env.TZ = zone;
    const form = formFromEvent(event("2026-08-14", "2026-08-15", true));
    expect(formToDraft(moveStart(form, { date: "2026-08-20" }))).toMatchObject({
      start: "2026-08-20",
      end: "2026-08-21",
    });
  });

  it("dates a new event today, not the UTC day", () => {
    process.env.TZ = zone;
    vi.useFakeTimers({ now: new Date("2026-08-14T23:30:00") });
    expect(blankForm().date).toBe("2026-08-14");
    vi.setSystemTime(new Date("2026-08-14T00:30:00"));
    expect(blankForm().date).toBe("2026-08-14");
    vi.useRealTimers();
  });
});

describe("new event times", () => {
  afterEach(() => vi.useRealTimers());

  it.each([
    ["00:00", "01:00", "02:00"],
    ["14:30", "15:00", "16:00"],
    ["21:59", "22:00", "23:00"],
    ["22:10", "23:00", "23:59"],
    ["23:45", "23:00", "23:59"],
  ])("at %s today suggests %s to %s", (now, startTime, endTime) => {
    vi.useFakeTimers({ now: new Date(`2026-08-14T${now}:00`) });
    expect(blankForm()).toMatchObject({ date: "2026-08-14", startTime, endTime });
  });

  it("starts another day at 09:00", () => {
    vi.useFakeTimers({ now: new Date("2026-08-14T14:30:00") });
    expect(blankForm("2026-08-15")).toMatchObject({ startTime: "09:00", endTime: "10:00" });
  });

  it("follows the date until the times are changed", () => {
    vi.useFakeTimers({ now: new Date("2026-08-14T14:30:00") });
    const tomorrow = withDate(blankForm(), "2026-08-15");
    expect(tomorrow).toMatchObject({
      date: "2026-08-15",
      endDate: "2026-08-15",
      startTime: "09:00",
      endTime: "10:00",
    });
    expect(withDate(tomorrow, "2026-08-14")).toMatchObject({ startTime: "15:00", endTime: "16:00" });
    const typed = { ...blankForm(), endTime: "17:30" };
    expect(withDate(typed, "2026-08-15")).toMatchObject({
      date: "2026-08-15",
      endDate: "2026-08-15",
      startTime: "15:00",
      endTime: "17:30",
    });
  });

  it("follows the date after the hour turns", () => {
    vi.useFakeTimers({ now: new Date("2026-08-14T14:59:00") });
    const opened = blankForm();
    vi.setSystemTime(new Date("2026-08-14T15:01:00"));
    expect(withDate(opened, "2026-08-15")).toMatchObject({ startTime: "09:00", endTime: "10:00" });
  });
});

it("keeps the UTC marker in the .ics file and the Google Calendar link", () => {
  const utc = event("2026-08-14T18:00:00.000Z", "2026-08-14T19:00:00Z");
  expect(buildIcsForEvent(utc)).toContain("DTSTART:20260814T180000Z\r\nDTEND:20260814T190000Z");
  expect(buildGoogleCalendarUrl(utc)).toContain("dates=20260814T180000Z%2F20260814T190000Z");
});

it.each([
  ["a several-day all-day event", event("2026-09-10", "2026-09-13", true), "2026-09-12", "2026-09-13"],
  ["an overnight event", event("2026-09-10T22:00:00", "2026-09-11T07:00:00"), "2026-09-11", "2026-09-11T07:00:00"],
])("keeps the length of %s", (_name, stored, endDate, end) => {
  const form = formFromEvent(stored);
  expect(form.endDate).toBe(endDate);
  expect(formToDraft(form, stored).end).toBe(stored.end);
  expect(formToDraft({ ...form, endDate: "2026-09-20" }, stored).end.slice(0, 10)).not.toBe(end.slice(0, 10));
  expect(formToDraft(moveStart(form, { date: "2026-10-31" }), stored).end.slice(0, 10)).toBe(
    stored.allDay ? "2026-11-03" : "2026-11-01",
  );
});

it("ends an all-day event without a length on its start day", () => {
  expect(formFromEvent(event("2026-09-10", "2026-09-10", true)).endDate).toBe("2026-09-10");
});

it.each([
  [{ startTime: "23:30" }, "2026-09-11", "00:30"],
  [{ startTime: "00:00" }, "2026-09-10", "01:00"],
  [{ date: "2026-10-31", startTime: "08:15" }, "2026-10-31", "09:15"],
])("keeps the duration when the start moves to %o", (next, endDate, endTime) => {
  const form = formFromEvent(event("2026-09-10T15:00:00", "2026-09-10T16:00:00"));
  expect(moveStart(form, next)).toMatchObject({ endDate, endTime });
});
