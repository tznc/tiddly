import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, it } from "vitest";
import App from "../../../src/App";
import { twPutTiddler } from "../../../src/lib/api";
import { resetTauriMocks, setCommandHandler } from "../../../tests/setup";
import { TestWiki } from "../../../tests/test-utils";
import { captureDocument } from "../capture";

afterEach(cleanup);

it("captures browsing the plugin registry and confirming a publish", async () => {
  const shellUser = userEvent.setup();
  setCommandHandler("registry_search", () => [
    {
      slug: "habits",
      name: "Habits",
      description: "Habit tracker with a weekly grid and streaks.",
      latestVersion: "0.2.0",
      hasJavascript: true,
      updatedAt: "2026-12-18",
    },
    {
      slug: "edited-today",
      name: "Edited today",
      description: "Sidebar tab listing tiddlers edited today.",
      latestVersion: "1.0.0",
      hasJavascript: false,
      updatedAt: "2026-12-17",
    },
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
  await shellUser.type(within(browse).getByRole("textbox", { name: "Search plugins" }), "habit");
  await within(browse).findByText("Habit tracker with a weekly grid and streaks.");
  await captureDocument(document, {
    name: "plugin-registry-01-browse",
    expectations: [
      "Searching 'habit' leaves only the 'Community' section, which lists 'Habits' and 'Edited today', each with its version, description and an Install button.",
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

const writeCatalog = () => {
  const dir = mkdtempSync(join(tmpdir(), "tiddly-catalog-"));
  const packs = [
    {
      id: "acme/dusk",
      title: "$:/themes/acme/dusk",
      name: "Dusk",
      description: "A dark TiddlyWiki theme with warm accents.",
      version: "1.0.0",
      kind: "theme",
      "plugin-type": "theme",
    },
    {
      id: "acme/kanban",
      title: "$:/plugins/acme/kanban",
      name: "Kanban",
      description: "Boards built from tagged tiddlers.",
      version: "2.1.0",
      kind: "plugin",
      "plugin-type": "plugin",
    },
  ];
  const plugins = packs.map(({ "plugin-type": pluginType, kind, id, ...fields }) => {
    const text = JSON.stringify([
      { ...fields, type: "application/json", "plugin-type": pluginType, text: '{"tiddlers":{}}' },
    ]);
    const url = join(dir, `${id.replace("/", "-")}.json`);
    writeFileSync(url, text);
    return { ...fields, id, kind, source: "acme", url, sha256: createHash("sha256").update(text).digest("hex") };
  });
  writeFileSync(join(dir, "catalog.json"), JSON.stringify({ version: 1, sources: [], plugins }));
  process.env.TIDDLY_PLUGIN_CATALOG_URL = join(dir, "catalog.json");
};

it("captures installing a theme from the pinned catalog", async () => {
  const shellUser = userEvent.setup();
  writeCatalog();
  setCommandHandler("registry_search", () => Promise.reject("Sign in to use the plugin registry."));
  render(<App />);
  const wiki = new TestWiki();
  const { iframeQueries, user } = await wiki.open();

  await user.click(await iframeQueries.findByText("Settings", { selector: "button *" }));
  const settings = await screen.findByRole("dialog", { name: "Settings" });
  await shellUser.click(await within(settings).findByRole("button", { name: "Browse plugins" }));
  const browse = await screen.findByRole("dialog", { name: "Plugin registry" });
  await within(browse).findByRole("list", { name: "Built-in" });
  await within(browse).findByText("Sign in to use the plugin registry.");
  await captureDocument(document, {
    name: "plugin-registry-03-trust-built-in",
    expectations: [
      "The 'Plugin registry' dialog opens on a 'Built-in' section noting the plugins ship with Tiddly.",
      "Built-in plugins such as 'Home' and 'Editor' each show a greyed-out 'Enabled' button.",
    ],
  });

  const search = within(browse).getByRole("textbox", { name: "Search plugins" });
  await shellUser.type(search, "board");
  await within(browse).findByText("Boards built from tagged tiddlers.");
  await captureDocument(document, {
    name: "plugin-registry-04-trust-catalog-community",
    expectations: [
      "Searching 'board' leaves 'AI Agents' and 'Command palette' under 'Built-in' and 'Kanban' under a 'Tiddly catalog' section noted as picked by Tiddly and pinned to a checksum.",
      "A 'Community' section below it is noted as shared by other users and not reviewed by Tiddly.",
      "A red 'Sign in to use the plugin registry.' message shows while the built-in and catalog entries stay listed.",
    ],
  });

  await shellUser.clear(search);
  await shellUser.type(search, "dusk");
  const catalog = await within(browse).findByRole("list", { name: "Tiddly catalog" });
  await shellUser.click(await within(catalog).findByRole("button", { name: "Install Dusk" }));
  await screen.findByRole("alertdialog", { name: "Review Dusk" });
  await captureDocument(document, {
    name: "plugin-registry-05-catalog-review",
    expectations: ["A 'Review Dusk' dialog opens over Settings so the user can approve the installed theme."],
  });

  delete process.env.TIDDLY_PLUGIN_CATALOG_URL;
  resetTauriMocks();
  wiki.disposeWikiShellIframe();
}, 90000);
