import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import {
  babelSettingsGet,
  babelTrustCheck,
  babelTrustGrant,
  listPlugins,
  pluginBootState,
  setPluginDisabled,
  twPutTiddler,
} from "../src/lib/api";
import { emitEvent, resetTauriMocks, setCommandHandler } from "./setup";
import { TestWiki } from "./test-utils";
import { FIRST_PARTY_PLUGINS } from "../src/wiki/plugins/registry";

/* The shell's Settings dialog toggles plugins through Rust and reloads the wiki with them disabled. */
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
    for (const name of ["Dashboards", "Editor"]) {
      expect(within(dialog).getByRole("switch", { name }).hasAttribute("disabled")).toBe(false);
    }

    await user.click(graph);

    await waitFor(() => expect(graph.getAttribute("aria-checked")).toBe("false"));
    expect((await listPlugins()).disabled).toEqual(["$:/plugins/tiddly-app-graph"]);
    await waitFor(() => {
      const src = screen.getByLabelText("TiddlyWiki").getAttribute("src") ?? "";
      expect(new URL(src, "http://localhost").searchParams.get("disabledPlugins")).toBe(
        JSON.stringify(["$:/plugins/tiddly-app-graph"]),
      );
    });
  }, 30000);

  it("turns code blocks on for this device; they start off", async () => {
    const user = userEvent.setup();
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();

    const dialog = await openSettings();
    await user.click(within(dialog).getByRole("tab", { name: "Behaviour" }));
    const allow = await within(dialog).findByRole("switch", { name: "Allow code blocks to run on this device" });
    await waitFor(() => expect(allow.hasAttribute("disabled")).toBe(false));
    expect(allow.getAttribute("aria-checked")).toBe("false");

    await user.click(allow);

    await waitFor(() => expect(allow.getAttribute("aria-checked")).toBe("true"));
    expect(await babelSettingsGet()).toEqual({ enabled: true });
  }, 30000);

  it("forgets the trusted code blocks, so that each asks again", async () => {
    const user = userEvent.setup();
    const block = { title: "Note", lang: "sh", headerArgs: "", code: "echo hi" };
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();
    await babelTrustGrant(block);

    const dialog = await openSettings();
    await user.click(within(dialog).getByRole("tab", { name: "Behaviour" }));
    const forget = await within(dialog).findByRole("button", { name: "Forget trusted code blocks" });
    await waitFor(() => expect(forget.hasAttribute("disabled")).toBe(false));

    await user.click(forget);

    await within(dialog).findByText("Forgot 1 trusted code block. It asks again before it runs.");
    expect(forget.hasAttribute("disabled")).toBe(true);
    expect((await babelTrustCheck(block)).trusted).toBe(false);
  }, 30000);

  it("opens from the wiki sidebar's Settings button", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeQueries, user } = await wiki.open();

    await user.click(await iframeQueries.findByText("Settings", { selector: "button *" }));

    expect(await screen.findByRole("dialog", { name: "Settings" })).toBeTruthy();
  }, 30000);

  it("lists an installed plugin as needing review until it is approved", async () => {
    const user = userEvent.setup();
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();
    await twPutTiddler("$:/plugins/acme/kanban", {
      type: "application/json",
      "plugin-type": "plugin",
      name: "Kanban",
      description: "Boards for tiddlers",
      text: JSON.stringify({
        tiddlers: {
          "$:/plugins/acme/kanban/board.js": { type: "application/javascript", "module-type": "widget" },
          "$:/plugins/acme/kanban/styles": { type: "text/css" },
        },
      }),
    });

    const dialog = await openSettings();
    expect(await within(dialog).findByText("Boards for tiddlers")).toBeTruthy();
    expect(await within(dialog).findByText("No warning signs found")).toBeTruthy();
    expect(within(dialog).queryByRole("switch", { name: "Kanban" })).toBeNull();
    await user.click(await within(dialog).findByRole("button", { name: "Review Kanban" }));

    const review = await screen.findByRole("alertdialog", { name: "Review Kanban" });
    expect(within(review).getByText("$:/plugins/acme/kanban/board.js")).toBeTruthy();
    expect(within(review).getByText(/can run code on your computer/i)).toBeTruthy();
    await within(review).findByText("No warning signs found");
    await user.click(within(review).getByRole("button", { name: "Approve and reload" }));

    await waitFor(async () => expect((await pluginBootState()).pending).toEqual([]));
    expect(await within(dialog).findByRole("switch", { name: "Kanban" })).toBeTruthy();
  }, 30000);

  it("exports an installed plugin as a file", async () => {
    const user = userEvent.setup();
    const exported: unknown[] = [];
    setCommandHandler("export_plugin", (args) => {
      exported.push(args);
      return "/tmp/kanban.json";
    });
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();
    await twPutTiddler("$:/plugins/acme/kanban", {
      type: "application/json",
      "plugin-type": "plugin",
      name: "Kanban",
      text: '{"tiddlers":{}}',
    });

    const dialog = await openSettings();
    await user.click(await within(dialog).findByRole("button", { name: "Export Kanban" }));

    await waitFor(() => expect(exported).toEqual([expect.objectContaining({ title: "$:/plugins/acme/kanban" })]));
    resetTauriMocks();
  }, 30000);

  it("browses the registry and installs a plugin, which then waits for review", async () => {
    const user = userEvent.setup();
    setCommandHandler("registry_search", () => [
      {
        slug: "habits",
        name: "Habits",
        description: "Habit tracker",
        latestVersion: "0.0.3",
        hasJavascript: true,
        updatedAt: "2026-12-18",
      },
    ]);
    setCommandHandler("registry_install", async () => {
      await twPutTiddler("$:/plugins/registry/habits", {
        type: "application/json",
        "plugin-type": "plugin",
        name: "Habits",
        text: '{"tiddlers":{}}',
      });
      return "$:/plugins/registry/habits";
    });
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();

    const dialog = await openSettings();
    await user.click(within(dialog).getByRole("button", { name: "Browse plugins" }));
    const browse = await screen.findByRole("dialog", { name: "Plugin registry" });
    expect(await within(browse).findByText("Habit tracker")).toBeTruthy();
    expect(within(browse).getByText("JavaScript")).toBeTruthy();
    await user.click(within(browse).getByRole("button", { name: "Install Habits" }));

    expect(await screen.findByRole("alertdialog", { name: "Review Habits" })).toBeTruthy();
    expect((await pluginBootState()).pending).toEqual(["$:/plugins/registry/habits"]);
    resetTauriMocks();
  }, 30000);

  it("lists built-in plugins in the catalog and enables a disabled one", async () => {
    const user = userEvent.setup();
    setCommandHandler("registry_search", () => []);
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();
    await setPluginDisabled("$:/plugins/tiddly-app-calendar", true);

    const dialog = await openSettings();
    await user.click(within(dialog).getByRole("button", { name: "Browse plugins" }));
    const browse = await screen.findByRole("dialog", { name: "Plugin registry" });
    const builtIn = await within(browse).findByRole("list", { name: "Built-in" });
    expect(within(browse).getByText(/Ships with Tiddly/)).toBeTruthy();
    expect(within(browse).getByText(/not reviewed by Tiddly/)).toBeTruthy();
    expect(within(builtIn).getByRole("button", { name: "Dashboards enabled" }).hasAttribute("disabled")).toBe(true);

    await user.click(within(builtIn).getByRole("button", { name: "Enable Calendar" }));
    await waitFor(async () => expect((await listPlugins()).disabled).not.toContain("$:/plugins/tiddly-app-calendar"));
    expect(await within(builtIn).findByRole("button", { name: "Calendar enabled" })).toBeTruthy();
    resetTauriMocks();
  }, 30000);

  it("lists catalog themes without sign-in and installs one pending review", async () => {
    const user = userEvent.setup();
    const pack = JSON.stringify([
      {
        title: "$:/themes/acme/dusk",
        type: "application/json",
        "plugin-type": "theme",
        name: "Dusk",
        text: '{"tiddlers":{}}',
      },
    ]);
    const dir = mkdtempSync(join(tmpdir(), "tiddly-catalog-"));
    writeFileSync(join(dir, "dusk.json"), pack);
    const entry = {
      id: "acme/dusk",
      title: "$:/themes/acme/dusk",
      name: "Dusk",
      description: "A dark theme",
      version: "1.0.0",
      kind: "theme",
      source: "acme",
      url: join(dir, "dusk.json"),
      sha256: createHash("sha256").update(pack).digest("hex"),
    };
    writeFileSync(join(dir, "catalog.json"), JSON.stringify({ version: 1, sources: [], plugins: [entry] }));
    process.env.TIDDLY_PLUGIN_CATALOG_URL = join(dir, "catalog.json");
    setCommandHandler("registry_search", () => Promise.reject("Sign in to use the plugin registry."));
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();

    const dialog = await openSettings();
    await user.click(within(dialog).getByRole("button", { name: "Browse plugins" }));
    const browse = await screen.findByRole("dialog", { name: "Plugin registry" });
    const catalog = await within(browse).findByRole("list", { name: "Tiddly catalog" });
    expect(within(catalog).getByText("A dark theme")).toBeTruthy();
    expect(within(catalog).getByText("Theme")).toBeTruthy();
    expect(await within(browse).findByText("Sign in to use the plugin registry.")).toBeTruthy();
    await user.click(within(catalog).getByRole("button", { name: "Install Dusk" }));

    expect(await screen.findByRole("alertdialog", { name: "Review Dusk" })).toBeTruthy();
    expect((await pluginBootState()).pending).toEqual(["$:/themes/acme/dusk"]);
    delete process.env.TIDDLY_PLUGIN_CATALOG_URL;
    resetTauriMocks();
  }, 30000);

  it("publishes a user plugin only after the user confirms", async () => {
    const user = userEvent.setup();
    const published: unknown[] = [];
    setCommandHandler("registry_publish", (args) => {
      published.push(args);
      return { slug: "today", version: "0.0.1" };
    });
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();
    await twPutTiddler("$:/plugins/user/today", {
      type: "application/json",
      "plugin-type": "plugin",
      name: "Today",
      version: "0.0.1",
      text: '{"tiddlers":{}}',
    });

    const dialog = await openSettings();
    await user.click(await within(dialog).findByRole("button", { name: "Publish Today" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Publish Today 0.0.1?" });
    expect(published).toEqual([]);
    await user.click(within(confirm).getByRole("button", { name: "Publish" }));

    await waitFor(() => expect(published).toEqual([expect.objectContaining({ title: "$:/plugins/user/today" })]));
    resetTauriMocks();
  }, 30000);

  it("opens on the AI tab when the wiki, and no other frame, asks for it", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin } = await wiki.open();
    const ask = (source: Window | null) =>
      act(async () => {
        const data = { type: "tiddly:open-settings", tab: "ai" };
        window.dispatchEvent(new MessageEvent("message", { data, source }));
      });
    await ask(document.body.appendChild(document.createElement("iframe")).contentWindow);
    expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull();
    await ask(iframeWin);
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    expect(within(dialog).getByRole("tab", { name: "AI" }).getAttribute("aria-selected")).toBe("true");
    expect(await within(dialog).findByRole("group", { name: "Anthropic" })).toBeTruthy();
  }, 30000);
});

/* Behaviour holds non-plugin settings, each labelled with the plugin it needs; Plugins lists only plugins. */
describe("settings dialog behaviour tab", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("moves Storage and Code blocks to Behaviour and names the plugin each needs", async () => {
    const user = userEvent.setup();
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();
    await act(async () => {
      emitEvent("open-settings", null);
    });
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    await within(dialog).findByRole("switch", { name: "Graph" });
    expect(within(dialog).queryByRole("switch", { name: "Store notes as Markdown" })).toBeNull();
    expect(within(dialog).queryByRole("switch", { name: "Allow code blocks to run on this device" })).toBeNull();

    await user.click(within(dialog).getByRole("tab", { name: "Behaviour" }));

    const storage = await within(dialog).findByRole("switch", { name: "Store notes as Markdown" });
    const code = within(dialog).getByRole("switch", { name: "Allow code blocks to run on this device" });
    expect(within(storage.parentElement as HTMLElement).getByText("Requires Editor plugin")).toBeTruthy();
    expect(within(code.parentElement as HTMLElement).getByText("Requires Org-mode plugin")).toBeTruthy();
  }, 30000);
});

/* Running code is part of Org-mode, so its setting goes with the plugin. */
describe("settings dialog code blocks without Org-mode", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
    localStorage.clear();
  });

  it.each([
    ["the plugin is off", () => setPluginDisabled("$:/plugins/tiddly-app-org", true)],
    ["its preview is off", async () => localStorage.setItem("tiddly.featurePreview.org", "false")],
  ])(
    "hides Code blocks while %s",
    async (_, turnOff) => {
      const user = userEvent.setup();
      render(<App />);
      wiki = new TestWiki();
      await wiki.open();
      await turnOff();
      await act(async () => {
        emitEvent("open-settings", null);
      });
      const dialog = await screen.findByRole("dialog", { name: "Settings" });
      await waitFor(() =>
        expect(within(dialog).getByRole("switch", { name: "Org-mode" }).getAttribute("aria-checked")).toBe("false"),
      );
      await user.click(within(dialog).getByRole("tab", { name: "Behaviour" }));
      await within(dialog).findByRole("switch", { name: "Store notes as Markdown" });
      expect(within(dialog).queryByRole("switch", { name: "Allow code blocks to run on this device" })).toBeNull();
    },
    30000,
  );
});

/* Each built-in plugin card links to its page in the web docs. */
describe("settings dialog plugin docs links", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("links every built-in plugin to its reference page", async () => {
    render(<App />);
    wiki = new TestWiki();
    await wiki.open();
    await act(async () => {
      emitEvent("open-settings", null);
    });
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    await within(dialog).findByRole("switch", { name: "Graph" });

    for (const plugin of FIRST_PARTY_PLUGINS) {
      const link = within(dialog).getByRole("link", { name: `${plugin.name} docs` });
      expect(link.getAttribute("href")).toBe(`https://tiddly.app/docs/reference/plugins/${plugin.slug}/`);
      expect(link.getAttribute("target")).toBe("_blank");
    }

    await userEvent.setup().hover(within(dialog).getByRole("link", { name: "Graph docs" }));
    expect((await screen.findByRole("tooltip")).textContent).toContain("Open Graph docs");
  }, 30000);
});
