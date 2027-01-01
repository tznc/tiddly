import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { twPutTiddler } from "../../src/lib/api";
import { TestWiki, waitForTiddlerSynced } from "../test-utils";

const holdScrollTopWithoutLayout = (element: HTMLElement, start: number): void => {
  let scrollTop = start;
  Object.defineProperty(element, "scrollTop", {
    get: () => scrollTop,
    set: (top: number) => {
      scrollTop = top;
    },
  });
};

describe("cmdk list scrolling", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("returns to the top when the query changes", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeWin, user } = await wiki.open();
    await twPutTiddler("Meeting 01", { text: "agenda" });
    await waitForTiddlerSynced(iframeWin, "Meeting 01");

    await user.keyboard("{Meta>}k{/Meta}");
    const input = await iframeQueries.findByPlaceholderText("Search, jump, or run a command…");
    await user.type(input, "meet");
    await iframeQueries.findByRole("option", { name: /^Meeting 01/ });
    await waitFor(() => expect(iframeQueries.queryByText("Searching related notes…")).toBeNull());
    const list = iframeQueries.getByRole("listbox");
    holdScrollTopWithoutLayout(list, 175);

    await user.type(input, "i");

    await waitFor(() => expect(list.scrollTop).toBe(0));
  });
});
