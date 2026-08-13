import path from "node:path";
import { readFileSync } from "node:fs";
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

const findTidFileByTitle = (wiki: TestWiki, title: string): string | null => {
  for (const basename of wiki.listTidBasenames()) {
    const tidPath = path.join(wiki.tiddlersDir, basename);
    const text = readFileSync(tidPath, "utf8");
    if (text.includes(`title: ${title}\n`)) return tidPath;
  }
  return null;
};
const readTid = (tidPath: string): string => readFileSync(tidPath, "utf8");

// Opens `title` (a table tiddler already written to disk) and waits for its ProseMirror
// table to actually render, returning the frame element for further querying.
const openAndWaitForTable = async (
  wiki: TestWiki,
  iframeBody: HTMLElement,
  iframeWin: Window,
  title: string,
  tableText: string,
): Promise<HTMLElement> => {
  await waitFor(
    () => {
      const tw = (iframeWin as unknown as { $tw: { wiki: { getTiddler(t: string): { fields?: Record<string, unknown> } | undefined } } }).$tw;
      expect(tw.wiki.getTiddler(title)?.fields?.text).toBe(tableText);
    },
    { timeout: 15000 },
  );
  openTiddler(iframeWin, title);
  return waitFor(
    () => {
      const frame = iframeBody.querySelector(`.tc-tiddler-frame[data-tiddler-title="${title}"]`) as HTMLElement | null;
      expect(frame?.querySelector(".ProseMirror td, .ProseMirror th")).toBeTruthy();
      return frame as HTMLElement;
    },
    { timeout: 15000 },
  );
};

const getCellByText = (frame: HTMLElement, text: string): HTMLElement => {
  const cells = Array.from(frame.querySelectorAll<HTMLElement>(".ProseMirror td, .ProseMirror th"));
  const found = cells.find((cellEl) => cellEl.textContent?.trim() === text);
  if (!found) throw new Error(`cell with text "${text}" not found among [${cells.map((c) => c.textContent).join(", ")}]`);
  return found;
};

// A single click both focuses the editor and places the caret in one native gesture in real
// browsers, but jsdom's synthetic focus() resets the DOM selection right after ProseMirror
// places it on the first click, and how many clicks it takes to settle is not perfectly
// consistent run to run (see tests/plugins/tiddly-editor.test.tsx for the same note). Retry
// clicking until the toolbar actually shows up rather than assuming a fixed click count.
const focusCell = async (
  user: ReturnType<typeof import("@testing-library/user-event").default.setup>,
  iframeBody: HTMLElement,
  cell: HTMLElement,
): Promise<void> => {
  for (let attempt = 0; attempt < 8; attempt++) {
    await user.click(cell);
    try {
      await waitFor(
        () => {
          expect(iframeBody.querySelector('button[aria-label="Insert row below"]')).toBeTruthy();
        },
        { timeout: 500 },
      );
      return;
    } catch {
      // Not focused/positioned in the table yet -- click again.
    }
  }
  throw new Error("table floating toolbar never appeared after repeated clicks into the cell");
};

const clickToolbarButton = async (
  user: ReturnType<typeof import("@testing-library/user-event").default.setup>,
  iframeBody: HTMLElement,
  label: string,
): Promise<void> => {
  const button = await waitFor(() => {
    const btn = iframeBody.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;
    expect(btn).toBeTruthy();
    expect(btn?.disabled).toBe(false);
    return btn as HTMLButtonElement;
  });
  await user.click(button);
};

const countCellsInRowLine = (line: string): number => (line.match(/\|/g) ?? []).length - 1;

it("captures the table floating toolbar appearing when the caret is inside a table", async () => {
  render(<App />);
  const wiki = new TestWiki();

  const tableText = "|!Name|!Age|\n|Alice|30|\n|Bob|24|\n";

  const { iframeDoc, iframeBody, iframeWin, user } = await wiki.open();
  await twPutTiddler("Table Note", { text: tableText, type: "text/vnd.tiddlywiki" });
  const frame = await openAndWaitForTable(wiki, iframeBody, iframeWin, "Table Note", tableText);
  const cell = getCellByText(frame, "Alice");

  // No toolbar yet -- the caret hasn't entered the table.
  expect(iframeBody.querySelector('button[aria-label="Insert row below"]')).toBeNull();

  await captureDocument(iframeDoc, {
    name: "table-floating-toolbar-01-before",
    expectations: [
      "A wikitext table with header row 'Name'/'Age' and two data rows (Alice/30, Bob/24) is visible in the tiddler body.",
      "No floating toolbar with row/column icon buttons is visible above or near the table.",
    ],
  });

  await focusCell(user, iframeBody, cell);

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

it("row toolbar buttons insert a row above, a row below, then delete the original row", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const tableText = "|!Name|!Age|\n|Alice|30|\n|Bob|24|\n";

  const { iframeDoc, iframeBody, iframeWin, user } = await wiki.open();
  await twPutTiddler("Row Ops Note", { text: tableText, type: "text/vnd.tiddlywiki" });
  const frame = await openAndWaitForTable(wiki, iframeBody, iframeWin, "Row Ops Note", tableText);
  const aliceCell = getCellByText(frame, "Alice");
  await focusCell(user, iframeBody, aliceCell);

  await captureDocument(iframeDoc, {
    name: "table-toolbar-rows-01-before",
    expectations: ["The table has exactly 3 rows: a Name/Age header, an Alice/30 row, and a Bob/24 row."],
  });

  await clickToolbarButton(user, iframeBody, "Insert row above");
  await waitFor(() => {
    const tidPath = findTidFileByTitle(wiki, "Row Ops Note");
    expect(tidPath).toBeTruthy();
    const rowLines = readTid(tidPath!)
      .split("\n")
      .filter((line) => line.trim().startsWith("|"));
    expect(rowLines).toHaveLength(4);
  });

  await clickToolbarButton(user, iframeBody, "Insert row below");
  await waitFor(() => {
    const tidPath = findTidFileByTitle(wiki, "Row Ops Note")!;
    const rowLines = readTid(tidPath)
      .split("\n")
      .filter((line) => line.trim().startsWith("|"));
    expect(rowLines).toHaveLength(5);
  });

  await captureDocument(iframeDoc, {
    name: "table-toolbar-rows-02-after-inserts",
    expectations: [
      "The table now has 5 rows: the header, an empty row, the Alice/30 row, another empty row, then Bob/24 -- 'Insert row above' and 'Insert row below' both worked around the Alice row.",
    ],
  });

  await clickToolbarButton(user, iframeBody, "Delete row");
  await waitFor(() => {
    const tidPath = findTidFileByTitle(wiki, "Row Ops Note")!;
    const tid = readTid(tidPath);
    const rowLines = tid.split("\n").filter((line) => line.trim().startsWith("|"));
    expect(rowLines).toHaveLength(4);
    expect(tid).not.toContain("Alice");
    expect(tid).toContain("Bob");
  });

  await captureDocument(iframeDoc, {
    name: "table-toolbar-rows-03-after-delete",
    expectations: [
      "The table now has 4 rows: the header, two empty rows, then Bob/24 -- the Alice row (where the caret was) is gone, proving 'Delete row' removed the row containing the caret.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);

it("column toolbar buttons insert a column left, a column right, then delete the original column", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const tableText = "|!Name|!Age|\n|Alice|30|\n";

  const { iframeDoc, iframeBody, iframeWin, user } = await wiki.open();
  await twPutTiddler("Column Ops Note", { text: tableText, type: "text/vnd.tiddlywiki" });
  const frame = await openAndWaitForTable(wiki, iframeBody, iframeWin, "Column Ops Note", tableText);
  const ageCell = getCellByText(frame, "Age");
  await focusCell(user, iframeBody, ageCell);

  await captureDocument(iframeDoc, {
    name: "table-toolbar-columns-01-before",
    expectations: ["The table has exactly 2 columns, headed 'Name' and 'Age', with one data row Alice/30."],
  });

  await clickToolbarButton(user, iframeBody, "Insert column left");
  await waitFor(() => {
    const tidPath = findTidFileByTitle(wiki, "Column Ops Note")!;
    const headerLine = readTid(tidPath)
      .split("\n")
      .find((line) => line.startsWith("|!"))!;
    expect(countCellsInRowLine(headerLine)).toBe(3);
  });

  await clickToolbarButton(user, iframeBody, "Insert column right");
  await waitFor(() => {
    const tidPath = findTidFileByTitle(wiki, "Column Ops Note")!;
    const headerLine = readTid(tidPath)
      .split("\n")
      .find((line) => line.startsWith("|!"))!;
    expect(countCellsInRowLine(headerLine)).toBe(4);
  });

  await captureDocument(iframeDoc, {
    name: "table-toolbar-columns-02-after-inserts",
    expectations: [
      "The table now has 4 columns: Name, an empty column, Age, another empty column -- 'Insert column left' and 'Insert column right' both worked around the Age column.",
    ],
  });

  await clickToolbarButton(user, iframeBody, "Delete column");
  await waitFor(() => {
    const tidPath = findTidFileByTitle(wiki, "Column Ops Note")!;
    const tid = readTid(tidPath);
    const headerLine = tid.split("\n").find((line) => line.startsWith("|!"))!;
    expect(countCellsInRowLine(headerLine)).toBe(3);
    expect(tid).not.toContain("Age");
    expect(tid).not.toContain("30");
    expect(tid).toContain("Name");
    expect(tid).toContain("Alice");
  });

  await captureDocument(iframeDoc, {
    name: "table-toolbar-columns-03-after-delete",
    expectations: [
      "The table now has 3 columns (Name, empty, empty) -- the Age column (where the caret was, containing '30') is gone, proving 'Delete column' removed the column containing the caret.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);

it("merge cells and split cell buttons are disabled until a real multi-cell selection exists", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const tableText = "|!Name|!Age|\n|Alice|30|\n";

  const { iframeDoc, iframeBody, iframeWin, user } = await wiki.open();
  await twPutTiddler("Merge Ops Note", { text: tableText, type: "text/vnd.tiddlywiki" });
  const frame = await openAndWaitForTable(wiki, iframeBody, iframeWin, "Merge Ops Note", tableText);
  const aliceCell = getCellByText(frame, "Alice");
  await focusCell(user, iframeBody, aliceCell);

  // With just a caret (not a multi-cell selection), neither operation is valid yet.
  // Merging/splitting requires a real prosemirror-tables CellSelection, which in a real
  // browser comes from dragging the mouse across two or more cells. Reproducing that drag
  // through userEvent's synthetic pointer sequence was tried here and repeatedly collapsed
  // back to a GapCursor at the very start of the document mid-gesture (the same jsdom
  // focus/selection-reset quirk documented on focusCell above, but retriggered by the
  // pointerdown/pointermove/pointerup sequence instead of a plain click) -- so this capture
  // only proves the buttons correctly start disabled, not the full merge flow. The
  // corresponding round-trip behavior (does a merged cell survive being saved as wikitext)
  // is instead proven directly against the serializer in wikitext/serializeWikitext.test.ts,
  // which doesn't depend on driving a mouse gesture at all.
  const mergeButton = iframeBody.querySelector('button[aria-label="Merge cells"]') as HTMLButtonElement;
  const splitButton = iframeBody.querySelector('button[aria-label="Split cell"]') as HTMLButtonElement;
  expect(mergeButton.disabled).toBe(true);
  expect(splitButton.disabled).toBe(true);

  // The disabled state above is proven by the DOM assertions, not by this picture: per the
  // jsdom-has-no-layout-engine note on the first `it` in this file, the toolbar's frozen
  // position varies with the exact DOM/doc shape and can land fully off the visible canvas
  // (as it does for this table), so this capture only shows the table itself.
  await captureDocument(iframeDoc, {
    name: "table-toolbar-merge-01-buttons-disabled",
    expectations: [
      "A Name/Age table with one Alice/30 row is visible in the tiddler body (the toolbar's disabled-button state is verified via DOM assertions in this spec, not visible in this particular capture -- see comment above).",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);

it("delete table button removes the entire table", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const tableText = "|!Name|!Age|\n|Alice|30|\n";

  const { iframeDoc, iframeBody, iframeWin, user } = await wiki.open();
  await twPutTiddler("Delete Table Note", { text: tableText, type: "text/vnd.tiddlywiki" });
  const frame = await openAndWaitForTable(wiki, iframeBody, iframeWin, "Delete Table Note", tableText);
  const aliceCell = getCellByText(frame, "Alice");
  await focusCell(user, iframeBody, aliceCell);

  await captureDocument(iframeDoc, {
    name: "table-toolbar-delete-table-01-before",
    // The toolbar's own position is not meaningful in this capture -- see the jsdom
    // layout-engine note on the first `it` in this file.
    expectations: ["A Name/Age table with one Alice/30 row is visible in the tiddler body."],
  });

  await clickToolbarButton(user, iframeBody, "Delete table");

  await waitFor(() => {
    const tidPath = findTidFileByTitle(wiki, "Delete Table Note");
    expect(tidPath).toBeTruthy();
    const tid = readTid(tidPath!);
    expect(tid).not.toContain("Alice");
    expect(tid).not.toContain("|!Name");
  });

  await captureDocument(iframeDoc, {
    name: "table-toolbar-delete-table-02-after",
    expectations: ["The table is completely gone from the tiddler body -- no Name/Age header or Alice/30 row is visible anywhere."],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
