import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { openDesktopPath, twPutTiddler } from "../src/lib/api";
import { THEME_CONFIG_TITLE } from "../src/themes/first-party";
import { TestWiki } from "./test-utils";

/* The theme picked for a wiki applies to the wiki iframe and to the React shell around it. */
describe("ui theme", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
    delete document.documentElement.dataset.tiddlyTheme;
  });

  it("applies the wiki's saved theme to the iframe and the shell", async () => {
    render(<App />);
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    await twPutTiddler(THEME_CONFIG_TITLE, { text: "nord" });
    const { iframeDoc } = await wiki.open();

    await waitFor(() =>
      expect(iframeDoc.documentElement.dataset.tiddlyTheme).toBe("nord"),
    );
    await waitFor(() =>
      expect(document.documentElement.dataset.tiddlyTheme).toBe("nord"),
    );
    expect(iframeDoc.head.innerHTML).toContain(
      'html[data-tiddly-theme="nord"]',
    );
    expect(document.getElementById("tiddly-themes")?.textContent).toContain(
      'html[data-tiddly-theme="sepia"]',
    );
  }, 30000);

  it("uses the default theme when none is saved", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc } = await wiki.open();

    expect(iframeDoc.documentElement.dataset.tiddlyTheme).toBeUndefined();
    expect(document.documentElement.dataset.tiddlyTheme).toBeUndefined();
  }, 30000);
});
