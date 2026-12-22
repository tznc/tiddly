import { render } from "@testing-library/react";
import { it } from "vitest";
import App from "../../../src/App";
import { twPutTiddler } from "../../../src/lib/api";
import { TestWiki, waitForTiddlerSynced } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures a calendar event card", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
  await twPutTiddler("Standup", {
    tags: "CalendarEvent",
    "calendar-start": "2026-08-14T10:00:00",
    "calendar-end": "2026-08-14T10:15:00",
    "calendar-source": "Work",
    "calendar-location": "Room 4",
  });
  await waitForTiddlerSynced(iframeWin, "Standup");

  await user.click(await iframeQueries.findByLabelText("Calendar view"));
  await iframeQueries.findByText("Standup", { selector: "button" });
  await captureDocument(iframeDoc, {
    name: "calendar-event-card-01",
    expectations: [
      "The 'Standup' card's title, time, location and action buttons sit clear of its coloured left border, with visible space between.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
