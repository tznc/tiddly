import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { emitEvent } from "./setup";
import { TestWiki } from "./test-utils";

const iframeDisabledPlugins = (): string[] => {
  const frames = screen.getAllByTitle("TiddlyWiki") as HTMLIFrameElement[];
  const src = frames[frames.length - 1].getAttribute("src") ?? "";
  const query = src.split("?")[1] ?? "";
  return JSON.parse(new URLSearchParams(query).get("disabledPlugins") ?? "[]");
};

/* Settings > Feature preview turns preview features on or off on this device. Turning one
 * off keeps its plugin from booting and hides it from the Plugins tab. */
describe("feature preview settings", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
    localStorage.clear();
    cleanup();
  });

  const openSettings = async () => {
    await act(async () => {
      emitEvent("open-settings", null);
    });
    return screen.findByRole("dialog", { name: "Settings" });
  };

  it("lists every preview, on in dev builds", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { user } = await wiki.open();
    const dialog = await openSettings();
    await user.click(
      within(dialog).getByRole("tab", { name: "Feature preview" }),
    );

    for (const name of [
      "Agent board",
      "Trees",
      "Tasks",
      "Collaboration",
      "Citations",
      "Canvas",
    ]) {
      const toggle = within(dialog).getByRole("switch", { name });
      expect(toggle.getAttribute("aria-checked")).toBe("true");
    }
  }, 30000);

  it("turning a preview off disables its plugin and hides it from the Plugins tab", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { user } = await wiki.open();
    const dialog = await openSettings();
    expect(
      await within(dialog).findByRole("switch", { name: "Citations" }),
    ).toBeTruthy();

    await user.click(
      within(dialog).getByRole("tab", { name: "Feature preview" }),
    );
    const toggle = within(dialog).getByRole("switch", { name: "Citations" });
    await user.click(toggle);

    await waitFor(() =>
      expect(toggle.getAttribute("aria-checked")).toBe("false"),
    );
    expect(localStorage.getItem("tiddly.featurePreview.cite")).toBe("false");
    await waitFor(() =>
      expect(iframeDisabledPlugins()).toContain("$:/plugins/tiddly-cite"),
    );

    await user.click(within(dialog).getByRole("tab", { name: "Plugins" }));
    expect(
      within(dialog).queryByRole("switch", { name: "Citations" }),
    ).toBeNull();
    expect(within(dialog).getByRole("switch", { name: "Trees" })).toBeTruthy();
  }, 30000);
});
