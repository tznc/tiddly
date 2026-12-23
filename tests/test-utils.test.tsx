import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { render, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import App from "../src/App";
import { twPutTiddler } from "../src/lib/api";
import { TestWiki, waitForTiddlerSynced } from "./test-utils";

type SyncerWindow = Window & { $tw: { syncer: { updateDirtyStatus(): void; numTasksInProgress: number } } };

/* A late callback that throws after teardown makes vitest exit 1 with every test passing. */
describe("test teardown", () => {
  it("deletes the wiki's temporary page and lets a late sync end without it", async () => {
    render(<App />);
    const wiki = new TestWiki();
    const { iframe, iframeWin } = await wiki.open();
    const { syncer } = (iframeWin as SyncerWindow).$tw;
    const page = fileURLToPath(iframe.src);
    expect(existsSync(page)).toBe(true);

    wiki.disposeWikiShellIframe();
    expect(existsSync(page)).toBe(false);
    iframe.remove();
    iframeWin.close();

    expect(() => syncer.updateDirtyStatus()).not.toThrow();
  });

  it("lets a late sync end after the page it belongs to was replaced", async () => {
    render(<App />);
    const wiki = new TestWiki();
    const { iframe, iframeWin } = await wiki.open();
    const { syncer } = (iframeWin as SyncerWindow).$tw;

    iframe.src = "about:blank";
    await waitFor(() => expect(iframeWin.document).toBeUndefined());

    expect(() => syncer.updateDirtyStatus()).not.toThrow();
    wiki.disposeWikiShellIframe();
  });

  it("unmounts the app that the previous test rendered", () => {
    expect(document.body.childElementCount).toBe(0);
  });
});

describe("waitForTiddlerSynced", () => {
  it("loads a note that was written after the wiki last looked at the disk", async () => {
    render(<App />);
    const { iframeWin } = await new TestWiki().open();
    const { syncer } = (iframeWin as SyncerWindow).$tw;
    await waitFor(() => expect(syncer.numTasksInProgress).toBe(0));

    await twPutTiddler("Late note", { text: "Written between two polls" });
    await waitForTiddlerSynced(iframeWin, "Late note");
  });
});
