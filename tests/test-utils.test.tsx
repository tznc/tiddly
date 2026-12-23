import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

type SyncerWindow = Window & { $tw: { syncer: { updateDirtyStatus(): void } } };

/* A late callback that throws after teardown makes vitest exit 1 with every test passing. */
describe("test teardown", () => {
  it("lets a sync end after the wiki's page is gone", async () => {
    render(<App />);
    const wiki = new TestWiki();
    const { iframe, iframeWin } = await wiki.open();
    const { syncer } = (iframeWin as SyncerWindow).$tw;

    wiki.disposeWikiShellIframe();
    iframe.remove();
    iframeWin.close();

    expect(() => syncer.updateDirtyStatus()).not.toThrow();
  });

  it("unmounts the app that the previous test rendered", () => {
    expect(document.body.childElementCount).toBe(0);
  });
});
