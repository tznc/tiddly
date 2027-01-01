import path from "node:path";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { act, render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import App from "../../src/App";
import { openDesktopPath } from "../../src/lib/api";
import { setCommandHandler, emitEvent } from "../setup";
import { openNote, TestWiki, type WikiOpenSession } from "../test-utils";

type Live = HTMLElement & { editor: { commands: { focus(at: string): boolean; insertContent(t: string): boolean } } };

/** Each way out of a note, taken right after typing, while the editor still holds the words back. */
describe("Words typed just before the note is left", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const typeInNote = async (text = "typed") => {
    render(<App />);
    wiki = new TestWiki();
    const session = await wiki.open();
    const { $tw } = session.iframeWin as Window & { $tw?: any };
    $tw.wiki.addTiddler({ title: "Note", text: "a" });
    openNote(session.iframeWin, "Note");
    const dom = await waitFor(() => {
      const found = session.iframeBody.querySelector<Live>('[data-tiddler-title="Note"] .ProseMirror');
      expect(found).toBeTruthy();
      return found!;
    });
    dom.editor.commands.focus("end");
    dom.editor.commands.insertContent(` ${text}`);
    const stored = (title = "Note"): string | undefined => $tw.wiki.getTiddler(title)?.fields.text;
    expect(stored()).toBe("a");
    return { ...session, $tw, dom, stored };
  };

  const onDisk = () => {
    const file = path.join(wiki!.rootPath, "tiddlers", "Note.tid");
    return existsSync(file) ? readFileSync(file, "utf8") : "";
  };

  it.each<[string, (session: WikiOpenSession & { $tw: any }) => unknown]>([
    ["closes", ({ $tw }) => $tw.wiki.addTiddler({ title: "$:/StoryList", list: [] })],
    ["gives way to another note", ({ iframeWin }) => openNote(iframeWin, "GettingStarted")],
  ])("are written when the note %s", async (_name, leave) => {
    const session = await typeInNote();
    leave(session);
    await waitFor(() => expect(session.dom.isConnected).toBe(false));
    expect(session.stored()).toBe("a typed");
    await waitFor(() => expect(onDisk()).toContain("a typed"), { timeout: 5000 });
  });

  const unloadAsInChromium = (iframeWin: Window) => {
    const tiddlyWiki = iframeWin.onbeforeunload!;
    iframeWin.onbeforeunload = null;
    const event = new (iframeWin as unknown as typeof window).Event("beforeunload", { cancelable: true });
    const asked = Boolean(tiddlyWiki.call(iframeWin, event as BeforeUnloadEvent));
    iframeWin.dispatchEvent(event);
    iframeWin.onbeforeunload = tiddlyWiki;
    return asked || event.defaultPrevented;
  };
  it.each(["close", "reload"])("are on disk before the window's %s goes ahead", async (leave) => {
    const answers: string[] = [];
    let frame: Window | undefined;
    setCommandHandler("leave_window", () => void answers.push(`${unloadAsInChromium(frame!)} ${onDisk()}`));
    frame = (await typeInNote()).iframeWin;
    await act(async () => emitEvent("leave-window", leave));
    await waitFor(() => expect(answers).toHaveLength(1), { timeout: 4000 });
    expect(answers[0]).toMatch(/^false [^]*a typed/);
  });

  const leavePage = (iframeWin: Window) =>
    iframeWin.dispatchEvent(new (iframeWin as unknown as typeof window).Event("pagehide"));
  const spyOnPuts = (iframeWin: Window) => vi.spyOn(iframeWin.__TW_TAURI_BRIDGE__!, "tw_put_tiddler");
  const sent = (puts: ReturnType<typeof spyOnPuts>) =>
    puts.mock.calls.filter(([title]) => title === "Note").map(([, fields]) => fields.text);

  const holdFirstSave = (iframeWin: Window) => {
    const bridge = iframeWin.__TW_TAURI_BRIDGE__!;
    const put = bridge.tw_put_tiddler.bind(bridge);
    const puts = spyOnPuts(iframeWin);
    let held = false;
    let fail = () => {};
    puts.mockImplementation(async (title, fields) => {
      if (title !== "Note" || held) return put(title, fields);
      held = true;
      return new Promise<never>((_resolve, reject) => (fail = () => reject(new Error("slow"))));
    });
    return { puts, fail: () => fail() };
  };

  it("are sent at once, and the browser asks to stay, when the page reloads in Chromium's order", async () => {
    const { iframeWin } = await typeInNote();
    const puts = spyOnPuts(iframeWin);
    expect(unloadAsInChromium(iframeWin)).toBe(true);
    expect(sent(puts)).toContain("a typed");
  });

  it("are sent at once when the page goes, even while another save is under way", async () => {
    const { iframeWin, dom } = await typeInNote();
    const { puts } = holdFirstSave(iframeWin);
    leavePage(iframeWin);
    dom.editor.commands.insertContent(" more");
    leavePage(iframeWin);
    expect(sent(puts)).toEqual(expect.arrayContaining(["a typed", "a typed more"]));
  });

  it("do not make the browser ask once they are saved", async () => {
    const { iframeWin, dom } = await typeInNote();
    const { $tw } = iframeWin as Window & { $tw?: any };
    dom.editor.commands.focus("end");
    iframeWin.dispatchEvent(new (iframeWin as unknown as typeof window).Event("tiddly:save-now"));
    await waitFor(() => expect($tw.syncer.isDirty()).toBe(false), { timeout: 5000 });
    expect(unloadAsInChromium(iframeWin)).toBe(false);
  });

  it("are saved while a change from outside keeps arriving", async () => {
    const { $tw } = await typeInNote();
    const added = vi.spyOn($tw.wiki, "addTiddler");
    for (let round = 0; round < 8; round++) {
      $tw.wiki.addTiddler({ title: "Note", text: `a\n\nround ${round}` });
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    const written = added.mock.calls.map(([tiddler]) => (tiddler as { fields?: { text: string } }).fields?.text);
    expect(written.some((text) => text?.includes("typed"))).toBe(true);
  });

  it("are kept in a copy when the note of an editor in another note is deleted", async () => {
    const { $tw, iframeWin, iframeBody, dom } = await typeInNote("first");
    $tw.wiki.addTiddler({ title: "Host", text: '<$tiddly-editor tiddler="Note"/>' });
    openNote(iframeWin, "Host");
    const inner = await waitFor(() => {
      const found = iframeBody.querySelector<Live>('[data-tiddler-title="Host"] .ProseMirror');
      expect(found?.textContent).toBe("a first");
      return found!;
    });
    await waitFor(() => expect(dom.isConnected).toBe(false));
    await waitFor(() => expect(inner.textContent).toBe("a first"));
    inner.editor.commands.focus("end");
    inner.editor.commands.insertContent(" typed");
    $tw.wiki.deleteTiddler("Note");
    await waitFor(() => expect($tw.wiki.getTiddler("Note (unsaved copy)")?.fields.text).toBe("a first typed"), {
      timeout: 5000,
    });
    expect(inner.isConnected).toBe(true);
    expect($tw.wiki.getTiddler("Note")).toBeUndefined();
  });

  type Leaver = Window & { __TIDDLY_LEAVE_WIKI__?: (change: () => Promise<unknown>) => Promise<unknown> };
  const inOtherWiki = async (other: TestWiki) => {
    mkdirSync(other.tiddlersDir, { recursive: true });
    writeFileSync(path.join(other.tiddlersDir, "Note.tid"), "title: Note\n\nof the other wiki");
  };
  const otherNote = (other: TestWiki) => readFileSync(path.join(other.tiddlersDir, "Note.tid"), "utf8");
  const settle = () => new Promise((resolve) => setTimeout(resolve, 2500));

  it.each(["succeeds", "fails after Rust switched"])(
    "never reach another wiki when a switch %s while someone types",
    async (outcome) => {
      const other = new TestWiki();
      await inOtherWiki(other);
      const { $tw, iframeWin, dom } = await typeInNote();
      const reload = vi.spyOn($tw, "reloadWiki").mockReturnValue(undefined);
      await (iframeWin as Leaver).__TIDDLY_LEAVE_WIKI__!(async () => {
        await openDesktopPath(other.rootPath);
        dom.editor.commands.insertContent(" during");
        await new Promise((resolve) => setTimeout(resolve, 300));
        if (outcome !== "succeeds") throw new Error("failed");
      }).catch(() => {});
      unloadAsInChromium(iframeWin);
      leavePage(iframeWin);
      $tw.wiki.addTiddler({ title: "Note", text: "from the old frame" });
      await settle();
      expect(otherNote(other)).toContain("of the other wiki");
      expect(reload).toHaveBeenCalledOnce();
    },
  );

  it.each(["the same wiki opens again", "the switch fails"])("are still saved when %s", async (outcome) => {
    const { $tw, iframeWin, dom } = await typeInNote();
    const reload = vi.spyOn($tw, "reloadWiki");
    await (iframeWin as Leaver).__TIDDLY_LEAVE_WIKI__!(async () => {
      if (outcome === "the switch fails") throw new Error("failed");
      await openDesktopPath(wiki!.rootPath);
    }).catch(() => {});
    dom.editor.commands.insertContent(" after");
    leavePage(iframeWin);
    await waitFor(() => expect(onDisk()).toContain("after"), { timeout: 5000 });
    expect(reload).not.toHaveBeenCalled();
  });

  it("are not saved a second time by the syncer when the user stays on the page", async () => {
    const { iframeWin } = await typeInNote();
    const puts = spyOnPuts(iframeWin);
    unloadAsInChromium(iframeWin);
    await settle();
    expect(sent(puts)).toEqual(["a typed"]);
  });

  it("are never followed on disk by an older text whose save failed late", async () => {
    const { iframeWin, dom } = await typeInNote();
    const { puts, fail } = holdFirstSave(iframeWin);
    leavePage(iframeWin);
    dom.editor.commands.insertContent(" more");
    leavePage(iframeWin);
    await waitFor(() => expect(onDisk()).toContain("a typed more"));
    fail();
    await settle();
    await (iframeWin as Window & { $tw?: any }).$tw.syncer.syncadaptor.flush();
    expect(sent(puts).at(-1)).toBe("a typed more");
    expect(onDisk()).toContain("a typed more");
  });

  it("go to the trash with a note that is deleted", async () => {
    const { iframeBody, user, $tw } = await typeInNote();
    const note = within(iframeBody.querySelector<HTMLElement>('[data-tiddler-title="Note"]')!);
    await user.click(note.getByTitle("More actions"));
    await user.click(await note.findByTitle("Move to trash"));
    expect(JSON.stringify(JSON.parse($tw.wiki.getTiddlerText("$:/TiddlyTrash")).items)).toContain("a typed");
  });

  it("go with a note that gets a new title", async () => {
    const { iframeBody, user, stored } = await typeInNote();
    const title = iframeBody.querySelector<HTMLElement>('[data-tiddler-title="Note"] .tc-title')!;
    await user.click(title);
    await user.clear(title);
    await user.keyboard("Renamed{Enter}");
    await waitFor(() => expect(stored("Renamed")).toBe("a typed"));
    expect(stored()).toBeUndefined();
  });

  it("merge with a change from outside that arrives in the pause", async () => {
    const { $tw, stored } = await typeInNote();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(stored()).toBe("a");
    $tw.wiki.addTiddler({ title: "Note", text: "a\n\ntheirs" });
    await waitFor(() => expect(stored()).toBe("a typed\n\ntheirs"), { timeout: 4000 });
  });

  it.each([
    ["the rich editor cannot show", { text: "<$link/>" }],
    ["changes the type", { text: "theirs", type: "text/x-markdown" }],
  ])("are kept in a copy when a change from outside %s", async (_name, change) => {
    const { $tw, dom, stored } = await typeInNote();
    $tw.wiki.addTiddler({ title: "Note", ...change });
    await waitFor(() => expect(dom.isConnected).toBe(false));
    expect(stored("Note (unsaved copy)")).toBe("a typed");
    expect(stored()).toBe(change.text);
  });
});
