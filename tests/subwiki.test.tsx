import { existsSync } from "node:fs";
import path from "node:path";
import { render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import App from "../src/App";
import {
  openDesktopPath,
  subwikiAdd,
  subwikiDelete,
  subwikiList,
  subwikiSwitch,
  twGetTiddler,
  twPutTiddler,
} from "../src/lib/api";
import { TestWiki } from "./test-utils";

describe("subwiki", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("switches between main and subwiki from the wiki selector", async () => {
    render(<App />);
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);

    await twPutTiddler("$:/DefaultTiddlers", { list: "[[MainLanding]]" });
    await twPutTiddler("MainLanding", { text: "MAIN_VISIBLE_UNIQUE" });

    const added = await subwikiAdd("Alpha", path.join(wiki.rootPath, "subwiki-alpha"));
    await subwikiSwitch(added.id);
    await twPutTiddler("$:/DefaultTiddlers", { list: "[[SubLanding]]" });
    await twPutTiddler("SubLanding", { text: "SUB_VISIBLE_UNIQUE" });
    await subwikiSwitch(null);

    const { iframeBody, iframeQueries, iframeWin, user } = await wiki.open();
    await waitFor(async () => {
      const fields = await iframeWin.__TW_TAURI_BRIDGE__!.tw_get_tiddler("MainLanding");
      expect(fields.text).toContain("MAIN_VISIBLE_UNIQUE");
    });

    const menuButton = iframeBody.querySelector(".tb-title") as HTMLButtonElement;
    expect(menuButton).toBeTruthy();
    const chevron = () => menuButton.querySelector("svg.tb-title-chevron") as SVGElement;
    expect(menuButton.getAttribute("aria-expanded")).toBe("false");
    expect(chevron().getAttribute("class")).not.toContain("rotate-180");
    await user.click(menuButton);
    expect(menuButton.getAttribute("aria-expanded")).toBe("true");
    expect(chevron().getAttribute("class")).toContain("rotate-180");
    const menuItems = Array.from(iframeBody.querySelectorAll(".river-menu-item")) as HTMLButtonElement[];
    expect(menuItems[0]?.classList.contains("river-menu-item-subwiki")).toBe(false);
    const alphaItem = menuItems.find((entry) => entry.textContent?.includes("Alpha"));
    expect(alphaItem?.classList.contains("river-menu-item-subwiki")).toBe(true);
    await user.click(await iframeQueries.findByRole("button", { name: "Alpha" }));

    await waitFor(async () => {
      const list = await subwikiList();
      expect(list.activeSubwikiId).toBe(added.id);
      const sub = await iframeWin.__TW_TAURI_BRIDGE__!.tw_get_tiddler("SubLanding");
      expect(sub.text).toContain("SUB_VISIBLE_UNIQUE");
    });

    await user.click(menuButton);
    const mainButton = (iframeBody.querySelectorAll(".river-menu-item")[0] as HTMLButtonElement) ?? null;
    expect(mainButton).toBeTruthy();
    await user.click(mainButton!);

    await waitFor(async () => {
      const list = await subwikiList();
      expect(list.activeSubwikiId ?? null).toBe(null);
      const main = await iframeWin.__TW_TAURI_BRIDGE__!.tw_get_tiddler("MainLanding");
      expect(main.text).toContain("MAIN_VISIBLE_UNIQUE");
    });
  });

  it("only closes the menu when the open wiki is picked", async () => {
    render(<App />);
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    const added = await subwikiAdd("Alpha", path.join(wiki.rootPath, "subwiki-alpha"));

    const pickOpenWiki = async ({
      iframeBody,
      iframeQueries,
      iframeWin,
      user,
    }: Awaited<ReturnType<TestWiki["open"]>>) => {
      const page = iframeWin as unknown as { $tw: { reloadWiki: () => void } };
      const reload = vi.spyOn(page.$tw, "reloadWiki").mockImplementation(() => {});
      const bridge = iframeWin.__TW_TAURI_BRIDGE__!;
      const switched = vi.spyOn(bridge, "subwiki_switch");
      await user.click(iframeBody.querySelector(".tb-title") as HTMLButtonElement);
      await waitFor(() => expect(iframeBody.querySelector(".river-menu-item-subwiki")).toBeTruthy());
      await user.click(iframeBody.querySelector(".river-menu-item.is-active") as HTMLButtonElement);
      expect(iframeQueries.queryByRole("menu", { name: "Wiki selector" })).toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(switched).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();
      switched.mockRestore();
    };

    await pickOpenWiki(await wiki.open());
    await subwikiSwitch(added.id);
    const reloaded = await wiki.reload();
    await waitFor(() => expect(reloaded.iframeBody.querySelector(".tb-title")?.textContent).toBe("Alpha"));
    await pickOpenWiki(reloaded);
  });

  it("separates the wiki list from the actions in the wiki selector", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeQueries, user } = await wiki.open();

    await user.click(iframeBody.querySelector(".tb-title") as HTMLButtonElement);
    const menu = await iframeQueries.findByRole("menu", { name: "Wiki selector" });
    const children = Array.from(menu.children) as Element[];
    const separator = children.findIndex((el) => el.getAttribute("role") === "separator");
    const newSubwiki = children.indexOf(await iframeQueries.findByRole("button", { name: "New sub-wiki…" }));
    expect(separator).toBe(1);
    expect(newSubwiki).toBeGreaterThan(separator);
    expect(iframeQueries.queryByRole("button", { name: "Create sub wiki…" })).toBeNull();
  });

  it("lists the browser's wikis and offers New wiki… when the web shell sends them", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeQueries, iframeWin, user } = await wiki.open();
    const menuButton = iframeBody.querySelector(".tb-title") as HTMLButtonElement;

    await user.click(menuButton);
    expect(iframeQueries.queryByRole("button", { name: "New wiki…" })).toBeNull();
    await user.click(menuButton);

    const local = "local-6f1c2a8e-9b3d-4c5e-8f7a-1b2c3d4e5f60";
    iframeWin.postMessage(
      {
        type: "tiddly:wiki-list",
        activeId: "unsaved",
        wikis: [
          { id: "unsaved", name: "Unsaved wiki" },
          { id: local, name: "Recipes" },
        ],
      },
      "*",
    );
    const fromShell = (type: string) =>
      new Promise<unknown>((resolve) => {
        const onMessage = (event: MessageEvent) => {
          if (event.data?.type !== type) return;
          window.removeEventListener("message", onMessage);
          resolve(event.data);
        };
        window.addEventListener("message", onMessage);
      });

    const tw = (iframeWin as unknown as { $tw: { wiki: { addTiddler(fields: object): void } } }).$tw;
    const renamed = fromShell("tiddly:wiki-title");
    tw.wiki.addTiddler({ title: "$:/SiteTitle", text: "Garden" });
    await expect(renamed).resolves.toEqual({ type: "tiddly:wiki-title", title: "Garden" });

    await user.click(menuButton);
    const recipes = await iframeQueries.findByRole("button", { name: "Recipes" });
    const opened = fromShell("tiddly:open-wiki");
    await user.click(recipes);
    await expect(opened).resolves.toEqual({ type: "tiddly:open-wiki", id: local });

    await user.click(menuButton);
    const menu = await iframeQueries.findByRole("menu", { name: "Wiki selector" });
    const children = Array.from(menu.children) as Element[];
    const separator = children.findIndex((el) => el.getAttribute("role") === "separator");
    const newWiki = await iframeQueries.findByRole("button", { name: "New wiki…" });
    expect(children.indexOf(newWiki)).toBe(separator + 1);
    const asked = fromShell("tiddly:new-wiki");
    await user.click(newWiki);
    await expect(asked).resolves.toEqual({ type: "tiddly:new-wiki" });

    await user.click(menuButton);
    const remove = fromShell("tiddly:delete-wiki");
    await user.click(await iframeQueries.findByRole("button", { name: "Delete wiki…" }));
    await expect(remove).resolves.toEqual({ type: "tiddly:delete-wiki" });

    const wikis = [
      { id: local, name: "Recipes" },
      { id: "6f1c2a8e", name: "Garden", account: true },
      { id: "7a1c2a8e", name: "Trips", account: true },
    ];
    iframeWin.postMessage({ type: "tiddly:wiki-list", activeId: "6f1c2a8e", wikis }, "*");
    await user.click(menuButton);
    await iframeQueries.findByRole("button", { name: "New wiki…" });
    await waitFor(() => expect(iframeQueries.queryByRole("button", { name: "Delete wiki…" })).toBeNull());
    const openedTrips = fromShell("tiddly:open-wiki");
    await user.click(await iframeQueries.findByRole("button", { name: "Trips" }));
    await expect(openedTrips).resolves.toEqual({ type: "tiddly:open-wiki", id: "7a1c2a8e" });
  });

  it("shows where a browser wiki is saved, and the save button, at the end of the top bar", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeQueries, iframeWin, user } = await wiki.open();
    expect(iframeQueries.queryByRole("button", { name: "Save to account" })).toBeNull();

    const state = { status: "Saved in this browser", action: "Save to account" };
    iframeWin.postMessage({ type: "tiddly:save-state", state }, "*");
    const save = await iframeQueries.findByRole("button", { name: "Save to account" });
    expect(iframeBody.querySelector("header.tb > .tb-end > .tb-save")?.textContent).toBe(
      "Saved in this browserSave to account",
    );

    const opened = new Promise<unknown>((resolve) => {
      const onMessage = (event: MessageEvent) => {
        if (event.data?.type !== "tiddly:open-sync") return;
        window.removeEventListener("message", onMessage);
        resolve(event.data);
      };
      window.addEventListener("message", onMessage);
    });
    await user.click(save);
    await expect(opened).resolves.toEqual({ type: "tiddly:open-sync" });

    iframeWin.postMessage({ type: "tiddly:save-state", state: null }, "*");
    await waitFor(() => expect(iframeQueries.queryByRole("button", { name: "Save to account" })).toBeNull());
  });

  it("shows the sync status of an account wiki, which opens the sync panel", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeQueries, iframeWin, user } = await wiki.open();
    iframeWin.postMessage({ type: "tiddly:save-state", state: { status: "Synced", icon: "synced" } }, "*");
    const button = await iframeQueries.findByRole("button", { name: "Sync: Synced" });
    expect(button.textContent).toBe("Synced");
    expect(iframeBody.querySelector(".tb-save")).toBeNull();

    const opened = vi.fn();
    const onMessage = (event: MessageEvent) => event.data?.type === "tiddly:open-sync" && opened();
    window.addEventListener("message", onMessage);
    await user.click(button);
    await waitFor(() => expect(opened).toHaveBeenCalledOnce());
    window.removeEventListener("message", onMessage);
  });

  it("renames the open wiki, main or subwiki, and keeps its folder", async () => {
    render(<App />);
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    const added = await subwikiAdd("Alpha", path.join(wiki.rootPath, "subwiki-alpha"));
    const told: unknown[] = [];
    const onMessage = ({ data }: MessageEvent) => data?.type === "tiddly:wiki-renamed" && told.push(data.name);
    window.addEventListener("message", onMessage);

    const rename = async ({ iframeBody, iframeQueries, user }: Awaited<ReturnType<TestWiki["open"]>>, to: string) => {
      const heading = iframeBody.querySelector(".tb-title") as HTMLButtonElement;
      await user.click(heading);
      await user.click(await iframeQueries.findByRole("button", { name: "Rename wiki…" }));
      const dialog = within(await iframeQueries.findByRole("dialog", { name: "Rename wiki" }));
      const name = dialog.getByLabelText<HTMLInputElement>("Name");
      expect(name.value).toBe(heading.textContent);
      await user.clear(name);
      expect(dialog.getByRole<HTMLButtonElement>("button", { name: "Rename" }).disabled).toBe(true);
      await user.type(name, `  ${to} {Enter}`);
      await waitFor(() => expect(heading.textContent).toBe(to));
      expect(iframeQueries.queryByRole("dialog", { name: "Rename wiki" })).toBeNull();
    };

    await rename(await wiki.open(), "Garden");
    await waitFor(async () => expect((await twGetTiddler("$:/SiteTitle")).text).toBe("Garden"));

    await subwikiSwitch(added.id);
    const reloaded = await wiki.reload();
    await waitFor(() => expect(reloaded.iframeBody.querySelector(".tb-title")?.textContent).toBe("Alpha"));
    await rename(reloaded, "Beta");
    expect((await subwikiList()).subwikis).toMatchObject([{ id: added.id, name: "Beta", path: added.path }]);
    expect(existsSync(path.join(wiki.rootPath, added.path))).toBe(true);

    await waitFor(() => expect(told).toEqual(["Garden", "Beta"]));
    window.removeEventListener("message", onMessage);
  });

  it("creates subwiki from UI and updates configure/delete lifecycle on disk", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeQueries, user } = await wiki.open();

    const menuButton = iframeBody.querySelector(".tb-title") as HTMLButtonElement;
    expect(menuButton).toBeTruthy();
    await user.click(menuButton);
    await user.click(await iframeQueries.findByRole("button", { name: "New sub-wiki…" }));

    const nameInput = await iframeQueries.findByPlaceholderText("Subwiki name");
    await user.type(nameInput, "Focus");
    await user.click(await iframeQueries.findByRole("button", { name: "Create" }));

    await waitFor(async () => {
      const list = await subwikiList();
      expect(list.subwikis.some((entry) => entry.name === "Focus")).toBe(true);
    });

    const created = (await subwikiList()).subwikis.find((entry) => entry.name === "Focus");
    expect(created).toBeTruthy();
    const beforeRenameDir = path.join(wiki.rootPath, created!.path);
    expect(existsSync(beforeRenameDir)).toBe(true);

    await subwikiSwitch(created!.id);
    await waitFor(async () => {
      const list = await subwikiList();
      expect(list.activeSubwikiId).toBe(created!.id);
    });

    wiki.disposeWikiShellIframe();
    let reopened = await wiki.open();
    await reopened.user.click(reopened.iframeBody.querySelector(".tb-title") as HTMLButtonElement);
    await reopened.user.click(await reopened.iframeQueries.findByRole("button", { name: "Focus" }));
    await waitFor(async () => {
      const list = await subwikiList();
      expect(list.activeSubwikiId).toBe(created!.id);
    });

    reopened = await wiki.reload();
    await reopened.user.click(reopened.iframeBody.querySelector(".tb-title") as HTMLButtonElement);
    await reopened.user.click(await reopened.iframeQueries.findByRole("button", { name: "Configure subwiki…" }));

    const dialogNameInput = await reopened.iframeQueries.findByLabelText("Name");
    const dialogPathInput = await reopened.iframeQueries.findByLabelText("Directory path");
    await reopened.user.clear(dialogNameInput);
    await reopened.user.type(dialogNameInput, "Deep Focus");
    await reopened.user.clear(dialogPathInput);
    await reopened.user.type(dialogPathInput, path.join(wiki.rootPath, "areas", "deep-focus"));
    await reopened.user.click(await reopened.iframeQueries.findByRole("button", { name: "Save" }));

    await waitFor(async () => {
      const list = await subwikiList();
      expect(list.subwikis.some((entry) => entry.name === "Deep Focus")).toBe(true);
    });

    const renamed = (await subwikiList()).subwikis.find((entry) => entry.name === "Deep Focus");
    expect(renamed).toBeTruthy();
    expect(existsSync(beforeRenameDir)).toBe(false);
    expect(existsSync(path.join(wiki.rootPath, renamed!.path))).toBe(true);
    const deletedDir = path.join(wiki.rootPath, renamed!.path);

    await subwikiDelete(renamed!.id);

    await waitFor(async () => {
      const list = await subwikiList();
      expect(list.subwikis.some((entry) => entry.id === renamed!.id)).toBe(false);
      expect(list.activeSubwikiId ?? null).toBe(null);
    });
    expect(existsSync(deletedDir)).toBe(false);
  });

  it("deletes the active subwiki after the dialog is confirmed", async () => {
    render(<App />);
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    const added = await subwikiAdd("Alpha", path.join(wiki.rootPath, "subwiki-alpha"));
    const main = await wiki.open();
    await main.user.click(main.iframeBody.querySelector(".tb-title") as HTMLButtonElement);
    await main.user.click(await main.iframeQueries.findByRole("button", { name: "Alpha" }));
    await waitFor(async () => expect((await subwikiList()).activeSubwikiId).toBe(added.id));

    const { iframeBody, iframeQueries, iframeWin, user } = await wiki.reload();
    const confirmOnMacOs = () => false;
    iframeWin.confirm = confirmOnMacOs;
    const menuButton = iframeBody.querySelector(".tb-title") as HTMLButtonElement;
    await waitFor(() => expect(menuButton.textContent).toBe("Alpha"));
    const ask = async () => {
      await user.click(menuButton);
      await user.click(await iframeQueries.findByRole("button", { name: "Delete subwiki…" }));
      return within(await iframeQueries.findByRole("alertdialog", { name: "Delete the subwiki “Alpha”?" }));
    };

    await user.click((await ask()).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(iframeQueries.queryByRole("alertdialog")).toBeNull());
    await waitFor(() => expect(iframeBody.ownerDocument.activeElement).toBe(menuButton));
    expect((await subwikiList()).activeSubwikiId).toBe(added.id);

    await user.click((await ask()).getByRole("button", { name: "Delete subwiki" }));
    await waitFor(async () => expect((await subwikiList()).subwikis).toEqual([]));
    expect(existsSync(path.join(wiki.rootPath, added.path))).toBe(false);
  });
});
