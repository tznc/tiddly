import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki, waitForTiddlerSynced } from "../../../tests/test-utils";
import { twPutTiddler, twReloadWikiStore } from "../../../src/lib/api";
import { captureDocument } from "../capture";

it("shows the TODO board inside the Agenda tab and moves a card by dragging it", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();

  await twPutTiddler("Submit grant report", {
    text: "",
    todo: "TODO",
    priority: "A",
  });
  await twPutTiddler("Conference abstract", { text: "", todo: "TODO" });
  await twPutTiddler("Review chapter 2", {
    text: "",
    todo: "NEXT",
    priority: "B",
  });
  await twPutTiddler("Reply to reviewers", { text: "", todo: "WAIT" });
  await twPutTiddler("Book flights", { text: "", todo: "DONE" });
  await twPutTiddler("Water plants", {
    text: "",
    todo: "TODO",
    scheduled: "2026-01-05 +1w",
  });
  await twReloadWikiStore();
  await waitForTiddlerSynced(iframeWin, "Water plants");

  await user.click(await iframeQueries.findByLabelText("Calendar view"));
  await user.click(
    await iframeQueries.findByText("Agenda", {
      selector: '[data-tiddly-part="calendar:tabs"] button',
    }),
  );
  await user.click(
    await iframeQueries.findByText("Board", { selector: "button" }),
  );
  const board = () => {
    const el = iframeDoc.querySelector(
      '[data-tiddly-part="org-board"]',
    ) as HTMLElement | null;
    if (!el) throw new Error("board not mounted");
    return el;
  };
  const column = (keyword: string) =>
    board().querySelector(
      `[data-tiddly-part="board:column:${keyword}"]`,
    ) as HTMLElement;
  await waitFor(() => within(column("TODO")).getByText("Conference abstract"));

  await captureDocument(iframeDoc, {
    name: "org-board-01-columns",
    expectations: [
      "Inside the Calendar's Agenda tab, an 'Agenda | Board' toggle has Board selected, showing columns TODO, NEXT, WAIT, DONE, CANCELLED in that order with counts.",
      "TODO holds 'Submit grant report' (#A, first), 'Conference abstract' and 'Water plants'; NEXT holds 'Review chapter 2' (#B); WAIT holds 'Reply to reviewers'; DONE holds a struck-through 'Book flights'.",
    ],
  });

  // userEvent has no HTML5 drag-and-drop, so the drag itself is dispatched as DOM drag events.
  const drag = (title: string, keyword: string) => {
    const data = new Map<string, string>();
    const dataTransfer = {
      setData: (k: string, v: string) => data.set(k, v),
      getData: (k: string) => data.get(k) ?? "",
    };
    fireEvent.dragStart(board().querySelector(`[data-todo-card="${title}"]`)!, {
      dataTransfer,
    });
    fireEvent.dragOver(column(keyword), { dataTransfer });
    fireEvent.drop(column(keyword), { dataTransfer });
  };
  drag("Conference abstract", "DONE");
  drag("Water plants", "DONE");
  await waitFor(() => within(column("DONE")).getByText("Conference abstract"));
  const tw = (
    iframeWin as unknown as {
      $tw: {
        wiki: { getTiddler(t: string): { fields: Record<string, unknown> } };
      };
    }
  ).$tw;
  await waitFor(() =>
    expect(
      tw.wiki.getTiddler("Conference abstract").fields.closed,
    ).toBeTruthy(),
  );
  await waitFor(() =>
    expect(tw.wiki.getTiddler("Water plants").fields.scheduled).toBe(
      "2026-01-12 +1w",
    ),
  );
  expect(within(column("TODO")).getByText("Water plants")).toBeTruthy();

  await captureDocument(iframeDoc, {
    name: "org-board-02-after-drag",
    expectations: [
      "'Conference abstract' now sits in the DONE column (struck through) and no longer in TODO; DONE's count is 2.",
      "'Water plants' (a repeating task) stays in TODO after being dropped on DONE, because the repeat moved its date forward.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
