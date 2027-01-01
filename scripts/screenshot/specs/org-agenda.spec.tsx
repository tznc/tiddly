import { render, waitFor, within } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki, waitForTiddlerSynced } from "../../../tests/test-utils";
import { twPutTiddler, twReloadWikiStore } from "../../../src/lib/api";
import { captureDocument } from "../capture";
import { shiftDate } from "../../../src/wiki/plugins/tiddly-org/org-core";
import { toFloating } from "../../../src/wiki/plugins/tiddly-org/todo-actions";

it("captures the Agenda tab of the Calendar page with overdue, due and repeating items", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
  const today = toFloating(new Date()).slice(0, 10);
  const day = (n: number) => shiftDate(today, n, "d");

  await twPutTiddler("Submit grant report", { text: "", todo: "TODO", priority: "A", deadline: day(-2) });
  await twPutTiddler("Review chapter 2", { text: "", todo: "NEXT", scheduled: day(-4) });
  await twPutTiddler("Lab meeting", { text: "", scheduled: `${day(0)}T10:00 +1w` });
  await twPutTiddler("Conference abstract", { text: "", todo: "TODO", deadline: day(5) });
  await twPutTiddler("Archived task", { text: "", todo: "DONE", scheduled: day(0) });
  await twReloadWikiStore();
  await waitForTiddlerSynced(iframeWin, "Conference abstract");

  await user.click(await iframeQueries.findByLabelText("Calendar view"));
  await user.click(await iframeQueries.findByText("Agenda", { selector: '[data-tiddly-part="calendar:tabs"] button' }));
  const page = () => {
    const el = iframeDoc.querySelector('[data-tiddly-part="org-agenda"]') as HTMLElement | null;
    if (!el) throw new Error("agenda not mounted");
    return within(el);
  };
  await waitFor(() => page());
  await page().findAllByText("Submit grant report");
  expect(page().queryByText("Archived task")).toBeNull();

  await captureDocument(iframeDoc, {
    name: "org-agenda-01-week",
    expectations: [
      "The Calendar page shows 'Events' and 'Agenda' tabs with Agenda selected; inside it, Week is selected with seven day headings, one starting with 'Today'.",
      "Under Today: 'Submit grant report' (red 'Overdue by 2 days', TODO, #A), 'Review chapter 2' ('Scheduled 4 days ago', NEXT), 'Lab meeting' at '10:00'.",
      "'Archived task' (DONE) does not appear anywhere; 'Submit grant report' also appears on its own (past) deadline day.",
    ],
  });

  const grant = iframeDoc.querySelector('[data-agenda-entry="Submit grant report"]') as HTMLElement;
  await user.click(within(grant).getByTitle("Cycle task state"));
  await waitFor(() => expect(within(grant).getByTitle("Cycle task state").textContent).toBe("NEXT"));
  await user.click(page().getByText("Day"));
  await waitFor(() => expect(iframeDoc.querySelectorAll('[data-tiddly-part="org-agenda"] h3').length).toBe(1));

  await captureDocument(iframeDoc, {
    name: "org-agenda-02-day-after-cycle",
    expectations: [
      "The Day tab is selected and only one day heading ('Today · …') is shown.",
      "'Submit grant report' now shows NEXT instead of TODO.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
