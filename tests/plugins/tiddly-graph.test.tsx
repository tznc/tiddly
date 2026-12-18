import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, it } from "vitest";
import App from "../../src/App";
import { twPutTiddler, twReloadWikiStore } from "../../src/lib/api";
import { TestWiki } from "../test-utils";

const GRAPH_SELECT_NODE_EVENT = "tiddly-graph:select-node";

function dispatchGraphNodeSelect(iframeWin: Window, title: string): void {
  iframeWin.dispatchEvent(new CustomEvent(GRAPH_SELECT_NODE_EVENT, { detail: { title } }));
}

describe("graph integration", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    cleanup();
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("renders graph and opens tags when clicking a node", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin, user } = await wiki.open();

    await twPutTiddler("Atlas onboarding — guiding principles", {
      text: "Core map note",
      tags: "project research",
    });
    await twReloadWikiStore();

    await user.click(await iframeQueries.findByText("Graph", { selector: "button *" }));
    await iframeQueries.findByText("Graph · all tiddlers");
    await iframeQueries.findByText(/\d+ visible \/ \d+ total nodes · \d+ visible \/ \d+ total edges/);
    await iframeQueries.findByText("Graph canvas unavailable in this environment.");

    await act(async () => {
      dispatchGraphNodeSelect(iframeWin, "Atlas onboarding — guiding principles");
    });
    await iframeQueries.findByText("project");
    await iframeQueries.findByText("research");
  }, 10000);

  it("lists backlinks with title and contextual snippet", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, user } = await wiki.open();

    await twPutTiddler("Atlas onboarding — guiding principles", {
      text: "Primary note",
      tags: "project",
    });
    await twPutTiddler("Feedback loops are the medium", {
      text: "Compare three workflows and revisit [[Atlas onboarding — guiding principles]] for principles.",
    });
    await twReloadWikiStore();
    await user.click(await iframeQueries.findByText("All", { selector: "button *" }));
    await user.click(await iframeQueries.findByText("Atlas onboarding — guiding principles"));
    await user.click(await iframeQueries.findByRole("button", { name: "Open" }));
    await user.click(await iframeQueries.findByText("Backlinks"));

    await iframeQueries.findByText("Feedback loops are the medium");
    await iframeQueries.findByText(/Compare three workflows/i);
  }, 10000);

  it("lists outgoing links for the selected tiddler", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, user } = await wiki.open();

    await twPutTiddler("Atlas onboarding — guiding principles", {
      text: "See [[Progressive disclosure]] and [[Just-in-time learning]].",
      tags: "project",
    });
    await twPutTiddler("Progressive disclosure", { text: "Pattern note" });
    await twPutTiddler("Just-in-time learning", { text: "Pattern note" });
    await twReloadWikiStore();
    await user.click(await iframeQueries.findByText("All", { selector: "button *" }));
    await user.click(await iframeQueries.findByText("Atlas onboarding — guiding principles"));

    await iframeQueries.findByText("Outgoing · 2");
    await iframeQueries.findByText("Progressive disclosure");
    await iframeQueries.findByText("Just-in-time learning");

    await user.click(await iframeQueries.findByText("Progressive disclosure"));
    await iframeQueries.findByText("Pattern note");
  }, 10000);

  it("navigates to backlink source when clicking a backlink entry", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin, user } = await wiki.open();

    await twPutTiddler("Graph target", {
      text: "Primary target note",
      tags: "target",
    });
    await twPutTiddler("Graph source", {
      text: "This source points to [[Graph target]] for context and examples.",
    });
    await twReloadWikiStore();
    await user.click(await iframeQueries.findByText("Graph", { selector: "button *" }));
    await act(async () => {
      dispatchGraphNodeSelect(iframeWin, "Graph target");
    });
    await iframeQueries.findByText("Backlinks");
    await iframeQueries.findByText("Graph source");
    await iframeQueries.findByText(/points to \[\[Graph target\]\]/i);

    await user.click(await iframeQueries.findByText("Graph source"));
    await iframeQueries.findByText("This source points to [[Graph target]] for context and examples.");
  }, 10000);

  it("falls back to local graph snapshot when graph bridge APIs are missing", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin, user } = await wiki.open();

    await twPutTiddler("Bridge fallback seed", {
      text: "See [[Fallback target]].",
      tags: "fallback",
    });
    await twPutTiddler("Fallback target", { text: "Target note" });
    await twReloadWikiStore();
    const iframeBridgeHost = iframeWin as Omit<Window, "__TW_TAURI_BRIDGE__"> & {
      __TW_TAURI_BRIDGE__?: Record<string, unknown>;
    };
    if (iframeBridgeHost.__TW_TAURI_BRIDGE__) {
      delete iframeBridgeHost.__TW_TAURI_BRIDGE__.graph_network;
      delete iframeBridgeHost.__TW_TAURI_BRIDGE__.graph_node_detail;
    }
    await user.click(await iframeQueries.findByText("Graph", { selector: "button *" }));
    await iframeQueries.findByText("Graph · all tiddlers");
    await iframeQueries.findByText("2 nodes · 2 edges");
    await act(async () => {
      dispatchGraphNodeSelect(iframeWin, "Bridge fallback seed");
    });
    await iframeQueries.findByText("fallback");
    await iframeQueries.findByText("Outgoing · 1");
  }, 10000);
});
