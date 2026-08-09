import { render, waitFor } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures the markdown toolbar and slash command menu in the block editor", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeBody, iframeQueries, user } = await wiki.open();

  await user.click(await iframeQueries.findByRole("button", { name: "New note" }));

  const frame = await waitFor(() => {
    const element = iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Untitled"]') as HTMLElement | null;
    expect(element).toBeTruthy();
    return element as HTMLElement;
  }, { timeout: 15000 });

  const editButtons = Array.from(
    frame.querySelectorAll("button[aria-label='Edit this tiddler'],button[title='Edit this tiddler']"),
  ) as HTMLElement[];
  expect(editButtons.length).toBeGreaterThan(0);
  await user.click(editButtons[editButtons.length - 1]!);

  const editor = await waitFor(() => {
    const element = frame.querySelector(".ProseMirror") as HTMLElement | null;
    expect(element).toBeTruthy();
    return element as HTMLElement;
  }, { timeout: 20000 });

  await waitFor(() => {
    expect(frame.querySelector('button[title="Bold"]')).toBeTruthy();
  });
  await captureDocument(iframeDoc, {
    name: "markdown-editor-01-toolbar",
    expectations: [
      "A formatting toolbar with icon buttons (headings, bold, italic, lists, link, image, table) is visible above the empty editor body.",
    ],
  });

  await user.click(editor);
  await user.keyboard("Hello world");
  await user.keyboard("{Shift>}{Home}{/Shift}");
  const boldButton = frame.querySelector('button[title="Bold"]') as HTMLElement;
  await user.click(boldButton);
  await waitFor(() => {
    expect(frame.querySelector(".ProseMirror strong")).toBeTruthy();
  });
  await captureDocument(iframeDoc, {
    name: "markdown-editor-02-bold-applied",
    expectations: [
      "The text 'Hello world' in the editor body renders in bold, and the toolbar's Bold button shows an active/pressed state.",
    ],
  });

  await user.keyboard("{End}");
  await user.keyboard("{Enter}/");
  await waitFor(() => {
    expect(iframeDoc.body.textContent).toContain("Table");
  }, { timeout: 5000 });
  await captureDocument(iframeDoc, {
    name: "markdown-editor-03-slash-menu",
    expectations: [
      "A floating slash-command dropdown menu is open below the cursor, listing block options including Table, Image, Link, and Asset / Tiddler Embed.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 90000);
