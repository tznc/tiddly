import { render, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { twPutTiddler } from "../src/lib/api";
import { ANCHORS, anchorTag } from "../src/wiki/plugins/anchors";
import { TestWiki, waitForTiddlerSynced } from "./test-utils";

/* Built-in anchors render tiddlers tagged by user plugins, and data-tiddly-part hooks allow restyling. */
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
    for (const name of ["sidebar-nav", "sidebar-footer", "header-actions"]) {
      expect(iframeDoc.querySelector(`[data-tiddly-anchor="${name}"]`)).toBeTruthy();
    }

    await twPutTiddler("Habits link", {
      tags: `[[${anchorTag("sidebar-nav")}]]`,
      text: '<span class="probe">Habits</span>',
    });
    await waitForTiddlerSynced(iframeWin, "Habits link");
    await waitFor(() =>
      expect(iframeDoc.querySelector('[data-tiddly-anchor="sidebar-nav"] .probe')?.textContent).toBe("Habits"),
    );

    await twPutTiddler("Habits link", {
      tags: `[[${anchorTag("sidebar-nav")}]]`,
      text: '<span class="probe">Streaks</span>',
    });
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
    const sidebar = [...iframeDoc.querySelectorAll('[data-tiddly-part^="sidebar:"]')];
    const names = sidebar.map((node) => node.getAttribute("data-tiddly-part"));
    expect(names).toContain("sidebar:workshop");
    expect(new Set(names).size).toBe(names.length);
  }, 30000);

  it("adds anchors and part hooks to the Inbox and Board views", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, user } = await wiki.open();
    await twPutTiddler("Review column", {
      tags: `[[${anchorTag("board-columns")}]]`,
      text: '<section class="probe-column">Review</section>',
    });

    await user.click(await iframeQueries.findByText("Inbox", { selector: "button *" }));
    await waitFor(() => expect(iframeDoc.querySelector('[data-tiddly-anchor="inbox-top"]')).toBeTruthy());
    expect(iframeDoc.querySelector('[data-tiddly-anchor="inbox-bottom"]')).toBeTruthy();
    expect(iframeDoc.querySelector('[data-tiddly-part="inbox:tabs"]')).toBeTruthy();

    await user.click(await iframeQueries.findByLabelText("Agent board"));
    await waitFor(() => expect(iframeDoc.querySelector('[data-tiddly-anchor="board-top"]')).toBeTruthy());
    expect(iframeDoc.querySelector('[data-tiddly-part="board:column:todo"]')).toBeTruthy();
    await waitFor(() =>
      expect(iframeDoc.querySelector('[data-tiddly-anchor="board-columns"] .probe-column')?.textContent).toBe("Review"),
    );
  }, 30000);

  it("documents every anchor in the agent guide", () => {
    const guide = readFileSync(join(process.cwd(), "src-tauri/src/plugin_guide/anchors.md"), "utf8");
    for (const anchor of ANCHORS) expect(guide).toContain(`\`${anchor.name}\``);
  });
});
