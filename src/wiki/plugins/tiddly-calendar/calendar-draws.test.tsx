import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ReminderStoreV1 } from "../tiddly-reminders/reminders-core";
import { CalendarPage, type CalendarWikiAdapter } from "./calendar";

const drawn = vi.hoisted(() => ({ events: [] as string[], days: 0 }));

vi.mock("./calendar-core", async (original) => {
  const core = await original<typeof import("./calendar-core")>();
  return {
    ...core,
    formatEventTimeRange: (event: Parameters<typeof core.formatEventTimeRange>[0]) => {
      drawn.events.push(event.title);
      return core.formatEventTimeRange(event);
    },
    relativeDayLabel: (dayKey: string, today: Date) => {
      drawn.days += 1;
      return core.relativeDayLabel(dayKey, today);
    },
  };
});

const DUE = "2026-03-02T08:30:00.000Z";
let notes: Record<string, Record<string, unknown>>;
let reminders: ReminderStoreV1;

const event = (start: string) => ({ "calendar-start": start, text: "Agenda" });

const wiki = {
  listEventTitles: () => Object.keys(notes).sort(),
  getFields: (title: string) => notes[title],
  listViews: () => [],
  takeRequestedView: () => null,
  takeNewRequest: () => false,
  takeEditRequest: () => null,
  remindersEnabled: () => true,
  readReminders: () => structuredClone(reminders),
  writeReminders: vi.fn(),
  deadlineWarnings: () => [],
} as unknown as CalendarWikiAdapter;

const reload = () => act(() => void window.dispatchEvent(new CustomEvent("tiddly-calendar:changed")));

const forget = () => {
  drawn.events = [];
  drawn.days = 0;
};

beforeEach(() => {
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  notes = Object.fromEntries(
    Array.from({ length: 30 }, (_, i) => [
      `Event ${i + 10}`,
      event(`2026-03-${String((i % 9) + 1).padStart(2, "0")}T10:00:00Z`),
    ]),
  );
  reminders = {
    version: 1,
    items: { r: { id: "r", text: "Water plants", schedule: { type: "once", at: DUE }, createdAt: DUE, done: false } },
  };
  forget();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("what the Calendar page draws", () => {
  it("draws no card and no day again while a new event is typed", async () => {
    const user = userEvent.setup();
    render(<CalendarPage wiki={wiki} />);
    await user.click(screen.getByRole("button", { name: "New event" }));
    forget();
    const times = vi.spyOn(Date.prototype, "toLocaleTimeString");

    await user.type(screen.getByPlaceholderText("Team sync"), "Planning");

    expect(screen.getByPlaceholderText<HTMLInputElement>("Team sync").value).toBe("Planning");
    expect(drawn).toEqual({ events: [], days: 0 });
    expect(times).not.toHaveBeenCalled();
  });

  it("draws only the card that changed, and opens it with its new values", async () => {
    const user = userEvent.setup();
    render(<CalendarPage wiki={wiki} />);
    forget();
    const times = vi.spyOn(Date.prototype, "toLocaleTimeString");
    reload();
    expect(drawn.events).toEqual([]);
    expect(times).not.toHaveBeenCalled();

    notes["Event 12"] = { ...notes["Event 12"], text: "New agenda" };
    reload();

    expect(drawn.events).toEqual(["Event 12"]);
    await user.click(screen.getByRole("button", { name: "Event 12" }));
    expect(screen.getByLabelText<HTMLTextAreaElement>("Description").value).toBe("New agenda");
  });

  it("opens a reminder as it is now, though its card reads the same", async () => {
    const user = userEvent.setup();
    render(<CalendarPage wiki={wiki} />);
    const before = screen.getByRole("button", { name: "Water plants" }).closest("[data-tiddly-part]")?.textContent;
    reminders.items.r = { ...reminders.items.r, schedule: { type: "weekly", time: "09:30", daysOfWeek: [1] } };
    reload();
    reminders.items.r = { ...reminders.items.r, schedule: { type: "weekly", time: "09:30", daysOfWeek: [1, 2, 3] } };
    reload();
    expect(before).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Water plants" }));
    const pressed = [1, 2, 3].map((day) => screen.getByLabelText(`Toggle day ${day}`).getAttribute("aria-pressed"));
    expect(pressed).toEqual(["true", "true", "true"]);
  });

  it("draws the times again in another time zone", () => {
    vi.stubEnv("TZ", "UTC");
    render(<CalendarPage wiki={wiki} />);
    expect(screen.getAllByText("10 AM \u2013 11 AM").length).toBe(30);

    vi.stubEnv("TZ", "Asia/Tokyo");
    reload();

    expect(screen.getAllByText("7 PM \u2013 8 PM").length).toBe(30);
  });
});
