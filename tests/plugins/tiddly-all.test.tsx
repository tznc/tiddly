import { render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { twPutTiddler } from "../../src/lib/api";
import { TestWiki } from "../test-utils";

type LiveWiki = {
  $tw: {
    wiki: { addTiddler(tiddler: unknown): void };
    Tiddler: new (...parts: unknown[]) => unknown;
  };
};

// Seeds the disk-backed tiddler (real WikiStore, via twPutTiddler) so the row's lazy body
// fetch (bridge tw_get_tiddler) has real content, then mirrors the same fields directly
// into the live in-iframe wiki so the row appears in the All list immediately -- the
// syncadaptor's own external-change poll defaults to 60s (see tiddly-editor.test.tsx's
// waitForSyncedText for the same race), too slow for this test's timeout. The live-wiki
// mirror must include `text` too: $tw.wiki.addTiddler marks the tiddler dirty, so the
// syncer will re-save it from the live copy on its own debounced timer -- a textless
// mirror would clobber the real disk content with an empty body.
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

describe("all integration", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("lists notes as collapsible rows, lazy-loads body on expand, and filters by title", async () => {
    render(<App />);
    wiki = new TestWiki();

    const { iframeQueries, iframeWin, user } = await wiki.open();
    await seedNote(iframeWin, "All View Note A", "alpha");
    await seedNote(iframeWin, "All View Note B", "beta", "project");
    await user.click(await iframeQueries.findByText("All", { selector: "button *" }));

    await iframeQueries.findByText("All View Note A");
    await iframeQueries.findByText("All View Note B");

    // Body text isn't fetched until the row is expanded.
    expect(iframeQueries.queryByText("alpha")).toBeNull();

    await user.click(await iframeQueries.findByText("All View Note A"));
    // The row's body is fetched lazily over the bridge on first expand, which is slower
    // than testing-library's default 1s findBy timeout.
    await iframeQueries.findByText("alpha", {}, { timeout: 5000 });

    const filterInput = await iframeQueries.findByPlaceholderText("Filter by title…");
    await user.type(filterInput, "Note B");
    await iframeQueries.findByText("All View Note B");
    expect(iframeQueries.queryByText("All View Note A")).toBeNull();
  }, 20000);
});
