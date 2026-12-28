import { render, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { twPutTiddler } from "../src/lib/api";
import { ANCHORS, anchorTag } from "../src/wiki/plugins/anchors";
import { CALENDAR_VIEW_TITLE } from "../src/wiki/plugins/tiddly-calendar/calendar-core";
import { GRAPH_VIEW_TITLE } from "../src/wiki/plugins/tiddly-graph/shared";
import { openTitles, TestWiki, waitForTiddlerSynced } from "./test-utils";

const readingViewsFromDocs = () => {
  const [header, text] = readFileSync(join(process.cwd(), "web/static/examples/reading-views.tid"), "utf8").split(
    /\n\n([^]*)/,
  );
  return { ...Object.fromEntries(header.split("\n").map((line) => line.split(": "))), text } as Record<string, string>;
};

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
    expect(names).toContain("sidebar:browser");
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
    await waitFor(() => expect(iframeDoc.querySelector('[data-tiddly-part="board:column:todo"]')).toBeTruthy());
    await waitFor(() =>
      expect(iframeDoc.querySelector('[data-tiddly-anchor="board-columns"] .probe-column')?.textContent).toBe("Review"),
    );
  }, 30000);

  it("opens the example's Calendar tab from its own sidebar link", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open({ bootPlugins: [readingViewsFromDocs()] });
    await twPutTiddler("A quiet orchard", { tags: "Reading", text: "Field notes." });
    await waitForTiddlerSynced(iframeWin, "A quiet orchard");

    await user.click(await iframeQueries.findByText("Unread books"));
    await user.click(
      await iframeQueries.findByText("A quiet orchard", { selector: '[data-tiddly-part="calendar:view"] a' }),
    );
    await waitFor(() => expect(openTitles(iframeDoc)).toContain("A quiet orchard"));
  }, 30000);

  it.each(["header-actions", "board-columns"])(
    "opens a page from a plugin's link in %s",
    async (name) => {
      render(<App />);
      wiki = new TestWiki();
      const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
      await twPutTiddler("Plugin link", {
        tags: `[[${anchorTag(name)}]]`,
        text: `<$link to="Plugin page">Open my page</$link>`,
      });
      await twPutTiddler("Plugin page", { text: "Here it is." });
      await waitForTiddlerSynced(iframeWin, "Plugin page");
      await waitForTiddlerSynced(iframeWin, "Plugin link");

      if (name === "board-columns") await user.click(await iframeQueries.findByLabelText("Agent board"));
      await user.click(await iframeQueries.findByText("Open my page"));
      await waitFor(() => expect(openTitles(iframeDoc)).toContain("Plugin page"));
    },
    30000,
  );

  it("leaves the graph for the page of a plugin's sidebar link", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, user } = await wiki.open({ bootPlugins: [readingViewsFromDocs()] });

    await user.click(await iframeQueries.findByRole("button", { name: "Graph view" }));
    await waitFor(() => expect(openTitles(iframeDoc)).toEqual([GRAPH_VIEW_TITLE]));
    await user.click(iframeQueries.getByText("Unread books"));

    await waitFor(() => expect(openTitles(iframeDoc)).toEqual([CALENDAR_VIEW_TITLE]));
  }, 30000);

  it("closes the phone's sidebar drawer over the page that a plugin's link opened", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, user } = await wiki.open({
      bootPlugins: [readingViewsFromDocs()],
      phone: true,
    });

    await user.click(iframeQueries.getByRole("button", { name: "Open sidebar" }));
    const drawer = within(await iframeQueries.findByRole("dialog", { name: "Sidebar" }));
    await user.click(await drawer.findByText("Unread books"));

    await waitFor(() => expect(openTitles(iframeDoc)[0]).toBe(CALENDAR_VIEW_TITLE));
    await waitFor(() => expect(iframeQueries.queryAllByRole("dialog")).toHaveLength(0));
  }, 30000);

  it("documents every anchor in the agent guide", () => {
    const guide = readFileSync(join(process.cwd(), "src-tauri/src/plugin_guide/anchors.md"), "utf8");
    for (const anchor of ANCHORS) expect(guide).toContain(`\`${anchor.name}\``);
  });
});
