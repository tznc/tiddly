import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

/* A new wiki has no journal entries: Journal opens today's entry, never Home. */
describe("journal in the sidebar", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("opens today's entry and saves nothing until it is written", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeQueries, iframeWin, user } = await wiki.open();
    const tw = (iframeWin as unknown as { $tw: { utils: { formatDateString(d: Date, t: string): string } } }).$tw;
    const today = tw.utils.formatDateString(new Date(), "DDth MMM YYYY");

    await user.click(await iframeQueries.findByText("Journal", { selector: "button *" }));
    const frame = await waitFor(() => {
      const element = iframeBody.querySelector(`.tc-tiddler-frame[data-tiddler-title="${today}"]`);
      expect(element?.querySelector(".ProseMirror")).toBeTruthy();
      return element as HTMLElement;
    });
    expect(iframeBody.querySelector("nav.tb-crumb")?.textContent?.trim()).toBe(today);
    expect(frame.textContent).not.toContain("Missing tiddler");
    expect(iframeQueries.getByText("Journal", { selector: "button *" }).closest("button")?.dataset.active).toBe("true");

    await user.click(iframeQueries.getByText("Home", { selector: "button *" }));
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(wiki.listTidBasenames().filter((name) => name.startsWith(today))).toEqual([]);
  }, 30000);
});
