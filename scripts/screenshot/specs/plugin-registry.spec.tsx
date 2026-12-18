import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { it } from "vitest";
import App from "../../../src/App";
import { twPutTiddler } from "../../../src/lib/api";
import { resetTauriMocks, setCommandHandler } from "../../../tests/setup";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

it("captures browsing the plugin registry and confirming a publish", async () => {
  const shellUser = userEvent.setup();
  setCommandHandler("registry_search", () => [
    { slug: "habits", name: "Habits", description: "Habit tracker with a weekly grid and streaks.", latestVersion: "0.2.0", hasJavascript: true, updatedAt: "2026-12-18" },
    { slug: "edited-today", name: "Edited today", description: "Sidebar tab listing tiddlers edited today.", latestVersion: "1.0.0", hasJavascript: false, updatedAt: "2026-12-17" },
  ]);
  render(<App />);
  const wiki = new TestWiki();
  const { iframeQueries, user } = await wiki.open();
  await twPutTiddler("$:/plugins/user/reading-list", {
    type: "application/json",
    "plugin-type": "plugin",
    name: "Reading list",
    description: "Books with status and rating.",
    version: "0.0.4",
    text: '{"tiddlers":{}}',
  });

  await user.click(await iframeQueries.findByText("Settings", { selector: "button *" }));
  const settings = await screen.findByRole("dialog", { name: "Settings" });
  await shellUser.click(within(settings).getByRole("button", { name: "Browse plugins" }));
  const browse = await screen.findByRole("dialog", { name: "Plugin registry" });
  await within(browse).findByText("Habit tracker with a weekly grid and streaks.");
  await captureDocument(document, {
    name: "plugin-registry-01-browse",
    expectations: [
      "A 'Plugin registry' dialog with a search box lists 'Habits' and 'Edited today', each with its version, description and an Install button.",
      "Only 'Habits' carries a 'JavaScript' badge.",
    ],
  });

  await shellUser.keyboard("{Escape}");
  await shellUser.click(await within(settings).findByRole("button", { name: "Publish Reading list" }));
  await screen.findByRole("alertdialog", { name: /^Publish Reading list/ });
  await captureDocument(document, {
    name: "plugin-registry-02-publish-confirm",
    expectations: [
      "A 'Publish Reading list 0.0.4?' dialog says anyone can see and install it, with Cancel and Publish buttons.",
    ],
  });

  resetTauriMocks();
  wiki.disposeWikiShellIframe();
}, 90000);
