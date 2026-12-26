import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { twPutTiddler } from "../../src/lib/api";
import { GRAPH_VIEW_TITLE } from "../../src/wiki/plugins/tiddly-graph/shared";
import { openNote, openTitles, TestWiki, waitForTiddlerSynced } from "../test-utils";

describe("cmdk on the graph page", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("shows the note picked there", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeQueries, iframeWin, user } = await wiki.open();
    await twPutTiddler("List note", { text: "milk" });
    await waitForTiddlerSynced(iframeWin, "List note");
    openNote(iframeWin, GRAPH_VIEW_TITLE);
    await waitFor(() => expect(openTitles(iframeBody.ownerDocument)).toEqual([GRAPH_VIEW_TITLE]));

    await user.keyboard("{Meta>}k{/Meta}");
    await user.type(await iframeQueries.findByPlaceholderText("Search, jump, or run a command…"), "List note");
    await user.click(await iframeQueries.findByRole("option", { name: /^List note/ }));

    await waitFor(() => expect(openTitles(iframeBody.ownerDocument)).toEqual(["List note"]));
  });
});
