import { cleanup, render, waitFor } from "@testing-library/react";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { approvePlugin, openDesktopPath, pluginBootState, twPutTiddler } from "../src/lib/api";
import { STYLE_CONFIG_TITLE, STYLE_TAG, tiddlyStyleTitle } from "../src/themes/contract";
import { THEME_CONFIG_TITLE } from "../src/themes/first-party";
import { THEME_MODE_STORAGE_KEY } from "../src/wiki/theme-mode";
import { emitEvent } from "./setup";
import { TestWiki } from "./test-utils";

const DUSK = "$:/themes/user/dusk";
const EMBER = `${DUSK}/styles/ember`;

const writeDuskPack = (wiki: TestWiki) => {
  const tiddlers = {
    [EMBER]: { title: EMBER, tags: STYLE_TAG, caption: "Ember", text: ".dusk-ember-probe { color: red; }" },
  };
  writeFileSync(
    join(wiki.tiddlersDir, "$__themes_user_dusk.tid"),
    `title: ${DUSK}\ntype: application/json\nplugin-type: theme\nname: Dusk\ntiddly-color-schemes: dark\ndependents: $:/themes/tiddly-theme\n\n${JSON.stringify({ tiddlers })}\n`,
  );
};

const styles = (doc: Document) => [...doc.querySelectorAll("style")].map((style) => style.textContent).join("\n");
const toggle = (doc: Document) => doc.querySelector('[aria-label^="Switch to"]');

/* The theme picked for a wiki applies to the wiki iframe and to the React shell around it. */
describe("ui theme", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    cleanup();
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
    delete document.documentElement.dataset.tiddlyTheme;
    localStorage.removeItem(THEME_MODE_STORAGE_KEY);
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

  it("applies the selected style of the Tiddly theme and keeps the light/dark toggle", async () => {
    render(<App />);
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    await twPutTiddler(STYLE_CONFIG_TITLE, { text: tiddlyStyleTitle("sepia") });
    const { iframeDoc } = await wiki.open();

    await waitFor(() => expect(iframeDoc.documentElement.dataset.tiddlyTheme).toBe("sepia"));
    await waitFor(() => expect(document.documentElement.dataset.tiddlyTheme).toBe("sepia"));
    expect(toggle(iframeDoc)).not.toBeNull();
  }, 30000);

  it("applies a custom theme's style and its only color scheme, and hides the toggle", async () => {
    localStorage.setItem(THEME_MODE_STORAGE_KEY, "true");
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    writeDuskPack(wiki);
    await openDesktopPath(wiki.rootPath);
    await approvePlugin(DUSK);
    await twPutTiddler("$:/theme", { text: DUSK });
    await twPutTiddler(STYLE_CONFIG_TITLE, { text: EMBER });

    render(<App />);
    const { iframeWin, iframeDoc } = await wiki.open({ bootPlugins: (await pluginBootState()).approved });

    await waitFor(() => expect(styles(iframeDoc)).toContain(".dusk-ember-probe"));
    await waitFor(() => expect(iframeDoc.documentElement.classList.contains("dark")).toBe(true));
    await waitFor(() => expect(iframeDoc.querySelector('[data-tiddly-part="header:search"]')).not.toBeNull());
    expect(toggle(iframeDoc)).toBeNull();
    const tw = (iframeWin as unknown as { $tw: { wiki: { getTiddlerText: (title: string) => string } } }).$tw;
    expect(tw.wiki.getTiddlerText("$:/theme")).toBe(DUSK);

    emitEvent("toggle-theme", true);
    expect(iframeDoc.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  }, 30000);
});
