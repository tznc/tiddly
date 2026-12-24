import { render, waitFor, within } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { twPutTiddler } from "../../../src/lib/api";
import { captureDocument } from "../capture";
import {
  REMINDERS_STORE_TITLE,
  emptyStore,
  serializeStore,
  upsertReminder,
} from "../../../src/wiki/plugins/tiddly-reminders/reminders-core";

const QUICK_ADD_PLACEHOLDER = "Remind me to… (Enter to save, Shift+Enter for a new line)";

it("captures the Calendar's Reminders tab (Google Inbox style) through the real UI", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeBody, iframeQueries, iframeWin, user } = await wiki.open();
  const openRemindersTab = async () => {
    await user.click(await iframeQueries.findByLabelText("Calendar view"));
    await user.click(
      await iframeQueries.findByText("Reminders", { selector: '[data-tiddly-part="calendar:tabs"] button' }),
    );
  };

  await twPutTiddler("MeetingNotes", { text: "Discuss Q3 roadmap" });

  const seededStore = upsertReminder(emptyStore(), {
    id: "seed-overdue",
    text: "Pay rent",
    schedule: { type: "once", at: "2020-01-01T09:00:00.000Z" },
    createdAt: "2020-01-01T00:00:00.000Z",
    done: false,
  });
  await twPutTiddler(REMINDERS_STORE_TITLE, {
    type: "application/json",
    text: serializeStore(seededStore),
  });

  const tw = (
    iframeWin as unknown as {
      $tw: { wiki: { getTiddler(t: string): { fields?: Record<string, unknown> } | undefined } };
    }
  ).$tw;
  await waitFor(() => {
    expect(tw.wiki.getTiddler("MeetingNotes")).toBeTruthy();
    expect(tw.wiki.getTiddler(REMINDERS_STORE_TITLE)?.fields?.text).toContain("Pay rent");
  });

  await openRemindersTab();
  await iframeQueries.findByText("Pay rent");
  await captureDocument(iframeDoc, {
    name: "reminders-01-overdue-seed",
    expectations: [
      "The Calendar's Reminders tab is open, with an 'Overdue' section header visible.",
      "A reminder row reading 'Pay rent' appears under Overdue, with a schedule badge.",
    ],
  });

  await user.type(await iframeQueries.findByPlaceholderText(QUICK_ADD_PLACEHOLDER), "Grab groceries");
  await user.click(await iframeQueries.findByText("Tomorrow morning"));
  await iframeQueries.findByText("Grab groceries");
  await captureDocument(iframeDoc, {
    name: "reminders-02-quick-add-preset",
    expectations: [
      "A new reminder 'Grab groceries' appears under an 'Upcoming' (or 'Today') section with a 'Tomorrow' schedule badge.",
      "The earlier 'Pay rent' reminder is still visible under Overdue.",
    ],
  });

  const quickAddTextarea = (await iframeQueries.findByPlaceholderText(QUICK_ADD_PLACEHOLDER)) as HTMLTextAreaElement;
  const rowsBeforeShiftEnter = quickAddTextarea.rows;
  await user.click(quickAddTextarea);
  await user.type(quickAddTextarea, "Renew passport");
  await user.keyboard("{Shift>}{Enter}{/Shift}");
  await user.type(quickAddTextarea, "Buy stamps");
  await user.keyboard("{Shift>}{Enter}{/Shift}");
  await user.type(quickAddTextarea, "Call the bank");
  await waitFor(() => {
    expect(quickAddTextarea.rows).toBe(rowsBeforeShiftEnter + 2);
  });
  await captureDocument(iframeDoc, {
    name: "reminders-03-multiline-textarea",
    expectations: [
      "The quick-add textarea has grown taller than a single line and shows three lines of typed text: 'Renew passport', 'Buy stamps', 'Call the bank'.",
    ],
  });

  await user.keyboard("{Enter}");
  await iframeQueries.findByText("Create 3 reminders?");
  await captureDocument(iframeDoc, {
    name: "reminders-04-multiline-confirm",
    expectations: [
      "A dialog titled 'Create 3 reminders?' is open, listing the three lines 'Renew passport', 'Buy stamps', and 'Call the bank'.",
      "The dialog has 'Cancel' and 'Create 3 reminders' buttons.",
    ],
  });

  await user.click(await iframeQueries.findByText("Create 3 reminders", { selector: "button" }));
  await iframeQueries.findByText("Renew passport");
  await iframeQueries.findByText("Buy stamps");
  await iframeQueries.findByText("Call the bank");
  await captureDocument(iframeDoc, {
    name: "reminders-05-multiline-created",
    expectations: [
      "Three new reminder rows are now visible on the page: 'Renew passport', 'Buy stamps', and 'Call the bank'.",
    ],
  });

  const renewPassportRow = (await iframeQueries.findByText("Renew passport")).closest(
    "div.flex.items-start",
  ) as HTMLElement;
  await user.click(within(renewPassportRow).getByRole("button", { name: "Edit" }));
  await iframeQueries.findByText("Edit reminder");
  await captureDocument(iframeDoc, {
    name: "reminders-06-edit-dialog-once",
    expectations: [
      "A dialog titled 'Edit reminder' is open with three tabs: Once, Recurring, Days of week.",
      "The Once tab is active and shows a date & time input, plus a row of quick-preset chips.",
    ],
  });

  await user.click(await iframeQueries.findByText("Recurring", { selector: "button" }));
  await captureDocument(iframeDoc, {
    name: "reminders-07-edit-dialog-recurring",
    expectations: [
      "The Recurring tab is now active, showing a 'Starting' date/time field and an 'Every [N] day(s)' numeric input.",
    ],
  });

  await user.click(await iframeQueries.findByText("Days of week", { selector: "button" }));
  await captureDocument(iframeDoc, {
    name: "reminders-08-edit-dialog-weekly",
    expectations: [
      "The 'Days of week' tab is active, showing seven round weekday-toggle buttons (S M T W T F S) and a time field.",
    ],
  });

  await user.click(await iframeQueries.findByText("Cancel", { selector: "button" }));
  await iframeQueries.findByText("Buy stamps");

  const payRentRow = (await iframeQueries.findByText("Pay rent")).closest("div.flex.items-start") as HTMLElement;
  await user.click(within(payRentRow).getByRole("checkbox"));
  await iframeQueries.findByText(/Show completed/);
  expect(iframeQueries.queryByText("Pay rent")).toBeNull();

  await user.click(await iframeQueries.findByText(/Show completed/));
  await iframeQueries.findByText("Pay rent");
  await captureDocument(iframeDoc, {
    name: "reminders-09-completed",
    expectations: [
      "A 'Show completed' / 'Hide completed' toggle has been expanded.",
      "'Pay rent' now appears in the completed list, rendered with strikethrough text.",
    ],
  });

  await user.keyboard("{Meta>}k{/Meta}");
  const searchInput = await iframeQueries.findByPlaceholderText("Search, jump, or run a command…");
  await user.type(searchInput, "MeetingNotes");
  await user.click(await iframeQueries.findByText("MeetingNotes"));
  await iframeQueries.findByText("MeetingNotes", { selector: ".tc-title" });
  const meetingNotesFrame = await waitFor(() => {
    const frame = iframeBody.querySelector(
      '.tc-tiddler-frame[data-tiddler-title="MeetingNotes"]',
    ) as HTMLElement | null;
    expect(frame).toBeTruthy();
    return frame as HTMLElement;
  });
  const meetingNotesQueries = within(meetingNotesFrame);
  await user.click(await meetingNotesQueries.findByTitle("More actions", { selector: "button" }));
  await meetingNotesQueries.findByTitle("Remind me about this", { selector: "button" });
  await captureDocument(iframeDoc, {
    name: "reminders-10-toolbar-button",
    expectations: ["The MeetingNotes note card's More menu lists 'Remind me about this' with a hand-pointing icon."],
  });

  await user.click(await meetingNotesQueries.findByTitle("Remind me about this", { selector: "button" }));
  await openRemindersTab();
  await iframeQueries.findByText("Follow up: MeetingNotes");
  await captureDocument(iframeDoc, {
    name: "reminders-11-linked-reminder",
    expectations: [
      "A reminder titled 'Follow up: MeetingNotes' is visible on the Reminders tab.",
      "That reminder shows a secondary link/label back to 'MeetingNotes'.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
