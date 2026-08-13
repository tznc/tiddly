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

it("captures the Reminders page (Google Inbox style) through the real UI", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeBody, iframeQueries, iframeWin, user } = await wiki.open();

  // A normal note, used later to exercise the "Remind me" ViewToolbar button.
  await twPutTiddler("MeetingNotes", { text: "Discuss Q3 roadmap" });

  // Seed one overdue one-off reminder directly into the reminders store tiddler, the same
  // way the app itself persists it, so the Overdue bucket is exercised without needing to
  // type into a native <input type="datetime-local"> (unreliable under jsdom).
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

  const tw = (iframeWin as unknown as {
    $tw: { wiki: { getTiddler(t: string): { fields?: Record<string, unknown> } | undefined } };
  }).$tw;
  await waitFor(() => {
    expect(tw.wiki.getTiddler("MeetingNotes")).toBeTruthy();
    expect(tw.wiki.getTiddler(REMINDERS_STORE_TITLE)?.fields?.text).toContain("Pay rent");
  });

  await user.click(await iframeQueries.findByText("Reminders", { selector: "button *" }));
  await iframeQueries.findByText("Pay rent");
  await captureDocument(iframeDoc, {
    name: "reminders-01-overdue-seed",
    expectations: [
      "The Reminders page is open, with an 'Overdue' section header visible.",
      "A reminder row reading 'Pay rent' appears under Overdue, with a schedule badge.",
    ],
  });

  // Quick-add bar + one-click preset chip.
  await user.type(await iframeQueries.findByPlaceholderText("Remind me to…"), "Grab groceries");
  await user.click(await iframeQueries.findByText("Tomorrow morning"));
  await iframeQueries.findByText("Grab groceries");
  await captureDocument(iframeDoc, {
    name: "reminders-02-quick-add-preset",
    expectations: [
      "A new reminder 'Grab groceries' appears under an 'Upcoming' (or 'Today') section with a 'Tomorrow' schedule badge.",
      "The earlier 'Pay rent' reminder is still visible under Overdue.",
    ],
  });

  // Open the full schedule dialog and step through its three modes.
  await user.type(await iframeQueries.findByPlaceholderText("Remind me to…"), "Renew passport");
  await user.click(await iframeQueries.findByText("Schedule…"));
  await iframeQueries.findByText("New reminder");
  await captureDocument(iframeDoc, {
    name: "reminders-03-schedule-dialog-once",
    expectations: [
      "A dialog titled 'New reminder' is open with three tabs: Once, Recurring, Days of week.",
      "The Once tab is active and shows a date & time input, plus a row of quick-preset chips.",
    ],
  });

  await user.click(await iframeQueries.findByText("Recurring", { selector: "button" }));
  await captureDocument(iframeDoc, {
    name: "reminders-04-schedule-dialog-recurring",
    expectations: [
      "The Recurring tab is now active, showing a 'Starting' date/time field and an 'Every [N] day(s)' numeric input.",
    ],
  });

  await user.click(await iframeQueries.findByText("Days of week", { selector: "button" }));
  await captureDocument(iframeDoc, {
    name: "reminders-05-schedule-dialog-weekly",
    expectations: [
      "The 'Days of week' tab is active, showing seven round weekday-toggle buttons (S M T W T F S) and a time field.",
    ],
  });

  await user.click(await iframeQueries.findByText("Cancel", { selector: "button" }));
  await iframeQueries.findByText("Grab groceries"); // dialog closed, page visible again

  // Mark the overdue reminder done -> it should hide, then reappear under "Show completed".
  const payRentRow = (await iframeQueries.findByText("Pay rent")).closest(
    "div.flex.items-start",
  ) as HTMLElement;
  await user.click(within(payRentRow).getByRole("checkbox"));
  await iframeQueries.findByText(/Show completed/);
  expect(iframeQueries.queryByText("Pay rent")).toBeNull();

  await user.click(await iframeQueries.findByText(/Show completed/));
  await iframeQueries.findByText("Pay rent");
  await captureDocument(iframeDoc, {
    name: "reminders-06-completed",
    expectations: [
      "A 'Show completed' / 'Hide completed' toggle has been expanded.",
      "'Pay rent' now appears in the completed list, rendered with strikethrough text.",
    ],
  });

  // "Remind me" ViewToolbar button on a normal note.
  await user.click(await iframeQueries.findByText("All", { selector: "button *" }));
  const meetingNotesFrame = await waitFor(() => {
    const frame = iframeBody.querySelector(
      '.tc-tiddler-frame[data-tiddler-title="MeetingNotes"]',
    ) as HTMLElement | null;
    expect(frame).toBeTruthy();
    return frame as HTMLElement;
  });
  const meetingNotesQueries = within(meetingNotesFrame);
  await meetingNotesQueries.findByTitle("Remind me about this", { selector: "button" });
  await captureDocument(iframeDoc, {
    name: "reminders-07-toolbar-button",
    expectations: [
      "The MeetingNotes note card's toolbar row (top-right of the card) shows a small clock/alarm icon button alongside its other action icons (close, done, delete, more).",
    ],
  });

  await user.click(await meetingNotesQueries.findByTitle("Remind me about this", { selector: "button" }));
  await user.click(await iframeQueries.findByText("Reminders", { selector: "button *" }));
  await iframeQueries.findByText("Follow up: MeetingNotes");
  await captureDocument(iframeDoc, {
    name: "reminders-08-linked-reminder",
    expectations: [
      "A reminder titled 'Follow up: MeetingNotes' is visible on the Reminders page.",
      "That reminder shows a secondary link/label back to 'MeetingNotes'.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
