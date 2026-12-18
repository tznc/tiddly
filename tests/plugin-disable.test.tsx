import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

type BootedTw = {
  wiki: { isShadowTiddler: (title: string) => boolean };
  modules: { titles: Record<string, unknown> };
};

const twOf = (iframeWin: Window): BootedTw =>
  (iframeWin as unknown as { $tw: BootedTw }).$tw;

/* The shell passes the disabled plugin titles in the iframe URL, read before TiddlyWiki boots, so a
 * disabled first-party plugin never registers and its sidebar entry is hidden. */
describe("disabled first-party plugins", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("does not register a disabled plugin and hides its sidebar entry", async () => {
    const disabled = ["$:/plugins/tiddly-graph", "$:/plugins/tiddly-calendar"];
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeQueries } = await wiki.open({
      search: `?disabledPlugins=${encodeURIComponent(JSON.stringify(disabled))}`,
    });

    await iframeQueries.findByText("Trees", { selector: "button *" });
    const tw = twOf(iframeWin);
    expect(
      tw.wiki.isShadowTiddler("$:/plugins/tiddly-graph/ui/GraphView"),
    ).toBe(false);
    expect(
      tw.modules.titles["$:/plugins/tiddly-graph/graph.js"],
    ).toBeUndefined();
    expect(tw.wiki.isShadowTiddler("$:/plugins/tiddly-tree/ui/TreeView")).toBe(
      true,
    );
    expect(iframeQueries.queryByLabelText("Calendar view")).toBeNull();
  }, 20000);

  it("boots with Home and Editor disabled and hides the Home entry", async () => {
    const disabled = ["$:/plugins/tiddly-home", "$:/plugins/tiddly-editor"];
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeQueries } = await wiki.open({
      search: `?disabledPlugins=${encodeURIComponent(JSON.stringify(disabled))}`,
    });

    await iframeQueries.findByText("Trees", { selector: "button *" });
    expect(
      iframeQueries.queryByText("Home", { selector: "button *" }),
    ).toBeNull();
    const tw = twOf(iframeWin);
    expect(
      tw.modules.titles["$:/plugins/tiddly-editor/widgets"],
    ).toBeUndefined();
  }, 20000);

  it("registers every plugin and shows every entry when none are disabled", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeQueries } = await wiki.open();

    await waitFor(() =>
      expect(iframeQueries.getByLabelText("Calendar view")).toBeTruthy(),
    );
    const tw = twOf(iframeWin);
    expect(
      tw.wiki.isShadowTiddler("$:/plugins/tiddly-graph/ui/GraphView"),
    ).toBe(true);
    expect(tw.modules.titles["$:/plugins/tiddly-graph/graph.js"]).toBeDefined();
  }, 20000);
});
