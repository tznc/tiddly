import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import App from "../../../src/App";
import { twPutTiddler } from "../../../src/lib/api";
import { TestWiki, waitForTiddlerSynced } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

const STORE = "$:/plugins/tiddly-reminders/Store";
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

it("captures reminders on the calendar", async () => {
  render(<App />);
  const wiki = new TestWiki();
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
  const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
  await twPutTiddler("Standup", {
    tags: "CalendarEvent",
    "calendar-start": dayAt(1, 10),
    "calendar-end": dayAt(1, 10, 15),
  });
  await twPutTiddler(STORE, { type: "application/json", text: JSON.stringify({ version: 1, items }) });
  await waitForTiddlerSynced(iframeWin, STORE);
  await waitForTiddlerSynced(iframeWin, "Standup");

  await user.click(await iframeQueries.findByLabelText("Calendar view"));
  await iframeQueries.findByText("Water plants");
  expect(iframeDoc.querySelector('[data-tiddly-part="sidebar:reminders"]')).toBeNull();
  await captureDocument(iframeDoc, {
    name: "calendar-reminders-01-agenda",
    expectations: [
      "The sidebar has no Reminders entry; the Calendar entry carries a count badge of 1.",
      "Under Today, 'Pay invoice' shows as a dashed reminder card with a bell, checkbox and red 'Overdue' badge.",
      "Under Tomorrow, 'Water plants' (9 AM) sits before the solid 'Standup' event card (10 AM), then 'Gym' with a repeat icon.",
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
