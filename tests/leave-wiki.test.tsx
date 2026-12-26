import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import App from "../src/App";
import { openDesktopPath, subwikiAdd, subwikiList } from "../src/lib/api";
import { emitEvent, setCommandHandler } from "./setup";
import { getAppState, TestWiki, type WikiOpenSession } from "./test-utils";

const DEBOUNCE_IS_OVER_MS = 2500;

describe("changes made just before the wiki changes", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
    vi.restoreAllMocks();
  });

  const noteIn = (root: string) => path.join(root, "tiddlers", "Late.tid");

  const addNote = ({ iframeWin }: WikiOpenSession, text = "late") => {
    const { $tw } = iframeWin as Window & { $tw?: any };
    $tw.wiki.addTiddler(new $tw.Tiddler({ title: "Late", text }));
  };

  const openWithSubwiki = async () => {
    render(<App />);
    wiki = new TestWiki();
    await openDesktopPath(wiki.rootPath);
    const alpha = path.join(wiki.rootPath, "alpha");
    const { id } = await subwikiAdd("Alpha", alpha);
    const session = await wiki.open();
    const switchToAlpha = async () => {
      await session.user.click(session.iframeBody.querySelector(".tb-title") as HTMLButtonElement);
      await session.user.click(await session.iframeQueries.findByRole("button", { name: "Alpha" }));
    };
    return { alpha, id, main: wiki.rootPath, session, switchToAlpha };
  };

  it("are saved in the old wiki before a sub wiki switch", async () => {
    const { alpha, id, main, session, switchToAlpha } = await openWithSubwiki();
    addNote(session, "first");
    await waitFor(() => expect(existsSync(noteIn(main))).toBe(true), { timeout: 4000 });
    addNote(session, "second");
    await switchToAlpha();
    await waitFor(async () => expect((await subwikiList()).activeSubwikiId).toBe(id));
    expect(readFileSync(noteIn(main), "utf8")).toContain("second");
    await new Promise((resolve) => setTimeout(resolve, DEBOUNCE_IS_OVER_MS));
    expect(existsSync(noteIn(alpha))).toBe(false);
  });

  it("never go to the new wiki when the reload after a switch does not happen", async () => {
    const { alpha, id, session, switchToAlpha } = await openWithSubwiki();
    const { $tw } = session.iframeWin as Window & { $tw?: any };
    $tw.wiki.addTiddler({ title: "Refresh", text: '<meta http-equiv="refresh" content="99999">' });
    $tw.wiki.addTiddler({ title: "$:/StoryList", list: ["Refresh"] });
    await switchToAlpha();
    await waitFor(async () => expect((await subwikiList()).activeSubwikiId).toBe(id));
    addNote(session, "typed after the switch");
    await new Promise((resolve) => setTimeout(resolve, DEBOUNCE_IS_OVER_MS));
    expect(existsSync(noteIn(alpha))).toBe(false);
  });

  it("keep the old wiki open when they cannot be saved", async () => {
    const { alpha, main, session, switchToAlpha } = await openWithSubwiki();
    const bridge = session.iframeWin.__TW_TAURI_BRIDGE__!;
    const put = vi.spyOn(bridge, "tw_put_tiddler").mockRejectedValue(new Error("disk full"));
    addNote(session);
    await switchToAlpha();
    expect(await session.iframeQueries.findByText(/disk full/, { selector: "[role=status] *" })).toBeTruthy();
    expect((await subwikiList()).activeSubwikiId ?? null).toBe(null);
    put.mockRestore();
    await switchToAlpha();
    await waitFor(() => expect(existsSync(noteIn(main))).toBe(true));
    expect(existsSync(noteIn(alpha))).toBe(false);
  });

  it("go away with a deleted sub wiki instead of moving to the main wiki", async () => {
    const { alpha, id, main, switchToAlpha } = await openWithSubwiki();
    await switchToAlpha();
    await waitFor(async () => expect((await subwikiList()).activeSubwikiId).toBe(id));
    const session = await wiki!.reload();
    const { iframeBody, iframeQueries, iframeWin, user } = session;
    iframeWin.postMessage({ type: "tiddly:window-focused" }, "*");
    addNote(session);
    await user.click(iframeBody.querySelector(".tb-title") as HTMLButtonElement);
    await user.click(await iframeQueries.findByRole("button", { name: "Delete subwiki…" }));
    await user.click(await iframeQueries.findByRole("button", { name: "Delete subwiki" }));
    await waitFor(() => expect(existsSync(alpha)).toBe(false), { timeout: 4000 });
    await new Promise((resolve) => setTimeout(resolve, DEBOUNCE_IS_OVER_MS));
    expect(existsSync(noteIn(main))).toBe(false);
    addNote(session, "typed after the delete");
    await new Promise((resolve) => setTimeout(resolve, DEBOUNCE_IS_OVER_MS));
    expect(existsSync(noteIn(main))).toBe(false);
  });

  it("are saved in the old wiki before File > Open changes the folder", async () => {
    const { main, session } = await openWithSubwiki();
    const other = new TestWiki();
    const bridge = session.iframeWin.__TW_TAURI_BRIDGE__!;
    const put = vi.spyOn(bridge, "tw_put_tiddler").mockRejectedValue(new Error("disk full"));
    addNote(session);
    await act(async () => emitEvent("open-folder", other.rootPath));
    await screen.findByText(/disk full/);
    expect(getAppState().currentWiki.rootPath).toBe(main);
    expect(screen.getByLabelText("TiddlyWiki")).toBe(session.iframe);

    put.mockRestore();
    await act(async () => emitEvent("open-folder", other.rootPath));
    await waitFor(() => expect(getAppState().currentWiki.rootPath).toBe(other.rootPath), { timeout: 4000 });
    expect(existsSync(noteIn(main))).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, DEBOUNCE_IS_OVER_MS));
    expect(existsSync(noteIn(other.rootPath))).toBe(false);
  });

  it("are saved before the window closes, or the user decides", async () => {
    Element.prototype.setPointerCapture = () => {};
    const { main, session } = await openWithSubwiki();
    const answers: string[] = [];
    setCommandHandler(
      "leave_window",
      (args) => void answers.push(`leave ${args?.asked}, saved ${existsSync(noteIn(main))}`),
    );
    setCommandHandler("stay_in_window", () => void answers.push("stay"));
    const bridge = session.iframeWin.__TW_TAURI_BRIDGE__!;
    const put = vi.spyOn(bridge, "tw_put_tiddler").mockRejectedValue(new Error("disk full"));
    addNote(session);
    await act(async () => emitEvent("leave-window", "close"));
    const closeAnyway = await screen.findByRole("button", { name: "Close anyway" });
    expect(closeAnyway.closest("[data-sonner-toast]")?.textContent).toContain("disk full");
    expect(answers).toEqual(["stay"]);
    await session.user.click(closeAnyway);
    expect(answers.splice(0)).toEqual(["stay", "leave close, saved false"]);

    put.mockRestore();
    await act(async () => emitEvent("leave-window", "reload"));
    await waitFor(() => expect(answers).toEqual(["leave reload, saved true"]), { timeout: 4000 });
  });

  it("are saved before a wiki from Go > Recent Wikis opens", async () => {
    const { main, session } = await openWithSubwiki();
    const other = new TestWiki();
    const { id, displayName } = (await openDesktopPath(other.rootPath)).currentWiki!;
    await openDesktopPath(main);
    addNote(session);
    await act(async () =>
      emitEvent("open-recent-wikis", [{ id, displayName, rootPath: other.rootPath, platform: "desktop" }]),
    );
    const list = await screen.findByRole("dialog");
    await session.user.click(within(list).getByRole("button", { name: new RegExp(displayName) }));
    await waitFor(() => expect(getAppState().currentWiki.rootPath).toBe(other.rootPath), { timeout: 4000 });
    expect(existsSync(noteIn(main))).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
