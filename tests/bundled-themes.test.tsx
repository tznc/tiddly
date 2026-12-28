import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import {
  approvePlugin,
  openDesktopPath,
  pluginBootState,
  pluginReview,
  twGetTiddler,
  twPutTiddler,
} from "../src/lib/api";
import { THEME_MODE_STORAGE_KEY } from "../src/wiki/theme-mode";
import { emitEvent } from "./setup";
import { openTitles, TestWiki } from "./test-utils";

const SNOW_WHITE = "$:/themes/tiddlywiki/snowwhite";
const PLAIN = "$:/themes/user/plain";

const styles = (doc: Document) => [...doc.querySelectorAll("style")].map((style) => style.textContent).join("\n");
const appParts = (doc: Document) =>
  ["header:search", "sidebar:home", "sidebar:settings"].filter((part) =>
    doc.querySelector(`[data-tiddly-part="${part}"]`),
  );

/* The app layout is a plugin, so a TiddlyWiki theme changes the look of a wiki and keeps the app around it. */
describe("TiddlyWiki themes in the app layout", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
    localStorage.removeItem(THEME_MODE_STORAGE_KEY);
  });

  const openWith = async (theme?: string) => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    if (theme) await twPutTiddler("$:/theme", { text: theme });
    await twPutTiddler("Alpha", { text: "First", tags: "Letters" });
    render(<App />);
    return wiki.open();
  };

  it("keeps the header, the sidebar and the app's styles under Snow White", async () => {
    const { iframeDoc } = await openWith(SNOW_WHITE);

    await waitFor(() => expect(appParts(iframeDoc)).toHaveLength(3));
    const css = await waitFor(() => {
      const text = styles(iframeDoc);
      expect(text).toContain("@layer tiddlywiki-theme {");
      return text;
    });
    expect(css).toContain(".tb-search");
    expect(css).toContain("Figtree Variable");
    expect(css).not.toContain('html[data-tiddly-theme="nord"]');
  }, 30000);

  it("puts TiddlyWiki's own themes in a layer below the app's component styles", async () => {
    const { iframeDoc } = await openWith(SNOW_WHITE);

    const css = await waitFor(() => {
      const text = styles(iframeDoc);
      expect(text).toContain("@layer tiddlywiki-theme");
      return text;
    });
    expect(css).toContain("@layer properties, theme, base, tiddlywiki-theme, components, utilities;");
    expect(css.match(/@layer tiddlywiki-theme \{/g)).toHaveLength(2);
  }, 30000);

  it("resolves the palette's colours in TiddlyWiki's themes, where wikitext turns -- into a dash", async () => {
    const { iframeDoc } = await openWith(SNOW_WHITE);

    await waitFor(() => expect(styles(iframeDoc)).toContain("@layer tiddlywiki-theme {"));
    expect(styles(iframeDoc)).not.toContain("var(–");
    expect(styles(iframeDoc)).toMatch(/\.tc-tiddler-frame \{[^}]*background-color: var\(\\-\\-card\)/);
  }, 30000);

  it("gives the notes and the app TiddlyWiki's own colours under Snow White and Vanilla", async () => {
    const { iframeDoc } = await openWith("$:/themes/tiddlywiki/vanilla");

    await waitFor(() => expect(iframeDoc.documentElement.dataset.tiddlyTheme).toBe("tiddlywiki"));
    await waitFor(() => expect(document.documentElement.dataset.tiddlyTheme).toBe("tiddlywiki"));
    expect(styles(iframeDoc)).toContain('html[data-tiddly-theme="tiddlywiki"]{--color-bg:#f4f4f4;');
    expect(document.getElementById("tiddly-themes")?.textContent).toContain('html[data-tiddly-theme="tiddlywiki"]');
  }, 30000);

  it("keeps the light and dark toggle under Snow White", async () => {
    const { iframeDoc, user } = await openWith(SNOW_WHITE);
    await waitFor(() => expect(styles(iframeDoc)).toContain("@layer tiddlywiki-theme {"));

    await user.click(iframeDoc.querySelector('[aria-label="Switch to dark"]')!);
    await waitFor(() => expect(iframeDoc.querySelector('[aria-label="Switch to light"]')).not.toBeNull());
    expect(iframeDoc.documentElement.classList.contains("dark")).toBe(true);
  }, 30000);

  it("lets a theme that ships its own page template replace the app layout", async () => {
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    const page = { title: "$:/core/ui/PageTemplate", text: '<div class="plain-page">Settings</div>' };
    writeFileSync(
      join(wiki.tiddlersDir, "$__themes_user_plain.tid"),
      `title: ${PLAIN}\ntype: application/json\nplugin-type: theme\nname: Plain\n\n${JSON.stringify({ tiddlers: { [page.title]: page } })}\n`,
    );
    await openDesktopPath(wiki.rootPath);
    await approvePlugin(PLAIN, (await pluginReview(PLAIN)).hash);
    await twPutTiddler("$:/theme", { text: PLAIN });
    render(<App />);
    const { iframeDoc } = await wiki.open({ bootPlugins: (await pluginBootState()).approved });

    await waitFor(() => expect(iframeDoc.querySelector(".plain-page")).not.toBeNull());
    expect(appParts(iframeDoc)).toEqual([]);
  }, 30000);

  it("switches to Snow White and back in Settings without losing the app layout", async () => {
    const user = userEvent.setup();
    const { iframeDoc } = await openWith();
    await act(async () => {
      emitEvent("open-settings", null);
    });
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    await user.click(within(dialog).getByRole("tab", { name: "Appearance" }));
    const looks = await within(dialog).findByRole("radiogroup", { name: "Style" });
    expect(within(looks).getByRole("radio", { name: /^Vanilla/ })).toBeTruthy();
    await within(dialog).findByRole("radio", { name: /^Tiddly/, checked: true });

    await user.click(within(looks).getByRole("radio", { name: /^Snow White/ }));
    await waitFor(async () => expect((await twGetTiddler("$:/theme")).text).toBe(SNOW_WHITE));
    await waitFor(() => expect(styles(iframeDoc)).toContain("@layer tiddlywiki-theme {"));
    expect(appParts(iframeDoc)).toHaveLength(3);
    expect(iframeDoc.documentElement.dataset.tiddlyTheme).toBe("tiddlywiki");

    await user.click(within(looks).getByRole("radio", { name: /^Tiddly/ }));
    await waitFor(() => expect(styles(iframeDoc)).not.toContain("@layer tiddlywiki-theme {"));
    expect(iframeDoc.documentElement.dataset.tiddlyTheme).toBeUndefined();
    expect(appParts(iframeDoc)).toHaveLength(3);
  }, 30000);

  it("shows TiddlyWiki's sidebar tabs in the app sidebar", async () => {
    const { iframeDoc, user } = await openWith();
    const section = await waitFor(() => {
      const part = iframeDoc.querySelector<HTMLElement>('[data-tiddly-part="sidebar:tiddlywiki"]');
      expect(part).not.toBeNull();
      return part!;
    });
    const toggle = within(section).getByRole("button", { name: "TiddlyWiki" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(section.querySelector(".tc-tab-set")).toBeNull();

    await user.click(toggle);
    await waitFor(() =>
      expect(
        [...section.querySelectorAll(".tc-sidebar-tabs-main > .tc-tab-buttons button")].map((tab) =>
          tab.textContent?.trim(),
        ),
      ).toEqual(["Open", "Recent", "Tools", "More"]),
    );
    await user.click(within(section).getByText("Recent"));
    await user.click(await within(section).findByText("Alpha"));
    await waitFor(() => expect(openTitles(iframeDoc)).toContain("Alpha"));
  }, 30000);

  it("edits the type and the fields of a note", async () => {
    const { iframeDoc, iframeWin } = await openWith();
    const tw = (iframeWin as unknown as { $tw: { wiki: { addTiddler: (fields: object) => void } } }).$tw;
    tw.wiki.addTiddler({ title: "Draft of 'Alpha'", "draft.of": "Alpha", "draft.title": "Alpha", mood: "calm" });
    tw.wiki.addTiddler({ title: "$:/StoryList", list: ["Draft of 'Alpha'"] });

    await waitFor(() => expect(iframeDoc.querySelector("input.tc-edit-typeeditor")).not.toBeNull());
    expect(iframeDoc.querySelector(".tc-edit-field-name")?.textContent).toBe("mood:");
    expect(iframeDoc.querySelector(".tc-edit-field-add-name-wrapper input")).not.toBeNull();
  }, 30000);
});
