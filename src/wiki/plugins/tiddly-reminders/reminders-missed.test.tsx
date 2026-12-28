import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { emptyStore, serializeStore, upsertReminder, type ReminderSchedule } from "./reminders-core";
import { RemindersPage } from "./reminders-ui";

const once = (hours: number, minutes: number): ReminderSchedule => ({
  type: "once",
  at: new Date(2026, 7, 13, hours, minutes).toISOString(),
});

const seed = (schedules: Record<string, ReminderSchedule>) => {
  let store = emptyStore();
  for (const [text, schedule] of Object.entries(schedules)) {
    store = upsertReminder(store, { id: text, text, schedule, createdAt: "2026-08-01T00:00:00.000Z", done: false });
  }
  (globalThis as unknown as { $tw: unknown }).$tw = {
    wiki: { getTiddlerText: () => serializeStore(store), filterTiddlers: () => [] },
  };
};

const looksMissed = (text: string) =>
  screen.getByText(text).nextElementSibling!.firstElementChild!.classList.contains("text-destructive");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 7, 13, 12, 0));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("marks a reminder missed once its time passes, while the page stays open", () => {
  seed({ Earlier: once(10, 30), Soon: once(12, 10) });
  render(<RemindersPage navigate={() => {}} />);
  expect(looksMissed("Earlier")).toBe(true);
  expect(looksMissed("Soon")).toBe(false);

  act(() => vi.advanceTimersByTime(10 * 60_000 + 30_000));
  expect(looksMissed("Soon")).toBe(true);
});

it("checks the time again when the window gets focus, such as after sleep", () => {
  seed({ Soon: once(12, 10) });
  render(<RemindersPage navigate={() => {}} />);
  vi.setSystemTime(new Date(2026, 7, 13, 13, 0));
  act(() => {
    window.dispatchEvent(new Event("focus"));
  });
  expect(looksMissed("Soon")).toBe(true);
});
