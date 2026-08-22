import { render, waitFor, within } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { twGetTiddler, twPutTiddler } from "../../../src/lib/api";
import { captureDocument } from "../capture";

it("captures the dual-pane version history: rich-text markdown preview/diff, and a raw code diff", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeBody, iframeQueries, user } = await wiki.open();

  await user.click(await iframeQueries.findByRole("button", { name: "New note" }));

  const frame = await waitFor(() => {
    const element = iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Untitled"]') as HTMLElement | null;
    expect(element?.querySelector(".ProseMirror")).toBeTruthy();
    return element as HTMLElement;
  }, { timeout: 15000 });

  // Three real markdown saves through the normal save path = three real history rows,
  // snapshotted to SQLite server-side (see src-tauri/src/history.rs).
  await twPutTiddler("Untitled", { text: "# Draft one\n\nFirst pass at the plan.", type: "text/x-markdown" });
  await twPutTiddler("Untitled", { text: "# Draft two\n\nSecond pass at the plan.", type: "text/x-markdown" });
  await twPutTiddler("Untitled", { text: "# Draft three\n\nFinal version of the plan.", type: "text/x-markdown" });

  const historyButton = await waitFor(() => {
    const button = frame.querySelector('button[title="Version history"]') as HTMLButtonElement | null;
    expect(button).toBeTruthy();
    return button as HTMLButtonElement;
  });
  await user.click(historyButton);

  await iframeQueries.findByText(/Version history · Untitled/i);
  await iframeQueries.findByText("Final version of the plan.");
  await captureDocument(iframeDoc, {
    name: "version-history-01-dual-pane-preview",
    expectations: [
      "A wide dialog shows a versions list on the left (three rows with timestamps and a 'Saved' badge) and, on the right, the newest version's content rendered as rich text -- a real heading and paragraph, not raw '#' markdown syntax.",
      "The right pane has 'Preview' and 'Changes' tabs above the content, and a 'Restore this version' button.",
    ],
  });

  const versionList = iframeQueries.getByRole("list", { name: "Versions" });
  const rows = within(versionList).getAllByRole("button");
  // Select the middle version ("Draft two") so the diff has a real predecessor to compare against.
  await user.click(rows[1]);
  await iframeQueries.findByText("Second pass at the plan.");

  await user.click(await iframeQueries.findByRole("button", { name: "Changes" }));
  await iframeQueries.findByText("First pass at the plan.");
  await captureDocument(iframeDoc, {
    name: "version-history-02-diff-rendered",
    expectations: [
      "The 'Changes' tab is active, showing the diff between the selected version and the one before it as rendered rich-text blocks (real headings/paragraphs) tinted green for additions and red for removals -- not raw markdown '#'/'**' syntax and not a raw +/- line diff.",
    ],
  });

  await user.click(await iframeQueries.findByRole("button", { name: /Restore this version/i }));
  await waitFor(async () => {
    const restored = await twGetTiddler("Untitled");
    expect(restored.text).toBe("# Draft two\n\nSecond pass at the plan.");
  });
  await captureDocument(iframeDoc, {
    name: "version-history-03-restored",
    expectations: [
      "The restored version's row now reads 'Restored', and a new, newest version row has appeared at the top of the list for the restore itself.",
    ],
  });

  await user.click(await iframeQueries.findByRole("button", { name: "Close" }));

  // Repurpose the same tiddler as a raw HTML snippet -- its later history rows are typed
  // text/html, not markdown, so the previewer should now show raw diffs for them.
  await twPutTiddler("Untitled", { text: '<div class="card">\n  <p>old</p>\n</div>', type: "text/html" });
  await twPutTiddler("Untitled", { text: '<div class="card">\n  <p>new</p>\n</div>', type: "text/html" });

  await user.click(historyButton);
  await iframeQueries.findByText(/Version history · Untitled/i);
  await user.click(await iframeQueries.findByRole("button", { name: "Changes" }));
  await iframeQueries.findByText(/<p>new<\/p>/);
  await captureDocument(iframeDoc, {
    name: "version-history-04-raw-diff",
    expectations: [
      "This version is a raw HTML snippet, so the 'Changes' tab shows a monospaced, line-by-line +/- diff of the literal HTML markup -- not rendered rich text and not colored content blocks.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
