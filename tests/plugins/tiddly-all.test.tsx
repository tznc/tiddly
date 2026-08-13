import { render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { twPutTiddler } from "../../src/lib/api";
import { TestWiki } from "../test-utils";

describe("all integration", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("lists notes as collapsible rows, lazy-loads body on expand, and filters by title", async () => {
    render(<App />);
    wiki = new TestWiki();

    const { iframeQueries, user } = await wiki.open();
    await twPutTiddler("All View Note A", { text: "alpha" });
    await twPutTiddler("All View Note B", { text: "beta", tags: "project" });
    await user.click(await iframeQueries.findByText("All", { selector: "button *" }));

    await iframeQueries.findByText("All View Note A");
    await iframeQueries.findByText("All View Note B");

    // Body text isn't fetched until the row is expanded.
    expect(iframeQueries.queryByText("alpha")).toBeNull();

    await user.click(await iframeQueries.findByText("All View Note A"));
    await iframeQueries.findByText("alpha");

    const filterInput = await iframeQueries.findByPlaceholderText("Filter by title…");
    await user.type(filterInput, "Note B");
    await iframeQueries.findByText("All View Note B");
    expect(iframeQueries.queryByText("All View Note A")).toBeNull();
  }, 15000);
});
