import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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

  it("opens Recent wikis with the keyboard in it, and gives the keyboard back on Escape", async () => {
    const { main, session } = await openWithSubwiki();
    const other = new TestWiki();
    const { id, displayName } = (await openDesktopPath(other.rootPath)).currentWiki!;
    await openDesktopPath(main);
    const recent = [
      { id: "main", displayName: "Main wiki", rootPath: main, platform: "desktop" },
      { id, displayName, rootPath: other.rootPath, platform: "desktop" },
    ];
    const openListFromTheWiki = async () => {
      act(() => session.iframe.focus());
      await act(async () => emitEvent("open-recent-wikis", recent));
      const list = await screen.findByRole("dialog", { name: "Recent wikis" });
      await waitFor(() => expect(document.activeElement).toBe(within(list).getByRole("button", { name: /Main wiki/ })));
    };
    const user = userEvent.setup();

    await openListFromTheWiki();
    await user.keyboard("{Control>}k{/Control}{Meta>}k{/Meta}");
    expect(session.iframeQueries.queryByRole("dialog")).toBeNull();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(session.iframe));

    const field = session.iframeDoc.body.appendChild(session.iframeDoc.createElement("input"));
    field.focus();
    await openListFromTheWiki();
    field.blur();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(session.iframeDoc.activeElement).toBe(field));

    await openListFromTheWiki();
    const focused = () => document.activeElement?.textContent;
    await user.keyboard("{End}");
    expect(focused()).toContain(other.rootPath);
    await user.keyboard("{Home}{ArrowUp}");
    expect(focused()).toContain("Main wiki");
    await user.tab();
    await user.tab();
    expect(focused()).toBe("Cancel");
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" }));
    await user.tab();
    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(getAppState().currentWiki.rootPath).toBe(other.rootPath), { timeout: 4000 });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  const editOrg = ({ iframeWin }: WikiOpenSession, typed: string, type = "text/x-org") => {
    const { $tw } = iframeWin as Window & { $tw?: any };
    const textAsSaved = "#+TITLE: Org\n#+DATE: [2026-01-01 Thu]\n* A";
    $tw.wiki.addTiddler(new $tw.Tiddler({ title: "Org", type, text: textAsSaved }));
    $tw.wiki.addTiddler(
      new $tw.Tiddler({ title: "Draft of 'Org'", "draft.of": "Org", type, text: textAsSaved + typed }),
    );
  };

  const question = (session: WikiOpenSession) => session.iframeQueries.findByRole("alertdialog");
  const answer = async (session: WikiOpenSession, name: string) => {
    await session.user.click(within(await question(session)).getByRole("button", { name }));
    await waitFor(() => expect(session.iframeQueries.queryByRole("alertdialog")).toBeNull());
  };
  const unloadHeldAfterSaves = async ({ iframeWin }: WikiOpenSession) => {
    const { $tw } = iframeWin as Window & { $tw?: any };
    await waitFor(() => expect($tw.syncer.isDirty()).toBe(false), { timeout: 4000 });
    const event = new (iframeWin as unknown as typeof window).Event("beforeunload", { cancelable: true });
    iframeWin.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it("take back Close anyway once they are saved after all", async () => {
    const { session } = await openWithSubwiki();
    const put = vi
      .spyOn(session.iframeWin.__TW_TAURI_BRIDGE__!, "tw_put_tiddler")
      .mockRejectedValue(new Error("disk full"));
    setCommandHandler("stay_in_window", () => {});
    addNote(session);
    await act(async () => emitEvent("leave-window", "close"));
    await screen.findByRole("button", { name: "Close anyway" }, { timeout: 4000 });
    put.mockRestore();
    const source = session.iframeWin as unknown as Window;
    act(() => void window.dispatchEvent(new MessageEvent("message", { source, data: { type: "tiddly:all-saved" } })));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Close anyway" })).toBeNull());
  });

  it("asks before a close or reload drops typed Org source", async () => {
    const { session } = await openWithSubwiki();
    const answers: string[] = [];
    setCommandHandler("leave_window", (args) => void answers.push(`leave ${args?.asked}`));
    setCommandHandler("stay_in_window", () => void answers.push("stay"));

    editOrg(session, "\ntyped");
    expect(await unloadHeldAfterSaves(session)).toBe(true);
    await act(async () => emitEvent("leave-window", "close"));
    expect((await question(session)).textContent).toContain("Org");
    expect(answers.splice(0)).toEqual(["stay"]);
    await answer(session, "Cancel");
    expect(answers).toEqual([]);
    expect(screen.queryByText(/AbortError|The wiki stays open/)).toBeNull();

    await act(async () => emitEvent("leave-window", "reload"));
    await answer(session, "Close anyway");
    await waitFor(() => expect(answers).toEqual(["stay", "leave reload"]), { timeout: 4000 });
    expect(await unloadHeldAfterSaves(session)).toBe(false);
  });

  it("asks before a wiki switch drops typed Org source", async () => {
    const { id, session, switchToAlpha } = await openWithSubwiki();
    editOrg(session, "\ntyped");
    await switchToAlpha();
    await answer(session, "Cancel");
    expect((await subwikiList()).activeSubwikiId ?? null).toBe(null);
    expect(session.iframeQueries.queryByText(/AbortError|The wiki stays open/)).toBeNull();
    await switchToAlpha();
    await answer(session, "Close anyway");
    await waitFor(async () => expect((await subwikiList()).activeSubwikiId).toBe(id));
  });

  it("asks before a plugin change reloads the wiki and drops typed Org source", async () => {
    const { session } = await openWithSubwiki();
    const frame = () => screen.getByLabelText("TiddlyWiki");
    const toggleCalendar = async () => {
      await act(async () => emitEvent("open-settings", null));
      await session.user.click(await screen.findByRole("switch", { name: "Calendar" }));
      await question(session);
      expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull();
    };
    editOrg(session, "\ntyped");

    await toggleCalendar();
    await answer(session, "Cancel");
    expect(frame()).toBe(session.iframe);

    await act(async () =>
      emitEvent("plugin-tool-request", {
        id: 1,
        name: "plugin_disable",
        arguments: { plugin: "$:/plugins/user/x" },
      }),
    );
    await answer(session, "Cancel");
    expect(frame()).toBe(session.iframe);

    await toggleCalendar();
    await answer(session, "Close anyway");
    await waitFor(() => expect(frame()).not.toBe(session.iframe), { timeout: 4000 });
  });

  it("closes the Recent wikis list so the question can be answered", async () => {
    const { main, session } = await openWithSubwiki();
    const other = new TestWiki();
    const { id, displayName } = (await openDesktopPath(other.rootPath)).currentWiki!;
    await openDesktopPath(main);
    setCommandHandler("stay_in_window", () => {});
    const recent = [{ id, displayName, rootPath: other.rootPath, platform: "desktop" }];
    const openList = () => act(async () => emitEvent("open-recent-wikis", recent));
    editOrg(session, "\ntyped");

    await openList();
    await session.user.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: new RegExp(displayName),
      }),
    );
    await question(session);
    expect(screen.queryByRole("dialog")).toBeNull();
    await answer(session, "Cancel");
    expect(getAppState().currentWiki.rootPath).toBe(main);

    await openList();
    await act(async () => emitEvent("leave-window", "close"));
    await question(session);
    expect(screen.queryByRole("dialog")).toBeNull();
    await answer(session, "Cancel");
  });

  it("does not ask about an unchanged draft, another type or a note window", async () => {
    const { session } = await openWithSubwiki();
    const answers: string[] = [];
    setCommandHandler("leave_window", (args) => void answers.push(`leave ${args?.asked}`));
    setCommandHandler("open_note_window", () => void answers.push("note window"));
    editOrg(session, "");
    expect(await unloadHeldAfterSaves(session)).toBe(false);
    editOrg(session, "typed", "text/x-markdown");
    expect(await unloadHeldAfterSaves(session)).toBe(false);
    await act(async () => emitEvent("leave-window", "close"));
    await waitFor(() => expect(answers.splice(0)).toEqual(["leave close"]), { timeout: 4000 });

    editOrg(session, "\ntyped");
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: session.iframeWin as unknown as Window,
          data: { type: "tiddly:open-note-window", title: "Org" },
        }),
      );
    });
    await waitFor(() => expect(answers).toEqual(["note window"]), { timeout: 4000 });
    expect(session.iframeQueries.queryByRole("alertdialog")).toBeNull();
  });
});
