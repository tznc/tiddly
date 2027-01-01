import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { previewDisabledPlugins } from "../src/lib/feature-flags";
import SettingsDialog from "../src/SettingsDialog";
import { resetTauriMocks, setCommandHandler } from "./setup";

const TITLE = "$:/plugins/user/kanban";
const PACK = {
  title: TITLE,
  type: "application/json",
  "plugin-type": "plugin",
  name: "Kanban",
  description: "Boards for tiddlers",
  text: JSON.stringify({
    tiddlers: { [`${TITLE}/board.js`]: { type: "application/javascript", "module-type": "widget", text: "" } },
  }),
};

const readText = (file: Blob) =>
  new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(file);
  });

const notOnTheWeb = (cmd: string) => () => Promise.reject(`${cmd} is not available on the web`);

/* The web app offers only the plugin settings that work in a browser. */
describe("plugin settings on the web", () => {
  beforeEach(() => {
    vi.stubEnv("MODE", "web");
    const plugin = { title: TITLE, name: PACK.name, description: PACK.description, pluginType: "plugin" };
    setCommandHandler("list_plugins", () => ({ installed: [plugin], disabled: [TITLE] }));
    setCommandHandler("plugin_boot_state", () => ({ approved: [], pending: [TITLE], disabled: [TITLE] }));
    setCommandHandler("tw_get_tiddler", () => ({ ...PACK, bag: "default", revision: "4" }));
    setCommandHandler("plugin_review", () => ({ fields: PACK, hash: "a1" }));
    for (const cmd of ["get_markdown_storage", "babel_settings_get", "catalog_list", "registry_search"]) {
      setCommandHandler(cmd, notOnTheWeb(cmd));
    }
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    resetTauriMocks();
  });

  const openSettings = async () => {
    const nothing = () => {};
    render(
      <SettingsDialog
        open
        onOpenChange={nothing}
        onPluginsChanged={nothing}
        onStorageChanged={nothing}
        onConvertExisting={async () => ({ converted: 0, kept: 0 })}
        onOpenAdvanced={nothing}
        onWikiChanged={nothing}
      />,
    );
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    await within(dialog).findByText("Boards for tiddlers");
    return within(dialog);
  };

  it("leaves out what needs a computer, without an error", async () => {
    const dialog = await openSettings();
    expect(dialog.queryByRole("tab", { name: "Behaviour" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "Browse plugins" })).toBeNull();
    expect(dialog.queryByRole("button", { name: "Publish Kanban" })).toBeNull();
    expect(dialog.queryByRole("alert")).toBeNull();
  });

  it("shows Citations as desktop only: its switch is off and disabled, and no plugin or editor commands load", async () => {
    localStorage.setItem("tiddly.featurePreview.cite", "true");
    const dialog = await openSettings();
    const citations = dialog.getByRole<HTMLButtonElement>("switch", { name: "Citations" });
    expect(citations.disabled).toBe(true);
    expect(citations.getAttribute("aria-checked")).toBe("false");
    expect(within(citations.closest("li")!).getByText("Desktop only")).toBeTruthy();
    expect(dialog.getAllByText("Desktop only")).toHaveLength(1);
    expect(dialog.getByRole<HTMLButtonElement>("switch", { name: "Boards" }).disabled).toBe(false);
    expect(previewDisabledPlugins()).toContain("$:/plugins/tiddly-app-cite");
    vi.resetModules();
    const { bridge } = await import("../src/wiki/bridge");
    expect(bridge.cite_library).toBeUndefined();
    expect(bridge.cite_render).toBeUndefined();
    localStorage.clear();
  });

  it("says what an approved plugin can do in a browser", async () => {
    const dialog = await openSettings();
    await userEvent.click(dialog.getByRole("button", { name: "Review Kanban" }));
    const review = await screen.findByRole("alertdialog", { name: "Review Kanban" });
    expect(await within(review).findByText(/read, change and delete your notes/)).toBeTruthy();
    expect(within(review).getByText(/use your Tiddly account/)).toBeTruthy();
    expect(within(review).queryByText(/your computer/)).toBeNull();
  });

  it("exports a plugin as a download", async () => {
    let file: Blob | undefined;
    const names: string[] = [];
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(), revokeObjectURL: vi.fn() }));
    vi.mocked(URL.createObjectURL).mockImplementation((blob) => {
      file = blob as Blob;
      return "blob:export";
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function click(this: HTMLAnchorElement) {
      names.push(this.download);
    });
    const dialog = await openSettings();
    await userEvent.click(dialog.getByRole("button", { name: "Export Kanban" }));
    await waitFor(() => expect(names).toEqual(["kanban.json"]));
    expect(JSON.parse(await readText(file!))).toEqual([PACK]);
  });
});
