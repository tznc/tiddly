import { render, waitFor, within } from "@testing-library/react";
import { it, expect } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { twGetTiddler, twPutTiddler } from "../../../src/lib/api";
import { captureDocument } from "../capture";

it("captures the dual-pane version history: full-document diffs with character-level highlights", async () => {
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
  // snapshotted to SQLite server-side (see src-tauri/src/history.rs). The heading stays
  // identical across drafts, and "Drafting"/"Drafted" share a prefix -- on purpose, so the
  // diff view has a real unchanged block (rendered rich) alongside one line edited in place
  // with only its actually-changed characters highlighted, not the whole word/line.
  await twPutTiddler("Untitled", { text: "# Project Plan\n\nDrafting the plan.", type: "text/x-markdown" });
  await twPutTiddler("Untitled", { text: "# Project Plan\n\nDrafted the plan.", type: "text/x-markdown" });
  await twPutTiddler("Untitled", { text: "# Project Plan\n\nFinal version of the plan.", type: "text/x-markdown" });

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
  // Select the middle version ("Drafted the plan.") so the diff has a real predecessor.
  await user.click(rows[1]);
  await iframeQueries.findByText("Drafted the plan.");

  await user.click(await iframeQueries.findByRole("button", { name: "Changes" }));
  await iframeQueries.findByText("Project Plan");
  await captureDocument(iframeDoc, {
    name: "version-history-02-diff-rendered",
    expectations: [
      "The 'Changes' tab shows the FULL document, not just the diff: the unchanged 'Project Plan' heading renders as real rich text with no visible tint, while the one edited sentence appears once with only its actually-changed characters highlighted inline -- 'ing' struck through in red and 'ed' underlined in green -- leaving the shared 'Draft' and 'the plan.' plain, not the entire word or line recolored.",
    ],
  });

  await user.click(await iframeQueries.findByRole("button", { name: /Restore this version/i }));
  await waitFor(async () => {
    const restored = await twGetTiddler("Untitled");
    expect(restored.text).toBe("# Project Plan\n\nDrafted the plan.");
  });
  await captureDocument(iframeDoc, {
    name: "version-history-03-restored",
    expectations: [
      "The restored version's row now reads 'Restored', and a new, newest version row has appeared at the top of the list for the restore itself.",
    ],
  });

  await user.click(await iframeQueries.findByRole("button", { name: "Close" }));

  // Repurpose the same tiddler as a raw HTML snippet -- its later history rows are typed
  // text/html, not markdown, so the previewer should show a raw (not rendered) diff for
  // them, still with character-level highlighting and unchanged lines kept as context.
  await twPutTiddler("Untitled", { text: '<div class="card">\n  <p>Loading...</p>\n</div>', type: "text/html" });
  await twPutTiddler("Untitled", { text: '<div class="card">\n  <p>Loaded!</p>\n</div>', type: "text/html" });

  await user.click(historyButton);
  await iframeQueries.findByText(/Version history · Untitled/i);
  await user.click(await iframeQueries.findByRole("button", { name: "Changes" }));
  await iframeQueries.findByText(/<div class="card">/);
  await captureDocument(iframeDoc, {
    name: "version-history-04-raw-diff",
    expectations: [
      "This version is a raw HTML snippet, so the 'Changes' tab shows the full monospaced document: the unchanged '<div class=\"card\">' and '</div>' lines plain, and the one edited line showing only its changed characters highlighted inline ('ing...' removed in red, 'ed!' added in green, with the shared '<p>Load' and '</p>' left plain) -- not rendered rich text and not the whole line recolored.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
