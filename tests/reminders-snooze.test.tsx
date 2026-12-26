import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReminderSchedule } from "../src/wiki/plugins/tiddly-reminders/reminders-core";
import { RemindersPage } from "../src/wiki/plugins/tiddly-reminders/reminders-ui";

const overdueDaily: ReminderSchedule = {
  type: "interval",
  anchorAt: "2020-01-01T09:00:00.000Z",
  everyDays: 1,
};
let store = "";

const seed = (schedule: ReminderSchedule) => {
  store = JSON.stringify({
    version: 1,
    items: {
      r: {
        id: "r",
        text: "Pay invoice",
        schedule,
        createdAt: "2020-01-01T00:00:00.000Z",
        done: false,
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
});
