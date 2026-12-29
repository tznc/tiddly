import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { serializeStore, type ReminderSchedule } from "./reminders-core";
import { RemindersPage } from "./reminders-ui";

let text = "";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 26, 12, 0));
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  vi.stubGlobal("$tw", {
    Tiddler: function (_prev: unknown, fields: { text: string }) {
      return fields;
    },
    wiki: {
      getTiddler: () => undefined,
      getTiddlerText: () => text,
      addTiddler: (tiddler: { text: string }) => {
        text = tiddler.text;
      },
      filterTiddlers: () => [],
    },
    rootWidget: { dispatchEvent: () => {} },
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const seed = (schedule: ReminderSchedule) => {
  const reminder = { id: "r", text: "Vitamins", schedule, createdAt: new Date().toISOString(), done: false };
  text = serializeStore({ version: 1, items: { r: reminder } });
};

it.each<[string, ReminderSchedule, string[]]>([
  [
    "daily",
    { type: "interval", anchorAt: new Date(2026, 11, 27, 9, 0).toISOString(), everyDays: 1 },
    ["Due Sun, Dec 27", "Due Mon, Dec 28", "Due Tue, Dec 29"],
  ],
  [
    "weekly",
    { type: "weekly", time: "09:00", daysOfWeek: [6] },
    ["Due Sat, Jan 2", "Due Sat, Jan 9", "Due Sat, Jan 16"],
  ],
])("shows the next date of an upcoming %s reminder after each tick", async (_name, schedule, dates) => {
  seed(schedule);
  const user = userEvent.setup();
  render(<RemindersPage navigate={() => {}} />);

  expect(screen.getByText(dates[0])).toBeTruthy();
  for (const date of dates.slice(1)) {
    await user.click(screen.getByRole("checkbox", { name: "Mark reminder done" }));
    expect(screen.getByText(date)).toBeTruthy();
  }
});

it("shows the new start date after an edit of a reminder that was ticked early", async () => {
  seed({ type: "interval", anchorAt: new Date(2027, 0, 20, 9, 0).toISOString(), everyDays: 30 });
  const user = userEvent.setup();
  render(<RemindersPage navigate={() => {}} />);

  await user.click(screen.getByRole("checkbox", { name: "Mark reminder done" }));
  await user.click(screen.getByRole("button", { name: /edit/i }));
  await user.click(screen.getByRole("button", { name: /^Starting/ }));
  while (!screen.queryByRole("grid", { name: "December 2026" }))
    await user.click(screen.getByRole("button", { name: /previous month/i }));
  await user.click(screen.getByRole("button", { name: /December 27, 2026/ }));
  await user.click(screen.getByRole("button", { name: "Save" }));

  expect(screen.getByText("Due Sun, Dec 27")).toBeTruthy();
});
