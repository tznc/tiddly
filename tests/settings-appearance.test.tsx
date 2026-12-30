import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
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
import { LAYOUT_TAG, STYLE_CONFIG_TITLE, STYLE_TAG, TIDDLY_THEME, tiddlyStyleTitle } from "../src/themes/contract";
import { THEME_CONFIG_TITLE } from "../src/themes/first-party";
import { THEME_MODE_STORAGE_KEY } from "../src/wiki/theme-mode";
import { emitEvent, resetTauriMocks, setCommandHandler } from "./setup";
import { TestWiki } from "./test-utils";

const native = createRequire(import.meta.url)("../src-tauri/target/index.cjs");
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
  "tiddly-preview": "#1d1a24 #272331 #e9e2f2 #bb99ff",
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
    localStorage.removeItem(THEME_MODE_STORAGE_KEY);
    resetTauriMocks();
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
    await within(dialog).findByRole("radio", { name: /^Tiddly/, checked: true });
    await user.click(within(dialog).getByRole("radio", { name: /Nord/ }));

    await waitFor(() => expect(document.documentElement.dataset.tiddlyTheme).toBe("nord"));
    expect(await textOf(STYLE_CONFIG_TITLE)).toBe(tiddlyStyleTitle("nord"));
    await waitFor(() => expect(iframeDoc.documentElement.dataset.tiddlyTheme).toBe("nord"));
  }, 30000);

  it("offers light, dark and system in place of the header's button, and starts on system", async () => {
    const user = userEvent.setup();
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries } = await wiki.open();
    expect(iframeQueries.queryByRole("button", { name: /Switch to (dark|light)/ })).toBeNull();

    const dialog = await openSettings();
    await user.click(within(dialog).getByRole("tab", { name: "Appearance" }));
    const mode = within(await within(dialog).findByRole("radiogroup", { name: "Mode" }));
    const modes = mode.getAllByRole("radio").map((radio) => radio.closest("label")!.querySelector("span.font-medium"));
    expect(modes.map((name) => name?.textContent)).toEqual(["Light", "Dark", "System"]);
    await mode.findByRole("radio", { name: /System/, checked: true });

    for (const [name, saved, theme] of [
      [/Dark/, "false", "dark"],
      [/Light/, "true", "light"],
      [/Dark/, "false", "dark"],
      [/System/, null, "light"],
    ] as const) {
      await user.click(mode.getByRole("radio", { name }));
      expect(localStorage.getItem(THEME_MODE_STORAGE_KEY)).toBe(saved);
      expect(document.documentElement.dataset.theme).toBe(theme);
      await waitFor(() => expect(iframeDoc.documentElement.dataset.theme).toBe(theme));
    }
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
    await user.click(within(dialog).getByRole("radio", { name: /^Tiddly/ }));

    await waitFor(() => expect(document.documentElement.dataset.tiddlyTheme).toBeUndefined());
    await waitFor(() => expect(iframeDoc.documentElement.dataset.tiddlyTheme).toBeUndefined());
  }, 30000);

  it("offers every bundled look in one list, each with a preview of its colours", async () => {
    const user = userEvent.setup();
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();

    const dialog = await openSettings();
    await user.click(within(dialog).getByRole("tab", { name: "Appearance" }));
    const styles = await within(dialog).findByRole("radiogroup", { name: "Style" });

    const cards = within(styles)
      .getAllByRole("radio")
      .map((radio) => radio.closest("label")!);
    expect(cards.map((card) => card.querySelector("span.font-medium")?.textContent)).toEqual([
      "Tiddly",
      "Nord",
      "Solarized",
      "Mono",
      "Sepia",
      "Snow White",
      "Vanilla",
    ]);
    expect(cards.every((card) => card.querySelector("[data-swatch]"))).toBe(true);
    expect(within(dialog).queryByRole("radiogroup", { name: "Theme" })).toBeNull();
  }, 30000);

  it("goes from a TiddlyWiki theme to a style of the Tiddly theme in one choice", async () => {
    const user = userEvent.setup();
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc } = await wiki.open();

    const dialog = await openSettings();
    await user.click(within(dialog).getByRole("tab", { name: "Appearance" }));
    await within(dialog).findByRole("radio", { name: /^Tiddly/, checked: true });
    await user.click(within(dialog).getByRole("radio", { name: /^Vanilla/ }));
    await waitFor(() => expect(iframeDoc.documentElement.dataset.tiddlyTheme).toBe("tiddlywiki"));
    expect(await textOf(STYLE_CONFIG_TITLE)).toBe("");

    await user.click(within(dialog).getByRole("radio", { name: /^Nord/ }));
    await waitFor(() => expect(iframeDoc.documentElement.dataset.tiddlyTheme).toBe("nord"));
    expect(await textOf("$:/theme")).toBe(TIDDLY_THEME.title);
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
    const styles = await within(dialog).findByRole("radiogroup", { name: "Style" });
    const dusk = await within(styles).findByRole("radio", { name: /^Dusk ?Dark only/ });
    expect(
      within(styles)
        .getByRole("radio", { name: /^Tiddly/ })
        .getAttribute("aria-checked"),
    ).toBe("true");

    for (const card of [dusk, within(styles).getByRole("radio", { name: /^Dusk: Ember/ })]) {
      const swatch = card.closest("label")!.querySelector<HTMLElement>("[data-swatch]");
      expect(swatch?.style.background).toBe("rgb(29, 26, 36)");
    }

    await user.click(dusk);
    await waitFor(async () => expect(await textOf("$:/theme")).toBe(DUSK));
    await waitFor(() => expect(dusk.getAttribute("aria-checked")).toBe("true"));
    expect(within(dialog).getByRole<HTMLButtonElement>("radio", { name: /^System/ }).disabled).toBe(true);
    const layouts = within(dialog).getByRole("radiogroup", { name: "Layout" });
    await user.click(within(layouts).getByRole("radio", { name: /Focus/ }));
    await waitFor(async () => expect(await textOf("$:/layout")).toBe(FOCUS));

    await user.click(within(styles).getByRole("radio", { name: /^Dusk: Ember/ }));
    await waitFor(async () => expect(await textOf(STYLE_CONFIG_TITLE)).toBe(EMBER));
    expect(await textOf("$:/layout")).toBe(FOCUS);

    await user.click(within(styles).getByRole("radio", { name: /^Sepia/ }));
    await waitFor(async () => expect(await textOf("$:/layout")).toBe(""));
  }, 30000);

  it("keeps a layout chosen while the theme is still being saved", async () => {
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
    const dusk = await within(dialog).findByRole("radio", { name: /^Dusk ?Dark only/ });
    let finishStyleSave = () => {};
    const styleSave = new Promise<void>((resolve) => (finishStyleSave = resolve));
    const savedLayouts: string[] = [];
    setCommandHandler("tw_put_tiddler", async (args) => {
      const { title, fields } = args as { title: string; fields: { text: string } };
      if (title === STYLE_CONFIG_TITLE) await styleSave;
      if (title === "$:/layout") savedLayouts.push(fields.text);
      return native.invoke("tw_put_tiddler", args);
    });

    await user.click(dusk);
    const layouts = await within(dialog).findByRole("radiogroup", { name: "Layout" });
    await user.click(within(layouts).getByRole("radio", { name: /Focus/ }));
    finishStyleSave();

    await waitFor(() => expect(savedLayouts).toEqual(["", FOCUS]));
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

  it("saves how notes open, and shows TiddlyWiki's own setting when it matches no style", async () => {
    const user = userEvent.setup();
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin } = await wiki.open();
    const { $tw } = iframeWin as Window & { $tw?: any };
    const inWiki = () =>
      ["openLinkFromInsideRiver", "openLinkFromOutsideRiver"].map((name) =>
        $tw.wiki.getTiddlerText(`$:/config/Navigation/${name}`),
      );
    const focusedInWiki = () => $tw.wiki.getTiddlerText("$:/config/Tiddly/FocusedNote");

    let dialog = await openSettings();
    await user.click(within(dialog).getByRole("tab", { name: "Appearance" }));
    const notes = await within(dialog).findByRole("radiogroup", { name: "Notes" });
    const radio = (name: RegExp) => within(notes).getByRole("radio", { name });
    await waitFor(() => expect(radio(/^Top/).getAttribute("aria-checked")).toBe("true"));
    expect(within(notes).getAllByRole("radio")).toHaveLength(3);

    await user.click(radio(/^Bottom/));
    await waitFor(() => expect(inWiki()).toEqual(["bottom", "bottom"]));
    await user.click(radio(/^Focused/));
    await waitFor(() => expect([...inWiki(), focusedInWiki()]).toEqual(["top", "top", "yes"]));
    await user.click(radio(/^Top/));
    await waitFor(() => expect(focusedInWiki()).toBe("no"));

    await twPutTiddler("$:/config/Navigation/openLinkFromInsideRiver", { text: "above" });
    await user.click(within(dialog).getByRole("tab", { name: "Behaviour" }));
    await user.click(within(dialog).getByRole("tab", { name: "Appearance" }));
    dialog = await screen.findByRole("dialog", { name: "Settings" });
    await within(dialog).findByText(/set in TiddlyWiki's settings/);
    const again = within(dialog).getByRole("radiogroup", { name: "Notes" });
    expect(within(again).queryByRole("radio", { checked: true })).toBeNull();
  }, 30000);
});
