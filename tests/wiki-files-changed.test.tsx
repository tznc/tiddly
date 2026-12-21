import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { emitEvent } from "./setup";
import { TestWiki } from "./test-utils";

/* A file written outside the app shows up as soon as the watcher reports it, without waiting for a poll. */
describe("wiki files changed on disk", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("loads a note written by another program", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin } = await wiki.open();
    const tw = (iframeWin as unknown as { $tw: { wiki: { getTiddlerText(title: string): string | undefined } } }).$tw;

    writeFileSync(join(wiki.tiddlersDir, "Earlier.tid"), "title: Earlier\n\nloaded at start");
    iframeWin.postMessage({ type: "tiddly:window-focused" }, "*");
    await waitFor(() => expect(tw.wiki.getTiddlerText("Earlier")).toBe("loaded at start"), { timeout: 10000 });
    writeFileSync(join(wiki.tiddlersDir, "From Editor.tid"), "title: From Editor\n\nwritten elsewhere");
    emitEvent("wiki-files-changed", null);

    await waitFor(() => expect(tw.wiki.getTiddlerText("From Editor")).toBe("written elsewhere"), { timeout: 2000 });
  }, 20000);
});
