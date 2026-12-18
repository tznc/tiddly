import { render, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { twPutTiddler } from "../src/lib/api";
import { ANCHORS, anchorTag } from "../src/wiki/plugins/anchors";
import { TestWiki, waitForTiddlerSynced } from "./test-utils";

/* Built-in UI exposes anchors that render tiddlers user plugins tag for them, and stable
 * data-tiddly-part hooks so plugins can restyle or hide parts with CSS. */
describe("plugin anchors", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("renders tagged tiddlers in their anchor and updates them live", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeDoc } = await wiki.open();
    for (const anchor of ANCHORS) expect(iframeDoc.querySelector(`[data-tiddly-anchor="${anchor.name}"]`)).toBeTruthy();

    await twPutTiddler("Habits link", { tags: `[[${anchorTag("sidebar-nav")}]]`, text: '<span class="probe">Habits</span>' });
    await waitForTiddlerSynced(iframeWin, "Habits link");
    await waitFor(() =>
      expect(iframeDoc.querySelector('[data-tiddly-anchor="sidebar-nav"] .probe')?.textContent).toBe("Habits"),
    );

    await twPutTiddler("Habits link", { tags: `[[${anchorTag("sidebar-nav")}]]`, text: '<span class="probe">Streaks</span>' });
    (iframeWin as unknown as { $tw: { syncer: { syncFromServer: () => void } } }).$tw.syncer.syncFromServer();
    await waitFor(() =>
      expect(iframeDoc.querySelector('[data-tiddly-anchor="sidebar-nav"] .probe')?.textContent).toBe("Streaks"),
    );
  }, 30000);

  it("marks built-in parts so plugins can hide them with CSS", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc } = await wiki.open();
    for (const part of ["sidebar:home", "sidebar:inbox", "sidebar:settings", "header:search", "header:controls"]) {
      expect(iframeDoc.querySelector(`[data-tiddly-part="${part}"]`), part).toBeTruthy();
    }
  }, 30000);

  it("documents every anchor in the agent guide", () => {
    const guide = readFileSync(join(process.cwd(), "src-tauri/src/plugin_guide/anchors.md"), "utf8");
    for (const anchor of ANCHORS) expect(guide).toContain(`\`${anchor.name}\``);
  });
});
