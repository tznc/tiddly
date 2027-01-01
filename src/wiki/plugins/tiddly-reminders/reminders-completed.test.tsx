import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { installConfirmDialog } from "../components/confirm-dialog";
import { emptyStore, parseStore, serializeStore, upsertReminder, type ReminderV1 } from "./reminders-core";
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

beforeAll(installConfirmDialog);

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

const openWith = async (done: Record<string, boolean>) => {
  let store = emptyStore();
  for (const [id, isDone] of Object.entries(done)) {
    store = upsertReminder(store, {
      id,
      text: id,
      schedule: { type: "once", at: scheduledAt.toISOString() },
      createdAt: scheduledAt.toISOString(),
      done: isDone,
    });
  }
  const wiki = { text: serializeStore(store), writes: 0 };
  (globalThis as unknown as { $tw: unknown }).$tw = {
    Tiddler: function (_previous: unknown, fields: object) {
      return fields;
    },
    wiki: {
      getTiddlerText: () => wiki.text,
      getTiddler: () => undefined,
      filterTiddlers: () => [],
      addTiddler: ({ text }: { text: string }) => {
        wiki.text = text;
        wiki.writes += 1;
      },
    },
    rootWidget: { dispatchEvent: () => {} },
  };
  render(<RemindersPage navigate={() => {}} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /Show completed/ }));
  return { user, wiki, left: () => Object.keys(parseStore(wiki.text).items) };
};

const askToDeleteAll = (user: ReturnType<typeof userEvent.setup>) =>
  act(() => user.click(screen.getByRole("button", { name: "Delete all completed" })));

it("deletes all completed reminders in one write after asking", async () => {
  const { user, wiki, left } = await openWith({
    rent: true,
    bank: true,
    passport: false,
  });
  await askToDeleteAll(user);
  expect(
    screen.getByRole("alertdialog", {
      name: "Delete 2 completed reminders?",
      description: "You cannot get them back.",
    }),
  ).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Delete reminders" }));
  expect(left()).toEqual(["passport"]);
  expect(wiki.writes).toBe(1);
  expect(screen.queryByRole("button", { name: /completed/ })).toBeNull();
});

it("keeps them on Cancel", async () => {
  const { user, wiki, left } = await openWith({ rent: true });
  await askToDeleteAll(user);
  expect(screen.getByRole("alertdialog", { name: "Delete 1 completed reminder?" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(left()).toEqual(["rent"]);
  expect(wiki.writes).toBe(0);
});

it("keeps a reminder that was restored while it asked", async () => {
  const { user, wiki, left } = await openWith({ rent: true, bank: true });
  await askToDeleteAll(user);
  const store = parseStore(wiki.text);
  wiki.text = serializeStore(upsertReminder(store, { ...store.items.bank, done: false }));
  await user.click(screen.getByRole("button", { name: "Delete reminders" }));
  expect(left()).toEqual(["bank"]);
});
