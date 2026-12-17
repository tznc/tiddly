import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { listPlugins, twPutTiddler } from "../src/lib/api";
import { emitEvent } from "./setup";
import { TestWiki } from "./test-utils";

/* The Settings dialog lives in the React shell, outside the wiki iframe. It toggles
 * plugins through Rust and reloads the wiki with the new disabled set in its URL. */
describe("settings dialog plugin management", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const openSettings = async () => {
    await act(async () => {
      emitEvent("open-settings", null);
    });
    return screen.findByRole("dialog", { name: "Settings" });
  };

  it("disables a first-party plugin and reloads the wiki without it", async () => {
    const user = userEvent.setup();
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();

    const dialog = await openSettings();
    const graph = await within(dialog).findByRole("switch", { name: "Graph" });
    expect(graph.getAttribute("aria-checked")).toBe("true");
    for (const name of ["Home", "Editor"]) {
      expect(
        within(dialog).getByRole("switch", { name }).hasAttribute("disabled"),
      ).toBe(false);
    }

    await user.click(graph);

    await waitFor(() =>
      expect(graph.getAttribute("aria-checked")).toBe("false"),
    );
    expect((await listPlugins()).disabled).toEqual(["$:/plugins/tiddly-graph"]);
    await waitFor(() => {
      const src = screen.getByTitle("TiddlyWiki").getAttribute("src") ?? "";
      expect(
        new URL(src, "http://localhost").searchParams.get("disabledPlugins"),
      ).toBe(JSON.stringify(["$:/plugins/tiddly-graph"]));
    });
  }, 30000);

  it("opens from the wiki sidebar's Settings button", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, user } = await wiki.open();

    await user.click(
      await iframeQueries.findByText("Settings", { selector: "button *" }),
    );

    expect(
      await screen.findByRole("dialog", { name: "Settings" }),
    ).toBeTruthy();
  }, 30000);

  it("lists plugins installed in the wiki folder", async () => {
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();
    await twPutTiddler("$:/plugins/acme/kanban", {
      type: "application/json",
      "plugin-type": "plugin",
      name: "Kanban",
      description: "Boards for tiddlers",
      text: '{"tiddlers":{}}',
    });

    const dialog = await openSettings();

    expect(
      await within(dialog).findByRole("switch", { name: "Kanban" }),
    ).toBeTruthy();
    expect(within(dialog).getByText("Boards for tiddlers")).toBeTruthy();
  }, 30000);
});
