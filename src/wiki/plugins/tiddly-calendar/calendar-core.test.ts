import { describe, expect, it } from "vitest";

import {
  buildGoogleCalendarUrl,
  buildIcsForEvent,
  CALENDAR_EVENT_TAG,
  type CalendarEvent,
  colorForSource,
  dayKeyForEvent,
  formatEventTimeRange,
  groupEventsByDay,
  parseCalendarEvent,
  relativeDayLabel,
  synthesizeUid,
  toTiddlerFields,
  uniqueEventTitle,
} from "./calendar-core";

function makeEvent(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    title: "Team sync",
    uid: "team-sync@tiddly.local",
    start: "2026-08-14T09:00:00",
    end: "2026-08-14T10:00:00",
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

describe("parseCalendarEvent", () => {
  it("returns null when calendar-start is missing", () => {
    expect(parseCalendarEvent("Not an event", { text: "hello" })).toBeNull();
  });

  it("parses a full set of calendar-* fields", () => {
    const event = parseCalendarEvent("Team sync", {
      tags: `[[${CALENDAR_EVENT_TAG}]]`,
      "calendar-uid": "abc123",
      "calendar-start": "2026-08-14T09:00:00Z",
      "calendar-end": "2026-08-14T10:00:00Z",
      "calendar-all-day": "no",
      "calendar-location": "Room 4",
      "calendar-source": "Work",
      text: "Weekly sync",
    });
    expect(event).toEqual({
      title: "Team sync",
      uid: "abc123",
      start: "2026-08-14T09:00:00Z",
      end: "2026-08-14T10:00:00Z",
      allDay: false,
      location: "Room 4",
      description: "Weekly sync",
      status: "",
      organizer: "",
      rrule: "",
      source: "Work",
    });
  });

  it("defaults a missing end to start + 1h for timed events", () => {
    const event = parseCalendarEvent("Quick call", {
      "calendar-start": "2026-08-14T09:00:00",
      "calendar-all-day": "no",
    });
    expect(event?.end).toBe("2026-08-14T10:00:00");
  });

  it("defaults a missing end to start + 1 day for all-day events", () => {
    const event = parseCalendarEvent("Conference", {
      "calendar-start": "2026-08-14",
      "calendar-all-day": "yes",
    });
    expect(event?.end).toBe("2026-08-15");
  });

  it("synthesizes a stable uid when calendar-uid is absent", () => {
    const event = parseCalendarEvent("Team Sync!", { "calendar-start": "2026-08-14T09:00:00" });
    expect(event?.uid).toBe(synthesizeUid("Team Sync!"));
    expect(event?.uid).toBe("team-sync@tiddly.local");
  });
});

describe("toTiddlerFields", () => {
  it("round-trips through parseCalendarEvent", () => {
    const fields = toTiddlerFields({
      title: "Dentist",
      start: "2026-08-14T15:00:00",
      end: "2026-08-14T15:30:00",
      allDay: false,
      location: "Clinic",
      description: "Checkup",
      source: "Personal",
    });
    expect(fields.tags).toBe(`[[${CALENDAR_EVENT_TAG}]]`);
    const parsed = parseCalendarEvent("Dentist", fields);
    expect(parsed).toMatchObject({
      title: "Dentist",
      start: "2026-08-14T15:00:00",
      end: "2026-08-14T15:30:00",
      location: "Clinic",
      description: "Checkup",
      source: "Personal",
    });
  });
});

describe("dayKeyForEvent", () => {
  it("uses the date portion directly for all-day (floating) values", () => {
    expect(dayKeyForEvent("2026-08-14")).toBe("2026-08-14");
  });

  it("converts timed values to the local day", () => {
    expect(dayKeyForEvent("2026-08-14T23:30:00")).toBe("2026-08-14");
  });
});

describe("groupEventsByDay", () => {
  it("groups by day, sorts days ascending, all-day events before timed", () => {
    const groups = groupEventsByDay([
      makeEvent({ title: "Late meeting", start: "2026-08-14T16:00:00", end: "2026-08-14T17:00:00" }),
      makeEvent({ title: "Holiday", start: "2026-08-14", end: "2026-08-15", allDay: true }),
      makeEvent({ title: "Early meeting", start: "2026-08-13T09:00:00", end: "2026-08-13T10:00:00" }),
    ]);
    expect(groups.map((g) => g.dayKey)).toEqual(["2026-08-13", "2026-08-14"]);
    expect(groups[1].events.map((e) => e.title)).toEqual(["Holiday", "Late meeting"]);
  });
});

describe("relativeDayLabel", () => {
  const today = new Date(2026, 7, 14);

  it("labels today, tomorrow, yesterday", () => {
    expect(relativeDayLabel("2026-08-14", today)).toBe("Today");
    expect(relativeDayLabel("2026-08-15", today)).toBe("Tomorrow");
    expect(relativeDayLabel("2026-08-13", today)).toBe("Yesterday");
  });

  it("labels within-a-week days by weekday name", () => {
    expect(relativeDayLabel("2026-08-17", today)).toBe("Monday");
  });

  it("falls back to a short date beyond a week", () => {
    expect(relativeDayLabel("2026-09-01", today)).toMatch(/^\w{3}, \w{3} \d+$/);
  });

  it("names the year of a date outside this year", () => {
    expect(relativeDayLabel("2025-12-31", today)).toBe("Wed, Dec 31, 2025");
    expect(relativeDayLabel("2027-12-31", today)).toBe("Fri, Dec 31, 2027");
  });

  it("keeps the relative words across a new year", () => {
    const newYearsEve = new Date(2026, 11, 31, 9);
    expect(relativeDayLabel("2027-01-01", newYearsEve)).toBe("Tomorrow");
    expect(relativeDayLabel("2027-01-04", newYearsEve)).toBe("Monday");
  });
});

describe("formatEventTimeRange", () => {
  it("shows All day for all-day events", () => {
    expect(formatEventTimeRange(makeEvent({ allDay: true }))).toBe("All day");
  });

  it("formats a timed range in h:mm AM/PM", () => {
    expect(formatEventTimeRange(makeEvent({ start: "2026-08-14T09:00:00", end: "2026-08-14T10:30:00" }))).toBe(
      "9 AM – 10:30 AM",
    );
  });

  it("names the last day of an event that spans days", () => {
    const allDay = (end: string) => formatEventTimeRange(makeEvent({ allDay: true, start: "2026-12-28", end }));
    expect(allDay("2026-12-29")).toBe("All day");
    expect(allDay("2026-12-30")).toBe("All day, until Dec 29");
    expect(formatEventTimeRange(makeEvent({ start: "2026-12-28T10:00:00", end: "2026-12-29T17:00:00" }))).toBe(
      "10 AM – 5 PM, until Dec 29",
    );
  });

  it("counts a midnight end as the previous day", () => {
    const range = (end: string) => formatEventTimeRange(makeEvent({ start: "2026-12-28T20:00:00", end }));
    expect(range("2026-12-29T00:00:00")).toBe("8 PM \u2013 12 AM");
    expect(range("2026-12-30T00:00:00")).toBe("8 PM \u2013 12 AM, until Dec 29");
    expect(range("2026-12-29T00:30:00")).toBe("8 PM \u2013 12:30 AM, until Dec 29");
  });
});

describe("colorForSource", () => {
  it("is deterministic for the same source", () => {
    expect(colorForSource("Work")).toEqual(colorForSource("Work"));
  });

  it("falls back to a default palette entry for an empty source", () => {
    expect(colorForSource("")).toEqual(colorForSource("Tiddly"));
  });
});

describe("buildGoogleCalendarUrl", () => {
  it("builds a quick-add URL with compact wall-clock dates for timed events", () => {
    const url = buildGoogleCalendarUrl(
      makeEvent({ title: "Team sync", start: "2026-08-14T09:00:00", end: "2026-08-14T10:00:00", location: "Room 4" }),
    );
    expect(url).toContain("https://calendar.google.com/calendar/render?");
    expect(url).toContain("action=TEMPLATE");
    expect(url).toContain("dates=20260814T090000%2F20260814T100000");
    expect(url).toContain("location=Room+4");
  });

  it("uses YYYYMMDD/YYYYMMDD for all-day events", () => {
    const url = buildGoogleCalendarUrl(makeEvent({ start: "2026-08-14", end: "2026-08-15", allDay: true }));
    expect(url).toContain("dates=20260814%2F20260815");
  });
});

describe("uniqueEventTitle", () => {
  it("returns the base title when there is no collision", () => {
    expect(uniqueEventTitle("Dentist", new Set(["Other"]))).toBe("Dentist");
  });

  it("appends a counter on collision", () => {
    expect(uniqueEventTitle("Dentist", new Set(["Dentist"]))).toBe("Dentist (2)");
    expect(uniqueEventTitle("Dentist", new Set(["Dentist", "Dentist (2)"]))).toBe("Dentist (3)");
  });

  it("does not dedupe against the tiddler being edited (ignoreTitle)", () => {
    expect(uniqueEventTitle("Dentist", new Set(["Dentist"]), "Dentist")).toBe("Dentist");
  });
});

describe("buildIcsForEvent", () => {
  const now = new Date("2026-08-01T00:00:00Z");

  it("serializes a timed event as a single-VEVENT VCALENDAR", () => {
    const ics = buildIcsForEvent(makeEvent({ title: "Team sync", location: "Room 4", description: "Weekly" }), now);
    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).toContain("BEGIN:VEVENT");
    expect(ics).toContain("UID:team-sync@tiddly.local");
    expect(ics).toContain("DTSTART:20260814T090000");
    expect(ics).toContain("DTEND:20260814T100000");
    expect(ics).toContain("SUMMARY:Team sync");
    expect(ics).toContain("LOCATION:Room 4");
    expect(ics).toContain("DESCRIPTION:Weekly");
    expect(ics).toContain("END:VEVENT");
    expect(ics).toContain("END:VCALENDAR");
  });

  it("serializes all-day events with VALUE=DATE", () => {
    const ics = buildIcsForEvent(makeEvent({ start: "2026-08-14", end: "2026-08-15", allDay: true }), now);
    expect(ics).toContain("DTSTART;VALUE=DATE:20260814");
    expect(ics).toContain("DTEND;VALUE=DATE:20260815");
  });

  it("escapes commas, semicolons, and newlines in text fields", () => {
    const ics = buildIcsForEvent(makeEvent({ description: "Line one\nLine two, with; punctuation" }), now);
    expect(ics).toContain("DESCRIPTION:Line one\\nLine two\\, with\\; punctuation");
  });
});
