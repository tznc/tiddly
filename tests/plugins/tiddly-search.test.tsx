import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { twPutTiddler } from "../../src/lib/api";
import { TestWiki } from "../test-utils";

describe("cmdk integration", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("opens command palette and can search for a note by title and navigate to selected note", async () => {
    render(<App />);
    const title = "Cmdk Target Note";
    const excludedTitle = "GettingStarted";

    wiki = new TestWiki();
    const { iframeQueries, user } = await wiki.open();

    await twPutTiddler(title, { text: "palette target" });

    expect(iframeQueries.queryByText(title, { selector: ".tc-title" })).toBeNull();

    await user.keyboard("{Meta>}k{/Meta}");
    const searchInput = await iframeQueries.findByPlaceholderText(
      "Search, jump, or run a command…",
    );

    expect(iframeQueries.queryByText(title, { selector: ".tc-title" })).toBeNull();

    await user.type(searchInput, title);

    const targetItem = await iframeQueries.findByText(title);
    expect(iframeQueries.queryAllByText(excludedTitle, { selector: ".cmdk-item .lbl" })).toHaveLength(0);

    await user.click(targetItem);

    await iframeQueries.findByText(title, { selector: ".tc-title" });
    await waitFor(() => {
      expect(
        iframeQueries.queryByPlaceholderText("Search, jump, or run a command…"),
      ).toBeNull();
    });
  });
});
