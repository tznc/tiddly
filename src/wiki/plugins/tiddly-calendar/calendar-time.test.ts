import { afterAll, describe, expect, it, vi } from "vitest";

import { blankForm, formFromEvent, formToDraft } from "./calendar";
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
    expect(formToDraft({ ...form, date: "2026-08-20" })).toMatchObject({ start: "2026-08-20", end: "2026-08-21" });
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

it("keeps the UTC marker in the .ics file and the Google Calendar link", () => {
  const utc = event("2026-08-14T18:00:00.000Z", "2026-08-14T19:00:00Z");
  expect(buildIcsForEvent(utc)).toContain("DTSTART:20260814T180000Z\r\nDTEND:20260814T190000Z");
  expect(buildGoogleCalendarUrl(utc)).toContain("dates=20260814T180000Z%2F20260814T190000Z");
});
