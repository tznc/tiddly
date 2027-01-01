import { render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import {
  emptyStore,
  parseStore,
  REMINDERS_STORE_TITLE,
  REMINDERS_VIEW_TITLE,
  serializeStore,
  upsertReminder,
  type ReminderV1,
} from "../src/wiki/plugins/tiddly-reminders/reminders-core";
import { TestWiki } from "./test-utils";

const daysFromNow = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  date.setHours(12, 0, 0, 0);
  return date.toISOString();
};

const everyOtherDay: ReminderV1 = {
  id: "stretch",
  text: "Stretch",
  schedule: { type: "interval", anchorAt: daysFromNow(-1), everyDays: 2 },
  createdAt: "2020-01-01T00:00:00.000Z",
  done: false,
  lastCompletedAt: "2020-01-02T00:00:00.000Z",
};

const snoozed = { ...everyOtherDay, snoozedUntil: daysFromNow(0) };

const once = (id: string, text: string, days: number): ReminderV1 => ({
  id,
  text,
  schedule: { type: "once", at: daysFromNow(days) },
  createdAt: "2020-01-01T00:00:00.000Z",
  done: false,
});

describe("ticking a reminder", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const openPage = async (...reminders: ReminderV1[]) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeDoc, iframeWin, user } = await wiki.open();
    const { $tw } = iframeWin as Window & { $tw?: any };
    const items = () => parseStore($tw.wiki.getTiddlerText(REMINDERS_STORE_TITLE, "")).items;
    const text = serializeStore(reminders.reduce(upsertReminder, emptyStore()));
    $tw.wiki.addTiddler({ title: REMINDERS_STORE_TITLE, type: "application/json", text });
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: [REMINDERS_VIEW_TITLE] });
    const row = (name: string) => {
      const label = within(iframeBody).getByText(name, {
        selector: ".tiddly-reminders-manager div",
      });
      return within(label.parentElement!.parentElement!);
    };
    await waitFor(() => row(reminders[0].text));
    const notice = () => within(within(iframeBody).getByRole("status"));
    return { iframeBody, iframeDoc, items, row, notice, user };
  };

  it("says when a repeating one is next, and Undo puts the whole reminder back", async () => {
    const { iframeDoc, items, row, notice, user } = await openPage(snoozed, once("rent", "Pay rent", 3));

    await user.click(row("Stretch").getByRole("checkbox"));

    await waitFor(() => notice().getByText(/^Done: Stretch\. Next: tomorrow, 12:00\sPM$/));
    await waitFor(() => expect(iframeDoc.activeElement).toBe(row("Pay rent").getByRole("checkbox")));

    await user.click(notice().getByRole("button", { name: "Undo" }));

    expect(items().stretch).toEqual(snoozed);
    await waitFor(() => expect(iframeDoc.activeElement).toBe(row("Stretch").getByRole("checkbox")));
  });

  it("says the same after a tick on the Calendar page, and Undo puts it back", async () => {
    const { iframeBody, items, notice, user } = await openPage(snoozed);
    await user.click(within(iframeBody).getByLabelText("Calendar view"));

    await user.click(await within(iframeBody).findByRole("checkbox", { name: "Mark reminder done: Stretch" }));
    await waitFor(() => notice().getByText(/^Done: Stretch\. Next: tomorrow, 12:00\sPM$/));
    expect(items().stretch.snoozedUntil).toBeUndefined();

    await user.click(notice().getByRole("button", { name: "Undo" }));
    expect(items().stretch).toEqual(snoozed);
  });

  it("does not bring back a reminder deleted before Undo", async () => {
    const { items, row, notice, user } = await openPage(everyOtherDay);

    await user.click(row("Stretch").getByRole("checkbox"));
    await user.click(row("Stretch").getByRole("button", { name: "Delete" }));
    await user.click(notice().getByRole("button", { name: "Undo" }));

    expect(items()).toEqual({});
  });

  it("moves the focus to the next row when a one-off reminder leaves the list", async () => {
    const { iframeDoc, row, user } = await openPage(once("rent", "Pay rent", 2), once("tax", "File tax", 3));

    await user.click(row("Pay rent").getByRole("checkbox"));

    await waitFor(() => expect(iframeDoc.activeElement).toBe(row("File tax").getByRole("checkbox")));
  });

  it("replaces the notice on a one-off tick, and its Undo reverts only that one", async () => {
    const rent = once("rent", "Pay rent", 3);
    const { items, row, notice, user } = await openPage(everyOtherDay, rent);

    await user.click(row("Stretch").getByRole("checkbox"));
    const ticked = items().stretch;
    await user.click(row("Pay rent").getByRole("checkbox"));

    await waitFor(() => notice().getByText("Done: Pay rent"));
    await user.click(notice().getByRole("button", { name: "Undo" }));

    expect(items()).toEqual({ stretch: ticked, rent });
  });

  it("does not overwrite a reminder edited before Undo", async () => {
    const { iframeDoc, items, row, notice, user } = await openPage(everyOtherDay);

    await user.click(row("Stretch").getByRole("checkbox"));
    await user.click(row("Stretch").getByRole("button", { name: "Edit" }));
    const dialog = within(within(iframeDoc.body).getByRole("dialog"));
    await user.type(dialog.getByDisplayValue("Stretch"), " legs");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    const edited = items().stretch;
    expect(edited.text).toBe("Stretch legs");

    await user.click(notice().getByRole("button", { name: "Undo" }));

    expect(items().stretch).toEqual(edited);
  });
});
