import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { serializeStore, type ReminderSchedule } from "./reminders-core";
import { defaultEditorState, RemindersPage, ScheduleEditorDialog } from "./reminders-ui";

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

const savedTimes = () =>
  Object.values(JSON.parse(text).items as Record<string, { schedule: { at: string } }>).map((r) => r.schedule.at);

it.each([
  ["This evening", [17, 59, 50], [18, 0, 10], [18, 0, 0]],
  ["Save for later today", [20, 59, 50], [21, 0, 10], [23, 59, 50]],
])("%s saves the time it showed when that label ends before the click", async (label, shown, clicked, saved) => {
  const at = ([h, m, s]: number[]) => new Date(2026, 11, 26, h, m, s);
  text = "";
  vi.setSystemTime(at(shown));
  const user = userEvent.setup();
  render(<RemindersPage navigate={() => {}} />);
  await user.type(screen.getByPlaceholderText("Remind me to…"), "Water plants");
  vi.setSystemTime(at(clicked));
  await user.click(screen.getByRole("button", { name: label }));

  expect(savedTimes()).toEqual([at(saved).toISOString()]);
});

it("saves several lines for the time picked, however late they are confirmed", async () => {
  text = "";
  vi.setSystemTime(new Date(2026, 11, 26, 17, 0));
  const user = userEvent.setup();
  render(<RemindersPage navigate={() => {}} />);
  await user.type(screen.getByPlaceholderText("Remind me to…"), "Water plants{Shift>}{Enter}{/Shift}Call mum");
  await user.click(screen.getByRole("button", { name: "This evening" }));
  vi.setSystemTime(new Date(2026, 11, 26, 19, 0));
  await user.click(screen.getByRole("button", { name: "Create 2 reminders" }));

  const evening = new Date(2026, 11, 26, 18, 0).toISOString();
  expect(savedTimes()).toEqual([evening, evening]);
});

it("fills in the time a preset in the form showed", async () => {
  vi.setSystemTime(new Date(2026, 11, 26, 17, 0));
  const user = userEvent.setup();
  render(<RemindersPage navigate={() => {}} />);
  await user.click(screen.getByRole("button", { name: "More options…" }));
  const form = within(screen.getByRole("dialog"));
  vi.setSystemTime(new Date(2026, 11, 26, 19, 0));
  await user.click(form.getByRole("button", { name: "This evening" }));

  expect(form.getByRole("button", { name: /^Date/ }).textContent).toContain("Dec 26");
  expect(form.getByLabelText<HTMLInputElement>("Time").value).toBe("18:00");
});

it("a form left open drops a preset whose label stopped being true", async () => {
  vi.setSystemTime(new Date(2026, 11, 26, 17, 0));
  render(
    <ScheduleEditorDialog open title="New" initial={defaultEditorState()} onCancel={() => {}} onSave={() => {}} />,
  );
  screen.getByRole("button", { name: "This evening" });
  vi.setSystemTime(new Date(2026, 11, 26, 19, 0));
  fireEvent.focus(window);

  expect(screen.queryByRole("button", { name: "This evening" })).toBeNull();
});

it("draws no row again while a reminder is typed", async () => {
  const draws = vi.fn(() => true);
  Object.assign((globalThis as unknown as { $tw: { wiki: object } }).$tw.wiki, { tiddlerExists: draws });
  const items = ["a", "b", "c"].map((id) => [
    id,
    {
      id,
      text: id,
      linkedTiddler: "Note",
      schedule: { type: "once", at: new Date().toISOString() },
      createdAt: new Date().toISOString(),
      done: false,
    },
  ]);
  text = serializeStore({ version: 1, items: Object.fromEntries(items) });
  const user = userEvent.setup();
  render(<RemindersPage navigate={() => {}} />);
  draws.mockClear();

  const field = screen.getByPlaceholderText<HTMLTextAreaElement>("Remind me to…");
  await user.type(field, "Water plants");
  expect(draws).toHaveBeenCalledTimes(0);

  await user.type(field, "{Enter}");
  expect(field.value).toBe("");
  expect(screen.getByText("Water plants")).toBeTruthy();

  await user.type(field, "Call home");
  await user.click(screen.getByRole("button", { name: "More options…" }));
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(field.value).toBe("");

  await user.type(field, "Tea{Shift>}{Enter}{/Shift}Milk{Enter}");
  await user.click(screen.getByRole("button", { name: "Create 2 reminders" }));
  expect(field.value).toBe("");
});
