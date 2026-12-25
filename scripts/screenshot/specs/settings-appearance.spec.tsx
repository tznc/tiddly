import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import App from "../../../src/App";
import { approvePlugin, openDesktopPath, pluginBootState, pluginReview } from "../../../src/lib/api";
import { LAYOUT_TAG, STYLE_TAG } from "../../../src/themes/contract";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

afterEach(cleanup);

const DUSK = "$:/themes/user/dusk";
const duskTiddlers = {
  [`${DUSK}/base`]: {
    title: `${DUSK}/base`,
    tags: "$:/tags/Stylesheet",
    type: "text/css",
    text: "body.tc-body { background: #1d1a24; color: #e9e2f2; }",
  },
  [`${DUSK}/styles/ember`]: {
    title: `${DUSK}/styles/ember`,
    tags: STYLE_TAG,
    caption: "Ember",
    description: "Warm orange accents.",
    type: "text/css",
    text: "body.tc-body a { color: #f29d52; }",
  },
  [`${DUSK}/styles/tide`]: {
    title: `${DUSK}/styles/tide`,
    tags: STYLE_TAG,
    caption: "Tide",
    description: "Cool teal accents.",
    type: "text/css",
    text: "body.tc-body a { color: #4fc4c4; }",
  },
  [`${DUSK}/layouts/focus`]: {
    title: `${DUSK}/layouts/focus`,
    tags: LAYOUT_TAG,
    name: "Focus",
    description: "Only the story river.",
    text: '<$transclude tiddler="$:/core/ui/PageTemplate/story"/>',
  },
};

it("captures a custom theme with its styles and layouts", async () => {
  const shellUser = userEvent.setup();
  const wiki = new TestWiki();
  await openDesktopPath(wiki.rootPath);
  writeFileSync(
    join(wiki.tiddlersDir, "$__themes_user_dusk.tid"),
    `title: ${DUSK}\ntype: application/json\nplugin-type: theme\nname: Dusk\ndescription: Low light for late reading.\ntiddly-color-schemes: dark\ndependents: $:/themes/tiddly-theme\n\n${JSON.stringify({ tiddlers: duskTiddlers })}\n`,
  );
  await openDesktopPath(wiki.rootPath);
  await approvePlugin(DUSK, (await pluginReview(DUSK)).hash);
  render(<App />);
  const { iframeQueries, iframeDoc, user } = await wiki.open({ bootPlugins: (await pluginBootState()).approved });

  await user.click(await iframeQueries.findByText("Settings", { selector: "button *" }));
  const dialog = await screen.findByRole("dialog", { name: "Settings" });
  await shellUser.click(within(dialog).getByRole("tab", { name: "Appearance" }));
  await shellUser.click(await within(dialog).findByRole("radio", { name: /^Dusk/ }));
  await shellUser.click(await within(dialog).findByRole("radio", { name: /Ember/ }));
  await captureDocument(document, {
    name: "settings-appearance-05-custom-theme",
    expectations: [
      "Under 'Theme', four cards: 'Tiddly', 'Snow White' and 'Vanilla' with a 'Light and dark' badge, and 'Dusk' (selected) with a 'Dark only' badge.",
      "Under 'Style', Dusk's two styles 'Ember' (selected) and 'Tide'; no colour swatches.",
      "Under 'Layout', 'Standard' (selected) and 'Focus'.",
    ],
  });

  await shellUser.keyboard("{Escape}");
  await waitFor(() => expect(iframeDoc.documentElement.classList.contains("dark")).toBe(true));
  await waitFor(() => expect(iframeDoc.querySelector('[aria-label^="Switch to"]')).toBeNull());
  await captureDocument(iframeDoc, {
    name: "settings-appearance-06-dark-only-wiki",
    expectations: [
      "The wiki is dark: Dusk supports only the dark scheme.",
      "The header has no light/dark toggle button next to the Graph button.",
    ],
  });
  wiki.disposeWikiShellIframe();
}, 90000);

it("captures the Settings tabs and picking a theme", async () => {
  const shellUser = userEvent.setup();
  render(<App />);
  const wiki = new TestWiki();
  const { iframeQueries, iframeDoc, user } = await wiki.open();

  await user.click(await iframeQueries.findByText("Settings", { selector: "button *" }));
  const dialog = await screen.findByRole("dialog", { name: "Settings" });
  await within(dialog).findByRole("switch", { name: "Graph" });
  await captureDocument(document, {
    name: "settings-appearance-01-plugins-tab",
    expectations: [
      "The Settings dialog has a sidebar on the left, titled 'Settings', listing 'Plugins' and 'Appearance' with icons.",
      "'Plugins' is highlighted with a filled accent background, and the right pane lists plugins with switches.",
    ],
  });

  await shellUser.click(within(dialog).getByRole("tab", { name: "Appearance" }));
  await within(dialog).findByRole("radio", { name: /Nord/ });
  await captureDocument(document, {
    name: "settings-appearance-02-appearance-tab",
    expectations: [
      "Under 'Theme', three cards with a 'Light and dark' badge: 'Tiddly' (selected), 'Snow White' and 'Vanilla'.",
      "Under 'Style', five cards in two columns: Default, Nord, Solarized, Mono, Sepia.",
      "Each style card has a radio, a name, a one-line description and a colour swatch; 'Default' is selected.",
    ],
  });

  await shellUser.click(within(dialog).getByRole("radio", { name: /Nord/ }));
  await waitFor(() => expect(iframeDoc.documentElement.dataset.tiddlyTheme).toBe("nord"));
  await captureDocument(document, {
    name: "settings-appearance-03-nord-selected",
    expectations: ["The Nord card is selected and the dialog takes on Nord's cool blue-grey colours."],
  });

  await user.click(await iframeQueries.findByLabelText("Switch to dark"));
  await waitFor(() => expect(document.documentElement.dataset.theme).toBe("dark"));
  await captureDocument(document, {
    name: "settings-appearance-04-nord-dark",
    expectations: [
      "In dark mode the 'Appearance' tab label stays clearly readable on its filled accent background.",
      "The 'Settings' title and the 'Plugins' tab label read clearly against the dark sidebar.",
    ],
  });

  delete document.documentElement.dataset.tiddlyTheme;
  wiki.disposeWikiShellIframe();
}, 90000);
