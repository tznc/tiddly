import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { openDesktopPath, twGetTiddler, twPutTiddler } from "../src/lib/api";
import { THEME_CONFIG_TITLE } from "../src/themes/first-party";
import { emitEvent } from "./setup";
import { TestWiki } from "./test-utils";

/* Settings groups its sections as vertical tabs on the left. The Appearance tab saves the
 * wiki's UI theme and applies it to the shell and the wiki iframe at once. */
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
    ).toEqual(["Plugins", "Appearance"]);
    expect(
      within(tabs)
        .getByRole("tab", { name: "Plugins" })
        .getAttribute("aria-selected"),
    ).toBe("true");
  }, 30000);

  it("applies the chosen theme to the shell and the wiki", async () => {
    const user = userEvent.setup();
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc } = await wiki.open();

    const dialog = await openSettings();
    await user.click(within(dialog).getByRole("tab", { name: "Appearance" }));
    await user.click(
      await within(dialog).findByRole("radio", { name: /Nord/ }),
    );

    await waitFor(() =>
      expect(document.documentElement.dataset.tiddlyTheme).toBe("nord"),
    );
    expect((await twGetTiddler(THEME_CONFIG_TITLE)).text).toBe("nord");
    await waitFor(() =>
      expect(iframeDoc.documentElement.dataset.tiddlyTheme).toBe("nord"),
    );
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
    await waitFor(() =>
      expect(sepia.getAttribute("aria-checked")).toBe("true"),
    );
    await user.click(within(dialog).getByRole("radio", { name: /Default/ }));

    await waitFor(() =>
      expect(document.documentElement.dataset.tiddlyTheme).toBeUndefined(),
    );
    await waitFor(() =>
      expect(iframeDoc.documentElement.dataset.tiddlyTheme).toBeUndefined(),
    );
  }, 30000);
});
