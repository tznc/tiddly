import { render, waitFor } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { twGetTiddler, twPutTiddler } from "../../../src/lib/api";
import { captureDocument } from "../capture";

it("captures the version history list, a version preview, and a restore through the real UI", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeBody, iframeQueries, user } = await wiki.open();

  await user.click(await iframeQueries.findByRole("button", { name: "New note" }));

  const frame = await waitFor(() => {
    const element = iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Untitled"]') as HTMLElement | null;
    expect(element?.querySelector(".ProseMirror")).toBeTruthy();
    return element as HTMLElement;
  }, { timeout: 15000 });

  // Each save is snapshotted to SQLite server-side (see src-tauri/src/history.rs), so three
  // real saves through the normal save path gives this tiddler three real history rows.
  await twPutTiddler("Untitled", { text: "First draft", type: "text/x-markdown" });
  await twPutTiddler("Untitled", { text: "Second draft", type: "text/x-markdown" });
  await twPutTiddler("Untitled", { text: "Third and final draft", type: "text/x-markdown" });

  const historyButton = await waitFor(() => {
    const button = frame.querySelector('button[title="Version history"]') as HTMLButtonElement | null;
    expect(button).toBeTruthy();
    return button as HTMLButtonElement;
  });
  await user.click(historyButton);

  await iframeQueries.findByText(/Version history · Untitled/i);
  await captureDocument(iframeDoc, {
    name: "version-history-01-list",
    expectations: [
      "A dialog titled 'Version history · Untitled' is open, listing several saved versions stacked vertically, each row showing a timestamp, a 'Saved' badge, and both a 'Preview' and a 'Restore' button.",
    ],
  });

  const previewButtons = await iframeQueries.findAllByRole("button", { name: /Preview/i });
  // Preview the oldest ("First draft") version, i.e. the last row in the newest-first list.
  await user.click(previewButtons[previewButtons.length - 1]);
  await iframeQueries.findByText(/Preview · Untitled/i);
  await iframeQueries.findByText("First draft");
  await captureDocument(iframeDoc, {
    name: "version-history-02-preview",
    expectations: [
      "A preview view is open showing the selected version's Type and Tags, and its full body text 'First draft' in a bordered content block, with a 'Restore this version' button and a back arrow next to the title.",
    ],
  });

  await user.click(await iframeQueries.findByRole("button", { name: /Restore this version/i }));
  await iframeQueries.findByText(/Version history · Untitled/i);
  await iframeQueries.findByText("Restored");

  await captureDocument(iframeDoc, {
    name: "version-history-03-restored",
    expectations: [
      "The dialog is back on the version list, and the version row that was just restored now shows a 'Restored' label in place of its 'Restore' button, with a new, newest 'Saved' row at the top of the list.",
    ],
  });

  await user.click(await iframeQueries.findByRole("button", { name: "Close" }));
  await waitFor(async () => {
    const restored = await twGetTiddler("Untitled");
    expect(restored.text).toBe("First draft");
  });

  wiki.disposeWikiShellIframe();
}, 60000);
