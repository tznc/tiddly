import { act, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readTiddlers } from "../src/file-import";
import SettingsDialog from "../src/SettingsDialog";
import TiddlerImportDropzone from "../src/TiddlerImportDropzone";
import { resetTauriMocks, setCommandHandler } from "./setup";

const fileOf = (name: string, contents: string) =>
  Object.assign(new File([contents], name), { text: async () => contents });

const KANBAN = {
  title: "$:/plugins/acme/kanban",
  type: "application/json",
  "plugin-type": "plugin",
  name: "Kanban",
  text: '{"tiddlers":{}}',
};
const FRENCH = { ...KANBAN, title: "$:/languages/fr-FR", "plugin-type": "language", name: "French" };

describe("reading a tiddler file", () => {
  it("reads a TiddlyWiki JSON export, one tiddler or many", async () => {
    await expect(readTiddlers(fileOf("kanban.json", JSON.stringify(KANBAN)))).resolves.toEqual([KANBAN]);
    const many = JSON.stringify([KANBAN, { title: "Note", text: "Hi", list: ["a"] }]);
    await expect(readTiddlers(fileOf("all.JSON", many))).resolves.toEqual([KANBAN, { title: "Note", text: "Hi" }]);
  });

  it("reads a .tid file, with colons and blank lines in its text", async () => {
    const tid = "title: $:/a: b\r\ntags: x\r\n\r\nOne: 1\r\n\r\nTwo";
    await expect(readTiddlers(fileOf("a.tid", tid))).resolves.toEqual([
      { title: "$:/a: b", tags: "x", text: "One: 1\n\nTwo" },
    ]);
  });

  it("refuses a file that holds no tiddlers", async () => {
    for (const contents of ["{", "[]", "null", '"text"', '{"name":"package"}']) {
      await expect(readTiddlers(fileOf("other.json", contents))).rejects.toThrow(
        "other.json is not a TiddlyWiki file.",
      );
    }
  });
});

describe("adding a plugin from a file", () => {
  const saved = new Map<string, Record<string, string>>();

  beforeEach(() => {
    saved.clear();
    setCommandHandler("tw_put_tiddler", (args) => {
      const { title, fields } = args as { title: string; fields: Record<string, string> };
      saved.set(title, fields);
      return { revision: "1", bag: "default" };
    });
    setCommandHandler("plugin_review", (args) => ({ fields: saved.get(String(args?.title)), hash: "a1" }));
    const packs = () => [...saved.values()].filter((fields) => fields["plugin-type"]);
    setCommandHandler("list_plugins", () => ({
      installed: packs().map((fields) => ({ ...fields, pluginType: fields["plugin-type"] })),
      disabled: [],
    }));
    setCommandHandler("plugin_boot_state", () => ({
      approved: [],
      pending: packs().map((p) => p.title),
      disabled: [],
    }));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    resetTauriMocks();
    vi.restoreAllMocks();
    for (const frame of document.querySelectorAll("iframe")) frame.remove();
  });

  const pick = async (file: File) => {
    render(
      <SettingsDialog
        open
        {...{ onOpenChange: vi.fn(), onOpenAdvanced: vi.fn(), onStorageChanged: vi.fn() }}
        onPluginsChanged={vi.fn()}
        onConvertExisting={vi.fn()}
        onWikiChanged={vi.fn()}
      />,
    );
    const settings = await screen.findByRole("dialog", { name: "Settings" });
    await userEvent.upload(within(settings).getByLabelText("Add from file"), file);
    return settings;
  };

  it("asks, saves the plugin and then opens its review", async () => {
    const settings = await pick(fileOf("french.json", JSON.stringify(FRENCH)));
    const confirm = await screen.findByRole("alertdialog", { name: "Import 1 file?" });
    expect(within(confirm).getByText("french.json")).toBeTruthy();
    expect(saved.size).toBe(0);
    await userEvent.click(within(confirm).getByRole("button", { name: "Import" }));

    const review = await screen.findByRole("alertdialog", { name: "Review French" });
    expect([...saved.values()]).toEqual([FRENCH]);
    await userEvent.click(within(review).getByRole("button", { name: "Not now" }));
    await within(settings).findByRole("button", { name: "Review French" });
  });

  it("says so when the file holds no plugin, and saves nothing", async () => {
    const settings = await pick(fileOf("note.tid", "title: Note\n\nHi"));
    expect((await within(settings).findByRole("alert")).textContent).toBe("note.tid has no plugin in it.");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(saved.size).toBe(0);
  });

  const openFrame = () => {
    const frame = document.createElement("iframe");
    document.body.append(frame);
    return frame.contentDocument!;
  };

  const drop = (target: Document, files: File[]) => {
    const dataTransfer = { types: ["Files"], files, items: files.map(({ type }) => ({ kind: "file", type })) };
    fireEvent.dragOver(target.body, { dataTransfer });
    const event = createEvent.drop(target.body, { dataTransfer });
    act(() => void fireEvent(target.body, event));
    return event;
  };

  it.each(["web app", "wiki inside it"])("imports a file dropped on the %s", async (place) => {
    vi.stubEnv("MODE", "web");
    const wikiDocument = openFrame();
    const notice = vi.spyOn(toast, "info");
    render(<TiddlerImportDropzone wikiDocument={wikiDocument} />);
    const files = [fileOf("kanban.json", JSON.stringify(KANBAN)), fileOf("photo.png", "")];
    expect(drop(place === "web app" ? document : wikiDocument, files).defaultPrevented).toBe(true);
    const confirm = await screen.findByRole("alertdialog", { name: "Import 1 file?" });
    expect(saved.size).toBe(0);
    await userEvent.click(within(confirm).getByRole("button", { name: "Import" }));
    await waitFor(() => expect([...saved.keys()]).toEqual([KANBAN.title]));
    const review = expect.objectContaining({ action: expect.objectContaining({ label: "Review" }) });
    expect(notice).toHaveBeenCalledWith("Plugin imported", review);
  });

  it("leaves other dropped files to the wiki, but never lets the browser open them", async () => {
    vi.stubEnv("MODE", "web");
    const wikiDocument = openFrame();
    const seen = vi.fn();
    wikiDocument.body.addEventListener("drop", seen);
    render(<TiddlerImportDropzone wikiDocument={wikiDocument} />);
    expect(drop(wikiDocument, [fileOf("photo.png", "")]).defaultPrevented).toBe(true);
    expect(seen).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("leaves every file dropped on the plugin workshop to the workshop", async () => {
    vi.stubEnv("MODE", "web");
    const wikiDocument = openFrame();
    wikiDocument.body.className = "tiddly-workshop";
    const seen = vi.fn();
    wikiDocument.body.addEventListener("drop", seen);
    render(<TiddlerImportDropzone wikiDocument={wikiDocument} />);
    drop(wikiDocument, [fileOf("data.json", "{}")]);
    expect(seen).toHaveBeenCalledOnce();
    expect(screen.queryByText("Drop to import")).toBeNull();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
