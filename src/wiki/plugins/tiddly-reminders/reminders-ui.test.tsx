import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { emptyStore, serializeStore, upsertReminder, type ReminderV1 } from "./reminders-core";
import { RemindersPage } from "./reminders-ui";

const scheduledAt = new Date(2026, 11, 20, 9, 0);

const showCompleted = async (doneAt?: string) => {
  const reminder: ReminderV1 = {
    id: "rent",
    text: "Pay rent",
    schedule: { type: "once", at: scheduledAt.toISOString() },
    createdAt: scheduledAt.toISOString(),
    done: true,
    doneAt,
  };
  const text = serializeStore(upsertReminder(emptyStore(), reminder));
  (globalThis as unknown as { $tw: unknown }).$tw = {
    wiki: { getTiddlerText: () => text, filterTiddlers: () => [] },
  };
  render(<RemindersPage navigate={() => {}} />);
  await userEvent.setup().click(screen.getByRole("button", { name: /Show completed/ }));
  return screen.getByText("Pay rent").nextElementSibling!.textContent!.replace(/\s/g, " ");
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 26, 16, 0));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("says the time a reminder was done today", async () => {
  expect(await showCompleted(new Date(2026, 11, 26, 14, 23).toISOString())).toBe("Done Today, 2:23 PM");
});

it("says the day a reminder was done earlier", async () => {
  expect(await showCompleted(new Date(2026, 11, 23, 23, 59).toISOString())).toBe("Done Dec 23, 2026");
});

it("keeps the schedule when the completion time is unknown", async () => {
  expect(await showCompleted()).toBe("Dec 20, 9:00 AM");
});
