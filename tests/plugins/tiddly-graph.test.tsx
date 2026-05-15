import { render } from "@testing-library/react";
import { afterEach, describe, it } from "vitest";
import App from "../../src/App";
import { twPutTiddler } from "../../src/lib/api";
import { TestWiki } from "../test-utils";

describe("graph integration", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("renders graph and opens tags when clicking a node", async () => {
    render(<App />);
    wiki = new TestWiki();

    await twPutTiddler("Atlas onboarding — guiding principles", {
      text: "Core map note",
      tags: "project research",
    });

    const { iframeQueries, user } = await wiki.open();
    await user.click(await iframeQueries.findByText("Graph", { selector: "button *" }));
    await iframeQueries.findByText("Graph · all tiddlers");

    await user.click(await iframeQueries.findByText("Atlas onboarding — guiding principles"));
    await iframeQueries.findByText("project");
    await iframeQueries.findByText("research");
  }, 15000);

  it("lists backlinks with title and contextual snippet", async () => {
    render(<App />);
    wiki = new TestWiki();

    await twPutTiddler("Atlas onboarding — guiding principles", {
      text: "Primary note",
      tags: "project",
    });
    await twPutTiddler("Feedback loops are the medium", {
      text: "Compare three workflows and revisit [[Atlas onboarding — guiding principles]] for principles.",
    });

    const { iframeQueries, user } = await wiki.open();
    await user.click(await iframeQueries.findByText("All", { selector: "button *" }));
    await user.click(await iframeQueries.findByText("Atlas onboarding — guiding principles"));
    await user.click(await iframeQueries.findByText("Backlinks"));

    await iframeQueries.findByText("Feedback loops are the medium");
    await iframeQueries.findByText(/Compare three workflows/i);
  }, 15000);

  it("lists outgoing links for the selected tiddler", async () => {
    render(<App />);
    wiki = new TestWiki();

    await twPutTiddler("Atlas onboarding — guiding principles", {
      text: "See [[Progressive disclosure]] and [[Just-in-time learning]].",
      tags: "project",
    });
    await twPutTiddler("Progressive disclosure", { text: "Pattern note" });
    await twPutTiddler("Just-in-time learning", { text: "Pattern note" });

    const { iframeQueries, user } = await wiki.open();
    await user.click(await iframeQueries.findByText("All", { selector: "button *" }));
    await user.click(await iframeQueries.findByText("Atlas onboarding — guiding principles"));

    await iframeQueries.findByText("Outgoing · 2");
    await iframeQueries.findByText("Progressive disclosure");
    await iframeQueries.findByText("Just-in-time learning");
  }, 15000);
});
