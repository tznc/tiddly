import { render, waitFor, within } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki, waitForTiddlerSynced } from "../../../tests/test-utils";
import { twPutTiddler, twReloadWikiStore } from "../../../src/lib/api";
import { captureDocument } from "../capture";
import { shiftDate } from "../../../src/wiki/plugins/tiddly-org/org-core";
import { toFloating } from "../../../src/wiki/plugins/tiddly-org/todo-actions";

it("shows today's agenda on Home and deadline warnings on the Reminders page", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
  const today = toFloating(new Date()).slice(0, 10);
  const day = (n: number) => shiftDate(today, n, "d");

  await twPutTiddler("Submit grant report", {
    text: "",
    todo: "TODO",
    priority: "A",
    deadline: day(-2),
  });
  await twPutTiddler("Lab meeting", {
    text: "",
    scheduled: `${day(0)}T10:00 +1w`,
  });
  await twPutTiddler("Conference abstract", {
    text: "",
    todo: "TODO",
    deadline: `${day(3)} -5d`,
  });
  await twPutTiddler("Thesis draft", {
    text: "",
    todo: "NEXT",
    deadline: day(40),
  });
  await twReloadWikiStore();
  await waitForTiddlerSynced(iframeWin, "Thesis draft");

  await user.click(
    await iframeQueries.findByText("Home", { selector: "button *" }),
  );
  const tile = () => {
    const el = iframeDoc.querySelector(
      '[data-tiddly-part="org-today"]',
    ) as HTMLElement | null;
    if (!el) throw new Error("Today tile not mounted");
    return within(el);
  };
  await waitFor(() => tile().getByText("Submit grant report"));
  expect(tile().queryByText("Thesis draft")).toBeNull();

  await captureDocument(iframeDoc, {
    name: "org-today-01-home-tile",
    expectations: [
      "The Home grid's first tile is 'Today', listing 'Lab meeting' at 10:00, 'Submit grant report' ('2 d. ago', TODO, #A) and 'Conference abstract' ('In 3 d.', TODO).",
      "'Thesis draft' (deadline 40 days out) is not in the Today tile.",
    ],
  });

  // The Home grid re-renders its tiles on wiki changes, so look the row up afresh each time.
  const grant = () =>
    within(
      iframeDoc.querySelector(
        '[data-tiddly-part="org-today"] [data-agenda-entry="Submit grant report"]',
      ) as HTMLElement,
    );
  await user.click(grant().getByTitle("Cycle task state"));
  await waitFor(() =>
    expect(grant().getByTitle("Cycle task state").textContent).toBe("NEXT"),
  );

  await user.click(
    await iframeQueries.findByText("Reminders", { selector: "button *" }),
  );
  const deadlines = await waitFor(() => {
    const el = iframeDoc.querySelector(
      '[data-tiddly-part="reminders:deadlines"]',
    ) as HTMLElement | null;
    if (!el) throw new Error("deadlines section not mounted");
    return within(el);
  });
  deadlines.getByText("Overdue by 2 d.");
  deadlines.getByText("Due in 3 d.");
  expect(deadlines.queryByText("Thesis draft")).toBeNull();

  await captureDocument(iframeDoc, {
    name: "org-today-02-reminders-deadlines",
    expectations: [
      "The Reminders page shows a 'Deadlines' section with 'Submit grant report' (NEXT, red 'Overdue by 2 d.') and 'Conference abstract' (TODO, 'Due in 3 d.').",
      "The sidebar's Reminders entry carries a badge counting the 2 deadlines.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
