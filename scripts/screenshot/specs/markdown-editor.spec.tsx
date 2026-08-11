import { render, waitFor } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

// Note: jsdom does not support real contenteditable text insertion (no execCommand/input
// event pipeline ProseMirror relies on), so this spec verifies mounting and static toolbar
// rendering rather than typed-text or slash-menu interaction — those need a real browser.
it("captures the markdown toolbar rendering in view and edit mode", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeBody, iframeQueries, user } = await wiki.open();

  await user.click(await iframeQueries.findByRole("button", { name: "New note" }));

  const viewFrame = await waitFor(() => {
    const element = iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Untitled"]') as HTMLElement | null;
    expect(element?.querySelector(".ProseMirror")).toBeTruthy();
    return element as HTMLElement;
  }, { timeout: 15000 });

  // View mode must render the block editor read-only: no toolbar, not contenteditable.
  expect(viewFrame.querySelector('button[title="Bold"]')).toBeNull();
  expect(viewFrame.querySelector(".ProseMirror")?.getAttribute("contenteditable")).toBe("false");

  await captureDocument(iframeDoc, {
    name: "markdown-editor-01-view-mode",
    expectations: [
      "The 'Untitled' tiddler is shown in read-only view mode via the block editor (no formatting toolbar, no placeholder text), not TiddlyWiki's default view renderer.",
    ],
  });

  const editButtons = Array.from(
    viewFrame.querySelectorAll("button[aria-label='Edit this tiddler'],button[title='Edit this tiddler']"),
  ) as HTMLElement[];
  expect(editButtons.length).toBeGreaterThan(0);
  await user.click(editButtons[editButtons.length - 1]!);

  // Editing swaps in a separate "Draft of ..." story-river frame rather than mutating
  // viewFrame in place, so re-query for the live editor frame instead of reusing viewFrame.
  const editFrame = await waitFor(() => {
    const element = iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title^="Draft of \'Untitled\'"]') as HTMLElement | null;
    expect(element?.querySelector(".ProseMirror")).toBeTruthy();
    return element as HTMLElement;
  }, { timeout: 15000 });

  await waitFor(() => {
    expect(editFrame.querySelector('button[title="Bold"]')).toBeTruthy();
  });
  expect(editFrame.querySelector(".ProseMirror")?.getAttribute("contenteditable")).toBe("true");

  await captureDocument(iframeDoc, {
    name: "markdown-editor-02-edit-mode-toolbar",
    expectations: [
      "A formatting toolbar with icon buttons (headings, bold, italic, lists, link, image, table) is visible above the empty editable block-editor body.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
