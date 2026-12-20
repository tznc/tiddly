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

const PREVIEW_ROWS = [
  "Agents",
  "Trees",
  "Tasks",
  "Collaboration",
  "Citations",
  "Canvas",
  "Flashcards",
];

const iframeDisabledPlugins = (): string[] => {
  const frames = screen.getAllByTitle("TiddlyWiki") as HTMLIFrameElement[];
  const src = frames[frames.length - 1].getAttribute("src") ?? "";
  const query = src.split("?")[1] ?? "";
  return JSON.parse(new URLSearchParams(query).get("disabledPlugins") ?? "[]");
};

const rowOf = (toggle: HTMLElement) => toggle.closest("li") as HTMLElement;

/* Settings > Plugins marks preview plugins with a Preview badge. Their switch turns the
 * preview on or off on this device; off keeps the plugin from booting. */
describe("preview plugins in Settings > Plugins", () => {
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

  it("badges every preview plugin, on in dev builds, and no other plugin", async () => {
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();
    const dialog = await openSettings();
    expect(
      within(dialog).queryByRole("tab", { name: "Feature preview" }),
    ).toBeNull();

    for (const name of PREVIEW_ROWS) {
      const toggle = await within(dialog).findByRole("switch", { name });
      expect(within(rowOf(toggle)).getByText("Preview")).toBeTruthy();
      await waitFor(() =>
        expect(toggle.getAttribute("aria-checked")).toBe("true"),
      );
    }
    const home = within(dialog).getByRole("switch", { name: "Home" });
    expect(within(rowOf(home)).queryByText("Preview")).toBeNull();
  }, 30000);

  it("turning a preview plugin off saves it on this device and keeps it from booting", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { user } = await wiki.open();
    const dialog = await openSettings();
    const toggle = await within(dialog).findByRole("switch", {
      name: "Citations",
    });
    await waitFor(() => expect(toggle.hasAttribute("disabled")).toBe(false));

    await user.click(toggle);

    await waitFor(() =>
      expect(toggle.getAttribute("aria-checked")).toBe("false"),
    );
    expect(localStorage.getItem("tiddly.featurePreview.cite")).toBe("false");
    await waitFor(() =>
      expect(iframeDisabledPlugins()).toContain("$:/plugins/tiddly-cite"),
    );
  }, 30000);
});
