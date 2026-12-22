import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

type TwWindow = Window & { $tw: { wiki: { addTiddler(fields: Record<string, unknown>): void } } };

describe("tiddler inspector visibility", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const inspectorTabs = (doc: Document) => doc.querySelectorAll(".insp-tab");

  it("shows for an open tiddler, and hides on a plugin page or with nothing open", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
    await iframeQueries.findByText("Changes are persisted in the selected wiki folder.");
    expect(inspectorTabs(iframeDoc).length).toBeGreaterThan(0);

    await user.click(await iframeQueries.findByLabelText("Calendar view"));
    await waitFor(() => expect(inspectorTabs(iframeDoc)).toHaveLength(0));
    expect(iframeQueries.queryByText("Open a tiddler to see its details.")).toBeNull();

    (iframeWin as unknown as TwWindow).$tw.wiki.addTiddler({ title: "$:/StoryList", list: "" });
    await waitFor(() => expect(iframeQueries.queryByText("Open a tiddler to see its details.")).toBeNull());
    expect(inspectorTabs(iframeDoc)).toHaveLength(0);
  }, 30000);
});
