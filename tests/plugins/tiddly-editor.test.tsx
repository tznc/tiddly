import path from "node:path";
import { readFileSync } from "node:fs";
import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import App from "../../src/App";
import { twPutTiddler, twRenameTiddler } from "../../src/lib/api";
import { TestWiki } from "../test-utils";

const findTidFileByTitle = (wiki: TestWiki, title: string): string | null => {
  for (const basename of wiki.listTidBasenames()) {
    const tidPath = path.join(wiki.tiddlersDir, basename);
    const text = readFileSync(tidPath, "utf8");
    if (text.includes(`title: ${title}\n`)) return tidPath;
  }
  return null;
};

const readTid = (tidPath: string): string => readFileSync(tidPath, "utf8");

const assertNoDraftFiles = (wiki: TestWiki): void => {
  const draftBasenames = wiki.listTidBasenames().filter((name) => name.includes("Draft of"));
  expect(draftBasenames).toEqual([]);
};

// Tiddlers are edited directly in view mode (Notion/Keep-style, no draft/edit-mode split),
// so writing to one is just: find its card, click into the already-editable body, type.
const typeBodyAndWait = async (
  wiki: TestWiki,
  iframeBody: HTMLElement,
  user: { click: (element: Element) => Promise<void>; keyboard: (text: string) => Promise<void>; tab: () => Promise<void> },
  title: string,
  text: string,
  // Typed text isn't always saved verbatim any more (wikitext-pipeline input rules can
  // transform it, e.g. "# " -> a real heading serialized as "! "), so callers whose
  // saved text diverges from what was typed pass their own assertions here instead of
  // relying on the default containment check.
  verify: (tid: string) => void = (tid) => expect(tid).toContain(text),
): Promise<void> => {
  const frame = await waitFor(() => {
    const element = iframeBody.querySelector(`.tc-tiddler-frame[data-tiddler-title="${title}"]`) as HTMLElement | null;
    expect(element?.querySelector(".ProseMirror")).toBeTruthy();
    return element as HTMLElement;
  }, { timeout: 15000 });

  const editor = frame.querySelector(".ProseMirror") as HTMLElement;
  await user.click(editor);
  // A literal "\n" in a user-event keyboard() string isn't recognized as the "Enter"
  // key (it falls through to an unmapped/"Unknown" key def), so it never reaches
  // ProseMirror's own Enter keymap handler (splitBlock, list exit, etc.) the way a
  // real Enter keydown does. Multi-line typed sequences must spell it out as the
  // `{Enter}` key-descriptor syntax instead of relying on jsdom to synthesize a
  // newline keystroke from a raw "\n" character.
  await user.keyboard(text.replace(/\n/g, "{Enter}"));
  await user.tab();
  await user.keyboard("{Meta>}{Enter}{/Meta}");

  await waitFor(() => {
    const tidPath = findTidFileByTitle(wiki, title);
    expect(tidPath).toBeTruthy();
    verify(readTid(tidPath!));
  });
};

// Puts `title` alone into the story river (mirrors what the navigator widget does for
// `tm-navigate`) so its `.tc-tiddler-frame` renders. Mutates the live in-iframe wiki
// directly (not via the disk-backed bridge) so it takes effect immediately instead of
// waiting on the sync adaptor's external-change poll cycle.
const openTiddler = (iframeWin: Window, title: string): void => {
  const tw = (iframeWin as unknown as { $tw: { wiki: { getTiddler(t: string): { fields: Record<string, unknown> } | undefined; addTiddler(t: unknown): void }; Tiddler: new (...parts: unknown[]) => unknown } }).$tw;
  const existing = tw.wiki.getTiddler("$:/StoryList");
  tw.wiki.addTiddler(new tw.Tiddler(existing, { list: `[[${title}]]` }));
};

// The tiddly-editor widget only re-fetches a tiddler's `text` field at its own mount
// time (its refresh() only reacts to its own attribute bindings, e.g. `readonly`, not
// to the referenced tiddler's content changing) — so a disk-backed write must have
// synced into the live wiki *before* the tiddler is opened, or the editor mounts with
// stale/empty content and never picks up the real text.
const waitForSyncedText = async (iframeWin: Window, title: string, expectedText: string): Promise<void> => {
  await waitFor(() => {
    const tw = (iframeWin as unknown as { $tw: { wiki: { getTiddler(t: string): { fields?: Record<string, unknown> } | undefined } } }).$tw;
    expect(tw.wiki.getTiddler(title)?.fields?.text).toBe(expectedText);
  }, { timeout: 15000 });
};

describe("tiddly-editor integration", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("creates an untitled live tiddler immediately when New note is triggered from cmdk", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeBody, user } = await wiki.open();

    await user.keyboard("{Meta>}k{/Meta}");
    const newNoteItem = await iframeQueries.findByText("New note", { selector: ".cmdk-item .lbl" });
    await user.click(newNoteItem);

    await waitFor(() => {
      const untitled = findTidFileByTitle(wiki!, "Untitled");
      expect(untitled).toBeTruthy();
      assertNoDraftFiles(wiki!);
    });

    await typeBodyAndWait(wiki, iframeBody, user, "Untitled", "cmdk-created-body");

    await waitFor(() => {
      const untitledPath = findTidFileByTitle(wiki!, "Untitled");
      expect(untitledPath).toBeTruthy();
      const tid = readTid(untitledPath!);
      expect(tid).toContain("title: Untitled");
      expect(tid).toContain("cmdk-created-body");
      assertNoDraftFiles(wiki!);
    });
  });

  it("can change the title of a new note", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, user } = await wiki.open();

    await user.click(await iframeQueries.findByRole("button", { name: "New note" }));
    await waitFor(() => expect(findTidFileByTitle(wiki!, "Untitled")).toBeTruthy());

    await twRenameTiddler("Untitled", "Renamed Note Live");

    await waitFor(() => {
      const renamedPath = findTidFileByTitle(wiki!, "Renamed Note Live");
      const untitledPath = findTidFileByTitle(wiki!, "Untitled");
      expect(renamedPath).toBeTruthy();
      expect(untitledPath).toBeNull();
      expect(readTid(renamedPath!)).toContain("title: Renamed Note Live");
      assertNoDraftFiles(wiki!);
    });
  });

  it("creates an untitled live tiddler immediately when New note button", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeBody, user } = await wiki.open();

    await user.click(await iframeQueries.findByRole("button", { name: "New note" }));
    await typeBodyAndWait(wiki, iframeBody, user, "Untitled", "river-button-created-body");

    await waitFor(() => {
      const untitledPath = findTidFileByTitle(wiki!, "Untitled");
      expect(untitledPath).toBeTruthy();
      expect(readTid(untitledPath!)).toContain("river-button-created-body");
      assertNoDraftFiles(wiki!);
    });
  });

  it("keeps readonly untitled as live tiddler without creating draft files", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeBody, iframeWin, user } = await wiki.open();

    await twPutTiddler("Untitled", {
      text: "Read-only untitled",
      type: "text/x-markdown",
      "editor.readonly": "yes",
    });

    // Wait for the field write to sync into the live wiki before triggering "New note",
    // so its existing-tiddler check sees the readonly field rather than racing it.
    await waitFor(() => {
      const tw = (iframeWin as unknown as { $tw: { wiki: { getTiddler(t: string): { fields?: Record<string, unknown> } | undefined } } }).$tw;
      expect(tw.wiki.getTiddler("Untitled")?.fields?.["editor.readonly"]).toBe("yes");
    });

    await user.click(await iframeQueries.findByRole("button", { name: "New note" }));

    const frame = await waitFor(() => {
      const element = iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Untitled"]') as HTMLElement | null;
      expect(element?.querySelector(".ProseMirror")).toBeTruthy();
      return element as HTMLElement;
    }, { timeout: 15000 });
    const editor = frame.querySelector(".ProseMirror") as HTMLElement;
    expect(editor.getAttribute("contenteditable")).toBe("false");

    const untitledPath = findTidFileByTitle(wiki, "Untitled");
    expect(untitledPath).toBeTruthy();
    const before = readTid(untitledPath!);

    await user.click(editor);
    await user.keyboard("attempted-edit-on-readonly");
    await user.tab();

    await waitFor(() => {
      const after = readTid(untitledPath!);
      expect(after).toBe(before);
      assertNoDraftFiles(wiki!);
    });
  });

  it("saves Notion-style typed shortcuts as real wikitext syntax by default", async () => {
    // New notes default to text/vnd.tiddlywiki (the wikitext block pipeline), not
    // Markdown. StarterKit's built-in input rules still convert "# " / "- " / "*text*"
    // while typing (that part is unchanged from the Markdown pipeline), but the saved
    // text is now real TiddlyWiki wikitext syntax rather than Markdown syntax.
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeBody, user } = await wiki.open();

    await user.click(await iframeQueries.findByRole("button", { name: "New note" }));
    await typeBodyAndWait(
      wiki,
      iframeBody,
      user,
      "Untitled",
      // A real ProseMirror Enter continues a bullet list (creates the next list item
      // for you), so a genuine typed sequence gives the "- " marker only for the first
      // item; retyping "- " on the already-created second item would insert it as
      // literal text instead of starting a new bullet. Two Enters after "item two"
      // creates then lifts an empty trailing item, exiting the list before "*emphasis*".
      "# Heading One\n\n- item one\nitem two\n\n*emphasis*",
      (tid) => {
        expect(tid).toContain("! Heading One");
        expect(tid).toContain("* item one");
        expect(tid).toContain("* item two");
        expect(tid).toContain("//emphasis//");
        expect(tid).toContain("type: text/vnd.tiddlywiki");
      },
    );
  });

  it("keeps the legacy Markdown pipeline for tiddlers explicitly typed text/x-markdown", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();

    await twPutTiddler("Legacy Markdown Note", { text: "", type: "text/x-markdown" });
    await waitForSyncedText(iframeWin, "Legacy Markdown Note", "");
    openTiddler(iframeWin, "Legacy Markdown Note");

    await typeBodyAndWait(wiki, iframeBody, user, "Legacy Markdown Note", "# Heading One");

    await waitFor(() => {
      const tidPath = findTidFileByTitle(wiki!, "Legacy Markdown Note");
      expect(tidPath).toBeTruthy();
      const tid = readTid(tidPath!);
      expect(tid).toContain("# Heading One");
      expect(tid).toContain("type: text/x-markdown");
    });
  });

  it("renders a raw HTML block as one rendered block in presentation mode", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin } = await wiki.open();

    const htmlSource = '<div class="callout">Hello from raw HTML</div>';
    await twPutTiddler("Html Block Note", { text: htmlSource, type: "text/vnd.tiddlywiki" });
    await waitForSyncedText(iframeWin, "Html Block Note", htmlSource);
    openTiddler(iframeWin, "Html Block Note");

    const calloutDiv = await waitFor(() => {
      const frame = iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Html Block Note"]') as HTMLElement | null;
      const div = frame?.querySelector<HTMLElement>('div[class~="callout"]');
      expect(div).toBeTruthy();
      return div as HTMLElement;
    }, { timeout: 15000 });
    expect(calloutDiv.textContent).toContain("Hello from raw HTML");
  });

  // Traced (not just suspected): clicking the callout div does reach htmlBlock's React
  // onClick, which calls focusBlock() → correctly dispatches a NodeSelection over the
  // atom node (fixed alongside this test — focusBlock previously called
  // setTextSelection(pos + 1), which throws for any atom block with no addressable
  // interior; see useBlockFocus.ts). That selection *is* applied. But the same native
  // "click" DOM event then continues bubbling to ProseMirror's own view.dom listener,
  // where prosemirror-gapcursor's handleClick prop runs view.posAtCoords(event) to
  // decide whether the click landed "inside" a selectable node; if so it backs off, if
  // not it overwrites the selection with a GapCursor. posAtCoords needs real layout
  // geometry to map coordinates to a position, which jsdom cannot provide (same class
  // of gap as the Range.getClientRects/getBoundingClientRect stubs in tests/setup.ts,
  // but not stubbable the same way — there's no generic "no layout info" answer for
  // "which node did this click land in"). So in jsdom the GapCursor always wins,
  // immediately reverting our correct NodeSelection back to unfocused, and the block
  // never swaps to its editable textarea — independent of firing the click via
  // @testing-library/user-event or a raw DOM `click` event; both were tried directly
  // against ProseMirror's own event handling, not just through this test's helpers.
  // In a real browser posAtCoords has real geometry to work with, so the click resolves
  // inside the atom node and gapcursor's handleClick backs off, leaving focusBlock()'s
  // NodeSelection in place — i.e. the underlying app behavior is expected to work; only
  // observing it under jsdom is blocked. Skipped rather than asserted around, since the
  // remaining code path isn't something this test suite can exercise honestly.
  it.skip("swaps a raw HTML block to its editable textarea when clicked (unobservable under jsdom, see comment above)", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();

    const htmlSource = '<div class="callout">Hello from raw HTML</div>';
    await twPutTiddler("Html Block Note", { text: htmlSource, type: "text/vnd.tiddlywiki" });
    await waitForSyncedText(iframeWin, "Html Block Note", htmlSource);
    openTiddler(iframeWin, "Html Block Note");

    const calloutDiv = await waitFor(() => {
      const frame = iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Html Block Note"]') as HTMLElement | null;
      const div = frame?.querySelector<HTMLElement>('div[class~="callout"]');
      expect(div).toBeTruthy();
      return div as HTMLElement;
    }, { timeout: 15000 });

    await user.click(calloutDiv);

    const textarea = await waitFor(() => {
      const frame = iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Html Block Note"]') as HTMLElement | null;
      const el = frame?.querySelector<HTMLTextAreaElement>('[data-block="htmlBlock"] textarea');
      expect(el).toBeTruthy();
      return el as HTMLTextAreaElement;
    });
    expect(textarea.value).toBe(htmlSource);
  });

  it("shows a floating table toolbar when editing a table, and inserts a row below via it", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();

    const tableText = "|!Name|!Age|\n|Alice|30|\n";
    await twPutTiddler("Table Note", { text: tableText, type: "text/vnd.tiddlywiki" });
    await waitForSyncedText(iframeWin, "Table Note", tableText);
    openTiddler(iframeWin, "Table Note");

    const cell = await waitFor(() => {
      const frame = iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Table Note"]') as HTMLElement | null;
      const td = frame?.querySelector<HTMLElement>(".ProseMirror td");
      expect(td).toBeTruthy();
      return td as HTMLElement;
    }, { timeout: 15000 });

    // No toolbar until the caret is actually inside the table.
    expect(iframeBody.querySelector('button[aria-label="Insert row below"]')).toBeNull();

    // A single click both focuses the editor and places the caret in one native gesture in
    // real browsers, but jsdom's synthetic focus() resets the DOM selection right after
    // ProseMirror places it on the first click; the second click (now already focused) is
    // what actually lands the caret in the cell.
    await user.click(cell);
    await user.click(cell);

    const addRowBelow = await waitFor(() => {
      const button = iframeBody.querySelector('button[aria-label="Insert row below"]') as HTMLButtonElement | null;
      expect(button).toBeTruthy();
      return button as HTMLButtonElement;
    });
    await user.click(addRowBelow);

    await waitFor(() => {
      const tidPath = findTidFileByTitle(wiki!, "Table Note");
      expect(tidPath).toBeTruthy();
      const tid = readTid(tidPath!);
      const rowLines = tid.split("\n").filter((line) => line.trim().startsWith("|"));
      expect(rowLines).toHaveLength(3);
      expect(tid).toContain("|Alice|30|");
    });
  });

  it("can write custom wikitext macros in the block editor that will get rendered correctly", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeBody, user } = await wiki.open();

    await user.click(await iframeQueries.findByRole("button", { name: "New note" }));
    await typeBodyAndWait(wiki, iframeBody, user, "Untitled", "<<now \"YYYY\">> custom-macro");

    await waitFor(() => {
      const untitledPath = findTidFileByTitle(wiki!, "Untitled");
      expect(untitledPath).toBeTruthy();
      const tid = readTid(untitledPath!);
      expect(tid).toContain("<<now \"YYYY\">> custom-macro");
      assertNoDraftFiles(wiki!);
    });
  });
});
