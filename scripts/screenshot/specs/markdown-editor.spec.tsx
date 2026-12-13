import { render, waitFor } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { twPutTiddler } from "../../../src/lib/api";
import { captureDocument } from "../capture";

// Note: jsdom does not support real contenteditable text insertion (no execCommand/input
// event pipeline ProseMirror relies on), so this spec verifies mounting and static toolbar
// rendering rather than typed-text or slash-menu interaction — those need a real browser.
it("captures the always-editable markdown card (no draft/edit-mode split)", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeBody, iframeQueries, user } = await wiki.open();

  await user.click(await iframeQueries.findByRole("button", { name: "New note" }));

  const frame = await waitFor(() => {
    const element = iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Untitled"]') as HTMLElement | null;
    expect(element?.querySelector(".ProseMirror")).toBeTruthy();
    return element as HTMLElement;
  }, { timeout: 15000 });

  // A freshly created note is directly editable in its card view — no draft, no separate
  // edit mode, no "Edit this tiddler" affordance.
  expect(frame.querySelector(".ProseMirror")?.getAttribute("contenteditable")).toBe("true");
  expect(frame.querySelector('button[title="Bold"]')).toBeTruthy();
  expect(frame.querySelector("button[aria-label='Edit this tiddler']")).toBeNull();
  expect(iframeBody.querySelector('[data-tiddler-title^="Draft of"]')).toBeNull();

  await captureDocument(iframeDoc, {
    name: "markdown-editor-01-editable-card",
    expectations: [
      "A note card has visible padding around its content, a formatting toolbar (headings, bold, italic, lists, link, image, table) directly above an editable body — no 'Edit this tiddler' button and no 'Draft of' title anywhere.",
      "The card's icon buttons (delete/trash, more-actions, close) are grouped and right-aligned at the end of the title row, with the 3-dot 'more actions' button as the rightmost icon.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);

it("captures a read-only card with no toolbar or edit affordance", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeBody, iframeQueries, iframeWin, user } = await wiki.open();

  await twPutTiddler("Untitled", {
    text: "This note cannot be edited from the UI.",
    type: "text/x-markdown",
    "editor.readonly": "yes",
  });

  const tw = (iframeWin as unknown as {
    $tw: { wiki: { getTiddler(t: string): { fields?: Record<string, unknown> } | undefined } };
  }).$tw;
  await waitFor(() => {
    expect(tw.wiki.getTiddler("Untitled")?.fields?.["editor.readonly"]).toBe("yes");
  });

  await user.click(await iframeQueries.findByRole("button", { name: "New note" }));

  const frame = await waitFor(() => {
    const element = iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Untitled"]') as HTMLElement | null;
    expect(element?.querySelector(".ProseMirror")).toBeTruthy();
    return element as HTMLElement;
  }, { timeout: 15000 });

  expect(frame.querySelector(".ProseMirror")?.getAttribute("contenteditable")).toBe("false");
  expect(frame.querySelector('button[title="Bold"]')).toBeNull();

  await captureDocument(iframeDoc, {
    name: "markdown-editor-02-readonly-card",
    expectations: [
      "The card shows its text with no formatting toolbar and no editable placeholder, since it is marked read-only.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
