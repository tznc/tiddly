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
    await iframeQueries.findByText("project", { selector: "aside button.tag" });
    await iframeQueries.findByText("research", { selector: "aside button.tag" });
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
});
