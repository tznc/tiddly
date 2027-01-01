import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { openNote, TestWiki } from "./test-utils";

type BootedTw = {
  wiki: {
    addTiddler: (fields: Record<string, string>) => void;
    getTiddler: (title: string) => { fields: Record<string, unknown> } | undefined;
    isShadowTiddler: (title: string) => boolean;
    filterTiddlers: (filter: string) => string[];
  };
  modules: { titles: Record<string, unknown> };
};

const twOf = (iframeWin: Window): BootedTw => (iframeWin as unknown as { $tw: BootedTw }).$tw;

/* A plugin disabled via the iframe URL never registers, and its sidebar entry is hidden. */
describe("disabled first-party plugins", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("does not register a disabled plugin and hides its sidebar entry", async () => {
    const disabled = ["$:/plugins/tiddly-app-graph", "$:/plugins/tiddly-app-calendar"];
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeQueries } = await wiki.open({
      search: `?disabledPlugins=${encodeURIComponent(JSON.stringify(disabled))}`,
    });

    await iframeQueries.findByText("All", { selector: "button *" });
    const tw = twOf(iframeWin);
    expect(tw.wiki.isShadowTiddler("$:/plugins/tiddly-app-graph/ui/GraphView")).toBe(false);
    expect(tw.modules.titles["$:/plugins/tiddly-app-graph/graph.js"]).toBeUndefined();
    expect(tw.wiki.isShadowTiddler("$:/plugins/tiddly-app-tree/tree.js")).toBe(true);
    expect(iframeQueries.queryByLabelText("Calendar view")).toBeNull();
  });

  it("boots with Home and Editor disabled and hides the Home entry", async () => {
    const disabled = ["$:/plugins/tiddly-app-dashboard", "$:/plugins/tiddly-app-editor"];
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeQueries } = await wiki.open({
      search: `?disabledPlugins=${encodeURIComponent(JSON.stringify(disabled))}`,
    });

    await iframeQueries.findByText("All", { selector: "button *" });
    expect(iframeQueries.queryByText("Home", { selector: "button *" })).toBeNull();
    const tw = twOf(iframeWin);
    expect(tw.modules.titles["$:/plugins/tiddly-app-editor/widgets"]).toBeUndefined();
  });

  it.each([
    ["off", ["$:/plugins/tiddly-app-srs"], false],
    ["on", [], true],
  ])("counts due cards for the sidebar only while Review is shown: %s", async (_name, disabled, counts) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeQueries } = await wiki.open({
      search: `?disabledPlugins=${encodeURIComponent(JSON.stringify(disabled))}`,
    });
    await iframeQueries.findByText("All", { selector: "button *" });
    const tw = twOf(iframeWin);
    const filters = vi.spyOn(tw.wiki, "filterTiddlers");

    tw.wiki.addTiddler({ title: "$:/StoryList", list: "Trip" });
    tw.wiki.addTiddler({ title: "Trip", text: "Hotel :: Ritz" });

    const sidebarRender = "[list[$:/StoryList]]";
    await waitFor(() => expect(filters).toHaveBeenCalledWith(sidebarRender));
    expect(filters.mock.calls.some(([filter]) => filter.startsWith("[prefix[$:/srs/"))).toBe(counts);
  });

  it("registers every plugin and shows every entry when none are disabled", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin, iframeQueries } = await wiki.open();

    await waitFor(() => expect(iframeQueries.getByLabelText("Calendar view")).toBeTruthy());
    expect(iframeQueries.getByRole("button", { name: "Open command menu" })).toBeTruthy();
    const tw = twOf(iframeWin);
    expect(tw.wiki.isShadowTiddler("$:/plugins/tiddly-app-graph/ui/GraphView")).toBe(true);
    expect(tw.modules.titles["$:/plugins/tiddly-app-graph/graph.js"]).toBeDefined();
  });

  it("leaves no missing widget or dead search button while Command palette and Tag editor are off", async () => {
    render(<App />);
    wiki = new TestWiki();
    const disabled = ["$:/plugins/tiddly-app-cmdk", "$:/plugins/tiddly-app-tag-editor"];
    const search = `?disabledPlugins=${encodeURIComponent(JSON.stringify(disabled))}`;
    const { iframeWin, iframeBody, iframeQueries, user } = await wiki.open({ search });
    await iframeQueries.findByText("Settings", { selector: "button *" });
    const tw = twOf(iframeWin);
    tw.wiki.addTiddler({ title: "Draft of 'Shelf'", "draft.of": "Shelf", tags: "old [[two words]]" });
    openNote(iframeWin, "Draft of 'Shelf'");

    const tags = await iframeQueries.findByRole("textbox", { name: "Tags" });
    expect((tags as HTMLInputElement).value).toBe("old [[two words]]");
    await user.type(tags, " new [[[[one more]]");
    expect((tags as HTMLInputElement).value).toBe("old [[two words]] new [[one more]]");
    await waitFor(() =>
      expect(tw.wiki.getTiddler("Draft of 'Shelf'")?.fields.tags).toEqual(["old", "two words", "new", "one more"]),
    );
    expect(iframeBody.textContent).not.toContain("Undefined widget");
    expect(iframeQueries.queryByRole("button", { name: "Open command menu" })).toBeNull();
  });

  const AGENT_BOARD = "$:/plugins/tiddly-app-ai/ui/BoardView";
  const openAgentBoard = async (disabled: string[]) => {
    render(<App />);
    wiki = new TestWiki();
    const opened = await wiki.open({ search: `?disabledPlugins=${encodeURIComponent(JSON.stringify(disabled))}` });
    await opened.iframeQueries.findByText("Settings", { selector: "button *" });
    opened.iframeWin.dispatchEvent(
      new (opened.iframeWin as unknown as { CustomEvent: typeof CustomEvent }).CustomEvent(
        "tiddly-shell:navigate-open-solo",
        {
          detail: { title: AGENT_BOARD },
        },
      ),
    );
    return opened;
  };

  it.each([
    ["Boards", ["$:/plugins/tiddly-app-board"]],
    ["AI Agents", ["$:/plugins/tiddly-app-ai"]],
    ["AI Agents and Boards", ["$:/plugins/tiddly-app-ai", "$:/plugins/tiddly-app-board"]],
  ])("says to turn on %s in place of the agent board, and drops its button", async (names, disabled) => {
    const { iframeBody, iframeQueries } = await openAgentBoard(disabled);
    expect((await iframeQueries.findByText(/The agent board needs/)).textContent).toContain(`turn on ${names} in`);
    expect(iframeQueries.queryByRole("button", { name: "Agent board" })).toBeNull();
    expect(iframeQueries.queryByRole("region", { name: "Todo" })).toBeNull();
    expect(iframeBody.querySelectorAll(`[data-tiddler-title="${AGENT_BOARD}"] .tc-titlebar`)).toHaveLength(0);
    const dock = iframeQueries.queryByRole("button", { name: /^AI Agents/ });
    expect(Boolean(dock)).toBe(!disabled.includes("$:/plugins/tiddly-app-ai"));
  });

  it("starts no agent while AI Agents is off", async () => {
    render(<App />);
    wiki = new TestWiki();
    const search = `?disabledPlugins=${encodeURIComponent(JSON.stringify(["$:/plugins/tiddly-app-ai"]))}`;
    const { iframeWin, iframeQueries } = await wiki.open({ search });
    await iframeQueries.findByText("Settings", { selector: "button *" });
    const tw = twOf(iframeWin);
    tw.wiki.addTiddler({ title: "Tidy up", tags: "$:/tags/AgentTask", "agent-status": "todo" });
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(tw.wiki.getTiddler("Tidy up")?.fields["agent-status"]).toBe("todo");
  });

  it("starts no agent in a note window, which has no dock to show or stop it", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin } = await wiki.open({ note: "GettingStarted" });
    const tw = twOf(iframeWin);
    tw.wiki.addTiddler({ title: "Tidy up", tags: "$:/tags/AgentTask", "agent-status": "todo" });
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(tw.wiki.getTiddler("Tidy up")?.fields["agent-status"]).toBe("todo");
  });

  it("opens the agent board from the dock when both plugins are on", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, user } = await wiki.open();
    await user.click(await iframeQueries.findByRole("button", { name: "Agent board" }));
    await iframeQueries.findByRole("region", { name: "Todo" });
    expect(iframeQueries.queryByText(/The agent board needs/)).toBeNull();
  });
});
