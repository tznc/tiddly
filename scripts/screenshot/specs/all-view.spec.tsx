import { render } from "@testing-library/react";
import { it } from "vitest";
import App from "../../../src/App";
import { TestWiki } from "../../../tests/test-utils";
import { twPutTiddler } from "../../../src/lib/api";
import { captureDocument } from "../capture";

type LiveWiki = {
  $tw: {
    wiki: { addTiddler(tiddler: unknown): void };
    Tiddler: new (...parts: unknown[]) => unknown;
  };
};

// Seeds the disk-backed tiddler (real Rust WikiStore, via twPutTiddler) so the row's
// lazy body fetch (bridge tw_get_tiddler) has real content to return, then mirrors the
// same fields directly into the live in-iframe wiki so the row appears in the All list
// immediately -- the syncadaptor's own external-change poll defaults to 60s (see
// tiddly-editor.test.tsx's waitForSyncedText for the same race), too slow for a capture.
// The live-wiki mirror must include `text` too: $tw.wiki.addTiddler marks the tiddler
// dirty, so the syncer will re-save it from the live copy on its own debounced timer --
// a textless mirror would clobber the real disk content with an empty body.
async function seedNote(
  iframeWin: Window,
  title: string,
  text: string,
  tags?: string,
): Promise<void> {
  await twPutTiddler(title, { text, ...(tags ? { tags } : {}) });
  const { $tw } = iframeWin as unknown as LiveWiki;
  $tw.wiki.addTiddler(new $tw.Tiddler({ title, type: "text/vnd.tiddlywiki", text, ...(tags ? { tags } : {}) }));
}

it("captures the All view: collapsible rows, lazy-loaded body, and title filtering", async () => {
  render(<App />);
  const wiki = new TestWiki();
  const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();

  await seedNote(iframeWin, "Coffee Brewing Notes", "Pour-over ratio is 1:16, water at 96C.", "brewing");
  await seedNote(iframeWin, "Grocery List", "Milk, eggs, coffee beans.", "errands");

  await user.click(await iframeQueries.findByText("All", { selector: "button *" }));
  await iframeQueries.findByText("Coffee Brewing Notes");
  await iframeQueries.findByText("Grocery List");

  await captureDocument(iframeDoc, {
    name: "all-view-01-list",
    expectations: [
      "The All page shows a text filter input near the top and two collapsed note rows, 'Coffee Brewing Notes' and 'Grocery List', each showing its tag.",
    ],
  });

  await user.click(await iframeQueries.findByText("Coffee Brewing Notes"));
  // The row's body is fetched lazily over the bridge on first expand, which is slower
  // than testing-library's default 1s findBy timeout.
  await iframeQueries.findByText("Pour-over ratio is 1:16, water at 96C.", {}, { timeout: 5000 });
  await captureDocument(iframeDoc, {
    name: "all-view-02-expanded",
    expectations: [
      "The 'Coffee Brewing Notes' row is expanded and shows its body text 'Pour-over ratio is 1:16, water at 96C.' beneath the title.",
    ],
  });

  const filterInput = await iframeQueries.findByPlaceholderText("Filter by title…");
  await user.type(filterInput, "Grocery");
  await iframeQueries.findByText("Grocery List");
  await captureDocument(iframeDoc, {
    name: "all-view-03-filtered",
    expectations: [
      "After typing 'Grocery' into the filter input, only the 'Grocery List' row remains visible and 'Coffee Brewing Notes' is gone.",
    ],
  });

  wiki.disposeWikiShellIframe();
}, 60000);
