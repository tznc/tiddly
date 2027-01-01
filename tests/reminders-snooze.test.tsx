import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeDueDate, type ReminderSchedule } from "../src/wiki/plugins/tiddly-reminders/reminders-core";
import { RemindersPage } from "../src/wiki/plugins/tiddly-reminders/reminders-ui";

const overdueDaily: ReminderSchedule = {
  type: "interval",
  anchorAt: "2020-01-01T09:00:00.000Z",
  everyDays: 1,
};
const MORNING = new Date(2030, 0, 2, 10);
let store = "";

const seed = (schedule: ReminderSchedule, extra: object = {}) => {
  store = JSON.stringify({
    version: 1,
    items: {
      r: {
        id: "r",
        text: "Pay invoice",
        schedule,
        createdAt: "2020-01-01T00:00:00.000Z",
        done: false,
        ...extra,
      },
    },
  });
};
const stored = () => JSON.parse(store).items.r;

const snooze = async (choice: string) => {
  const user = userEvent.setup();
  render(<RemindersPage navigate={() => {}} />);
  await user.click(screen.getByRole("button", { name: "Snooze" }));
  await user.click(await screen.findByRole("menuitem", { name: choice }));
};

describe("snoozing a due reminder", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(MORNING);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    vi.stubGlobal("$tw", {
      Tiddler: class {
        text: string;
        constructor(_prev: unknown, fields: { text: string }) {
          this.text = fields.text;
        }
      },
      wiki: {
        getTiddler: () => undefined,
        getTiddlerText: () => store,
        filterTiddlers: () => [],
        addTiddler: (tiddler: { text: string }) => {
          store = tiddler.text;
        },
      },
      rootWidget: { dispatchEvent: () => {} },
    });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("moves a one-off reminder to tomorrow morning", async () => {
    seed({ type: "once", at: "2020-01-01T09:00:00.000Z" });
    await snooze("Tomorrow morning");

    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(9, 0, 0, 0);
    expect(stored().schedule).toEqual({
      type: "once",
      at: tomorrow.toISOString(),
    });
    expect(screen.queryByText("Upcoming")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Snooze" })).toBeNull();
  });

  it("delays only the current occurrence of a repeating reminder", async () => {
    seed(overdueDaily);
    await snooze("Next week");

    expect(stored().schedule).toEqual(overdueDaily);
    expect(new Date(stored().snoozedUntil).getTime()).toBeGreaterThan(Date.now() + 5 * 86_400_000);
    expect(screen.queryByText("Upcoming")).not.toBeNull();
    expect(screen.queryByText(/^Snoozed to /)).not.toBeNull();
  });

  it("comes back tomorrow when a snoozed daily reminder is ticked before its snooze ends", async () => {
    seed(overdueDaily);
    await snooze("Next week");
    await userEvent.setup().click(screen.getByRole("checkbox", { name: "Mark reminder done" }));

    expect(stored().snoozedUntil).toBeUndefined();
    const due = computeDueDate(stored(), MORNING).getTime();
    expect(due).toBeGreaterThan(MORNING.getTime());
    expect(due - MORNING.getTime()).toBeLessThanOrEqual(86_400_000);
  });

  const seedTwo = (extra: object = {}) => {
    seed({ type: "once", at: new Date(2030, 0, 1, 9).toISOString() }, extra);
    const data = JSON.parse(store);
    data.items.second = { ...data.items.r, id: "second", text: "Water plants" };
    store = JSON.stringify(data);
  };
  const focusedRow = () => (document.activeElement as HTMLElement).dataset.reminderId;

  it("moves the focus to the next row when the snoozed one leaves its place", async () => {
    seedTwo();
    const user = userEvent.setup();
    render(<RemindersPage navigate={() => {}} />);
    await user.click(screen.getAllByRole("button", { name: "Snooze" })[0]);
    await user.click(await screen.findByRole("menuitem", { name: "Tomorrow morning" }));

    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(focusedRow()).toBe("second"));
  });

  it("keeps the focus on Snooze when the row stays in its place", async () => {
    seed({ type: "once", at: new Date(2030, 0, 2, 9).toISOString() });
    await snooze("In 1 hour");

    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Snooze" })));
  });

  it("moves the focus to the row that is left after Delete, then to the page", async () => {
    seedTwo();
    const user = userEvent.setup();
    const { container } = render(<RemindersPage navigate={() => {}} />);
    await user.click(screen.getAllByRole("button", { name: "Delete" })[1]);
    expect(focusedRow()).toBe("r");

    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(document.activeElement).toBe(container.firstElementChild);
  });

  it("moves the focus to the next completed row after Delete", async () => {
    seedTwo({ done: true, doneAt: "2030-01-01T00:00:00.000Z" });
    const user = userEvent.setup();
    render(<RemindersPage navigate={() => {}} />);
    await user.click(screen.getByRole("button", { name: /^Show completed/ }));
    await user.click(screen.getAllByRole("button", { name: "Delete" })[0]);

    expect(focusedRow()).toBe("second");
  });

  it("offers the four times", async () => {
    seed(overdueDaily);
    const user = userEvent.setup();
    render(<RemindersPage navigate={() => {}} />);
    await user.click(screen.getByRole("button", { name: "Snooze" }));

    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual([
      "In 1 hour",
      "This evening",
      "Tomorrow morning",
      "Next week",
    ]);
  });

  const offered = async () => {
    await userEvent.setup().click(screen.getByRole("button", { name: "Snooze" }));
    return (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
  };

  it("does not offer this evening once it is 18:00, on a page drawn before then", async () => {
    seed(overdueDaily);
    render(<RemindersPage navigate={() => {}} />);
    vi.setSystemTime(new Date(2030, 0, 2, 18));

    expect(await offered()).toEqual(["In 1 hour", "Tomorrow morning", "Next week"]);
  });

  it("offers only times later than the due time", async () => {
    seed({ type: "once", at: new Date(2030, 0, 2, 22).toISOString() });
    render(<RemindersPage navigate={() => {}} />);

    expect(await offered()).toEqual(["Tomorrow morning", "Next week"]);
  });

  it("ignores a snooze that an older app version left behind after a tick", () => {
    seed(overdueDaily, {
      lastCompletedAt: new Date(2030, 0, 2, 9).toISOString(),
      snoozedUntil: new Date(2030, 0, 1, 9).toISOString(),
    });
    render(<RemindersPage navigate={() => {}} />);

    expect(screen.queryByText("Upcoming")).not.toBeNull();
    expect(screen.queryByText(/^Snoozed to /)).toBeNull();
  });
});
