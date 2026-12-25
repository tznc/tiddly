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
import { LAYOUT_TAG, STYLE_CONFIG_TITLE, STYLE_TAG, tiddlyStyleTitle } from "../src/themes/contract";
import { THEME_CONFIG_TITLE } from "../src/themes/first-party";
import { emitEvent } from "./setup";
import { TestWiki } from "./test-utils";

const DUSK = "$:/themes/user/dusk";
const EMBER = `${DUSK}/styles/ember`;
const FOCUS = `${DUSK}/layouts/focus`;

const duskPack = () => ({
  title: DUSK,
  type: "application/json",
  "plugin-type": "theme",
  name: "Dusk",
  description: "Low light for late reading",
  "tiddly-color-schemes": "dark",
  dependents: "$:/themes/tiddly-theme",
  text: JSON.stringify({
    tiddlers: {
      [EMBER]: { title: EMBER, tags: STYLE_TAG, caption: "Ember", description: "Warm accents", text: "" },
      [FOCUS]: { title: FOCUS, tags: LAYOUT_TAG, name: "Focus", description: "One column", text: "" },
    },
  }),
});

const writeDuskPack = (wiki: TestWiki) => {
  const { text, ...fields } = duskPack();
  const header = Object.entries(fields)
    .map(([key, value]) => `${key}: ${value}`)
    .join("\n");
  writeFileSync(join(wiki.tiddlersDir, "$__themes_user_dusk.tid"), `${header}\n\n${text}\n`);
};

const textOf = async (title: string) => (await twGetTiddler(title)).text;

/* The Appearance tab saves the UI theme and applies it to the shell and the wiki iframe at once. */
describe("settings appearance", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
    delete document.documentElement.dataset.tiddlyTheme;
  });

  const openSettings = async () => {
    await act(async () => {
      emitEvent("open-settings", null);
    });
    return screen.findByRole("dialog", { name: "Settings" });
  };

  it("shows the settings sections as vertical tabs", async () => {
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();

    const dialog = await openSettings();
    const tabs = within(dialog).getByRole("tablist");

    expect(tabs.getAttribute("aria-orientation")).toBe("vertical");
    expect(
      within(tabs)
        .getAllByRole("tab")
        .map((tab) => tab.textContent),
    ).toEqual(["Plugins", "Behaviour", "Appearance", "AI"]);
    expect(within(tabs).getByRole("tab", { name: "Plugins" }).getAttribute("aria-selected")).toBe("true");
  }, 30000);

  it("applies the chosen style of the Tiddly theme to the shell and the wiki", async () => {
    const user = userEvent.setup();
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc } = await wiki.open();

    const dialog = await openSettings();
    await user.click(within(dialog).getByRole("tab", { name: "Appearance" }));
    await user.click(await within(dialog).findByRole("radio", { name: /Nord/ }));

    await waitFor(() => expect(document.documentElement.dataset.tiddlyTheme).toBe("nord"));
    expect(await textOf(STYLE_CONFIG_TITLE)).toBe(tiddlyStyleTitle("nord"));
    await waitFor(() => expect(iframeDoc.documentElement.dataset.tiddlyTheme).toBe("nord"));
  }, 30000);

  it("returns to the default theme", async () => {
    const user = userEvent.setup();
    render(<App />);
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    await twPutTiddler(THEME_CONFIG_TITLE, { text: "sepia" });
    const { iframeDoc } = await wiki.open();

    const dialog = await openSettings();
    await user.click(within(dialog).getByRole("tab", { name: "Appearance" }));
    const sepia = await within(dialog).findByRole("radio", { name: /Sepia/ });
    await waitFor(() => expect(sepia.getAttribute("aria-checked")).toBe("true"));
    await user.click(within(dialog).getByRole("radio", { name: /Default/ }));

    await waitFor(() => expect(document.documentElement.dataset.tiddlyTheme).toBeUndefined());
    await waitFor(() => expect(iframeDoc.documentElement.dataset.tiddlyTheme).toBeUndefined());
  }, 30000);

  it("lists an approved custom theme and switches to it, its styles and its layouts", async () => {
    const user = userEvent.setup();
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    writeDuskPack(wiki);
    await openDesktopPath(wiki.rootPath);
    await approvePlugin(DUSK, (await pluginReview(DUSK)).hash);
    render(<App />);
    await wiki.open({ bootPlugins: (await pluginBootState()).approved });

    const dialog = await openSettings();
    await user.click(within(dialog).getByRole("tab", { name: "Appearance" }));
    const themes = await within(dialog).findByRole("radiogroup", { name: "Theme" });
    const dusk = await within(themes).findByRole("radio", { name: /^Dusk/ });
    expect(
      within(themes)
        .getByRole("radio", { name: /^Tiddly/ })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(within(themes).getByText("Dark only")).toBeTruthy();
    expect(within(themes).getAllByText("Light and dark")).toHaveLength(3);

    await user.click(dusk);
    await waitFor(async () => expect(await textOf("$:/theme")).toBe(DUSK));
    const styles = await within(dialog).findByRole("radiogroup", { name: "Style" });
    await user.click(within(styles).getByRole("radio", { name: /Ember/ }));
    await waitFor(async () => expect(await textOf(STYLE_CONFIG_TITLE)).toBe(EMBER));
    const layouts = within(dialog).getByRole("radiogroup", { name: "Layout" });
    await user.click(within(layouts).getByRole("radio", { name: /Focus/ }));
    await waitFor(async () => expect(await textOf("$:/layout")).toBe(FOCUS));
  }, 30000);

  it("uses a theme as soon as its review is approved", async () => {
    const user = userEvent.setup();
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();
    await twPutTiddler(DUSK, duskPack());

    const dialog = await openSettings();
    await user.click(await within(dialog).findByRole("button", { name: "Review Dusk" }));
    const review = await screen.findByRole("alertdialog", { name: "Review Dusk" });
    await within(review).findByText(/^(?:Can do these things:|No warning signs found)$/);
    await user.click(within(review).getByRole("button", { name: "Approve and reload" }));

    await waitFor(async () => expect(await textOf("$:/theme")).toBe(DUSK));
  }, 30000);
});
