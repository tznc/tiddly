import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { twPutTiddler } from "../../../src/lib/api";
import { TestWiki, waitForTiddlerSynced } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

const STORE = "$:/plugins/tiddly-app-reminders/Store";
const at = (days: number, hours: number) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  date.setHours(hours, 0, 0, 0);
  return date.toISOString();
};
const dayAt = (days: number, hours: number, minutes = 0) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(hours)}:${pad(minutes)}:00`;
};

const reminder = (id: string, text: string, schedule: unknown) => ({
  id,
  text,
  schedule,
  createdAt: at(-5, 9),
  done: false,
});
const items = {
  late: reminder("late", "Pay invoice", { type: "once", at: at(-3, 9) }),
  plants: reminder("plants", "Water plants", { type: "once", at: at(1, 9) }),
  gym: reminder("gym", "Gym", { type: "interval", anchorAt: at(1, 18), everyDays: 2 }),
};

const openSeededWiki = async (event: string, options: { phone?: boolean } = {}) => {
  render(<App />);
  const wiki = new TestWiki();
  const session = await wiki.open(options);
  await twPutTiddler(event, {
    tags: "CalendarEvent",
    "calendar-start": dayAt(1, 10),
    "calendar-end": dayAt(1, 10, 15),
    "calendar-source": "Work",
    "calendar-location": "Room 4",
  });
  await twPutTiddler(STORE, { type: "application/json", text: JSON.stringify({ version: 1, items }) });
  await waitForTiddlerSynced(session.iframeWin, STORE);
  await waitForTiddlerSynced(session.iframeWin, event);
  return { wiki, ...session };
};

it("captures reminders on the calendar", async () => {
  const { wiki, iframeDoc, iframeQueries, user } = await openSeededWiki("Standup");

  await user.click(await iframeQueries.findByLabelText("Calendar view"));
  await iframeQueries.findByText("Water plants");
  expect(iframeDoc.querySelector('[data-tiddly-part="sidebar:reminders"]')).toBeNull();
  await captureDocument(iframeDoc, {
    name: "calendar-reminders-01-agenda",
    expectations: [
      "The sidebar has no Reminders entry; the Calendar entry carries a count badge of 1.",
      "Event and reminder titles start at the same x: border, then a calendar icon or a checkbox, then text.",
      "Standup's Google Calendar / Export .ics buttons and the reminders' times sit on the right.",
    ],
  });

  await user.click(await iframeQueries.findByText("New reminder", { selector: "button" }));
  await user.type(await iframeQueries.findByPlaceholderText("Remind me to…"), "Book dentist");
  await captureDocument(iframeDoc, {
    name: "calendar-reminders-02-new-dialog",
    expectations: ["A 'New reminder' dialog is open with 'Book dentist' typed and Once / Recurring / Weekly tabs."],
  });
  await user.click(await iframeQueries.findByText("Save", { selector: "button" }));
  await iframeQueries.findByText("Book dentist", { selector: "button" });

  const late = [...iframeDoc.querySelectorAll('[data-tiddly-part="calendar:reminder"]')].find((c) =>
    c.textContent?.includes("Pay invoice"),
  );
  await user.click(late!.querySelector('input[type="checkbox"]')!);
  await captureDocument(iframeDoc, {
    name: "calendar-reminders-03-created-and-done",
    expectations: [
      "'Book dentist' appears as a reminder card under Today.",
      "'Pay invoice' is checked and struck through, still under Today.",
    ],
  });

  await user.click(
    await iframeQueries.findByText("Reminders", { selector: '[data-tiddly-part="calendar:tabs"] button' }),
  );
  await iframeQueries.findByText("Water plants", { selector: '[data-tiddly-part="calendar:view"] *' });
  await captureDocument(iframeDoc, {
    name: "calendar-reminders-04-reminders-tab",
    expectations: ["The Calendar page shows a 'Reminders' tab selected, rendering the full reminders manager list."],
  });

  wiki.disposeWikiShellIframe();
}, 90000);

it("captures the calendar on a phone", async () => {
  const { wiki, iframeDoc, iframeQueries, user } = await openSeededWiki("Quarterly planning with the whole team", {
    phone: true,
  });

  await user.click(iframeQueries.getByRole("button", { name: "Open sidebar" }));
  await user.click(await iframeQueries.findByLabelText("Calendar view"));
  await iframeQueries.findByText("Water plants", { selector: "button" });
  await captureDocument(iframeDoc, {
    name: "calendar-reminders-05-phone",
    viewport: { width: 390, height: 844 },
    expectations: [
      "The title 'Quarterly planning with the whole team' is readable in full, with its two buttons on a row below it.",
      "Each reminder has its checkbox on the left and its time under the title.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 90000);
