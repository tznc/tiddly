import { render, waitFor } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { twPutTiddler } from "../../../src/lib/api";
import { captureDocument } from "../capture";

// Puts `title` alone into the story river so its `.tc-tiddler-frame` renders,
// mutating the live in-iframe wiki directly (not via the disk-backed bridge) so it
// takes effect immediately instead of waiting on the sync adaptor's poll cycle.
const openTiddler = (iframeWin: Window, title: string): void => {
  const tw = (
    iframeWin as unknown as {
      $tw: {
        wiki: { getTiddler(t: string): { fields: Record<string, unknown> } | undefined; addTiddler(t: unknown): void };
        Tiddler: new (...parts: unknown[]) => unknown;
      };
    }
  ).$tw;
  const existing = tw.wiki.getTiddler("$:/StoryList");
  tw.wiki.addTiddler(new tw.Tiddler(existing, { list: `[[${title}]]` }));
};

it("captures the table floating toolbar appearing when the caret is inside a table", async () => {
  render(<App />);
  const wiki = new TestWiki();

  const tableText = "|!Name|!Age|\n|Alice|30|\n|Bob|24|\n";

  const { iframeDoc, iframeBody, iframeWin, user } = await wiki.open();
  await twPutTiddler("Table Note", { text: tableText, type: "text/vnd.tiddlywiki" });

  await waitFor(
    () => {
      const tw = (iframeWin as unknown as { $tw: { wiki: { getTiddler(t: string): { fields?: Record<string, unknown> } | undefined } } }).$tw;
      expect(tw.wiki.getTiddler("Table Note")?.fields?.text).toBe(tableText);
    },
    { timeout: 15000 },
  );
  openTiddler(iframeWin, "Table Note");

  const cell = await waitFor(
    () => {
      const frame = iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Table Note"]') as HTMLElement | null;
      const td = frame?.querySelector<HTMLElement>(".ProseMirror td");
      expect(td).toBeTruthy();
      return td as HTMLElement;
    },
    { timeout: 15000 },
  );

  // No toolbar yet -- the caret hasn't entered the table.
  expect(iframeBody.querySelector('button[aria-label="Insert row below"]')).toBeNull();

  await captureDocument(iframeDoc, {
    name: "table-floating-toolbar-01-before",
    expectations: [
      "A wikitext table with header row 'Name'/'Age' and two data rows (Alice/30, Bob/24) is visible in the tiddler body.",
      "No floating toolbar with row/column icon buttons is visible above or near the table.",
    ],
  });

  // A single click both focuses the editor and places the caret in one native gesture in
  // real browsers, but jsdom's synthetic focus() resets the DOM selection right after
  // ProseMirror places it on the first click; the second click (now already focused) is
  // what actually lands the caret in the cell (see tests/plugins/tiddly-editor.test.tsx).
  await user.click(cell);
  await user.click(cell);

  await waitFor(() => {
    const button = iframeBody.querySelector('button[aria-label="Insert row below"]') as HTMLButtonElement | null;
    expect(button).toBeTruthy();
  });

  // jsdom has no layout engine, so getBoundingClientRect() on the table is a zero rect;
  // floating-ui computes the toolbar's position from that (wrongly) inside jsdom and bakes
  // it into the serialized HTML this capture rasterizes, so the toolbar lands wherever a
  // zero-based calculation puts it rather than above the table. The real app runs in a
  // webview with real layout, so floating-ui positions it correctly there -- this capture
  // can only verify the toolbar exists with the right grouped buttons, not its on-screen
  // position relative to the table.
  await captureDocument(iframeDoc, {
    name: "table-floating-toolbar-02-after",
    expectations: [
      "A small pill-shaped floating toolbar with grouped icon buttons is visible somewhere in the page (its exact position is not meaningful in this capture -- see comment above).",
      "The toolbar's icon buttons include row insert/delete, column insert/delete, merge/split, and a red trash (delete table) icon.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
