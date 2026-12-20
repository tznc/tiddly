import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

/* The collab widgets are not a plugin pack, so they read the shell's disabled list
 * from $:/config/Plugins/Disabled/$:/plugins/tiddly-collab and render nothing when off. */
describe("collab feature preview", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
    cleanup();
  });

  it("shows the Share button while collab is on", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries } = await wiki.open();
    expect(
      await iframeQueries.findByRole("button", { name: "Share" }),
    ).toBeTruthy();
  }, 30000);

  it("hides the Share button and avoids an undefined-widget error while collab is off", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, iframeBody } = await wiki.open({
      search: `?disabledPlugins=${encodeURIComponent(JSON.stringify(["$:/plugins/tiddly-collab"]))}`,
    });
    await iframeQueries.findByText("Trees", { selector: "button *" });
    expect(iframeQueries.queryByRole("button", { name: "Share" })).toBeNull();
    expect(iframeBody.textContent).not.toContain("Undefined widget");
  }, 30000);
});
