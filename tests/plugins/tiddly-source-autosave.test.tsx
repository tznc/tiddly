import path from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { act, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import App from "../../src/App";
import { setCommandHandler, emitEvent } from "../setup";
import { openNote, TestWiki, type WikiOpenSession } from "../test-utils";

const TEXT = "!!.big Heading";

/** The plain source editor, which a heading with a class gets, holds typing back: what writes it, and that nothing is lost. */
describe("Words typed in a note's source", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const openSource = async () => {
    render(<App />);
    wiki = new TestWiki();
    const session = await wiki.open();
    const { iframeWin, iframeBody, user } = session;
    const { $tw } = iframeWin as Window & { $tw?: any };
    $tw.wiki.addTiddler({ title: "Note", text: TEXT, tags: "kept" });
    openNote(iframeWin, "Note");
    const card = () => iframeBody.querySelector<HTMLElement>('[data-tiddler-title="Note"]')!;
    const button = (name: string) => {
      const found = [...card().querySelectorAll("button")].find((element) => element.textContent === name);
      expect(found).toBeTruthy();
      return found!;
    };
    await waitFor(() => expect(button("Edit code")).toBeTruthy());
    await user.click(button("Edit code"));
    const area = await waitFor(() => card().querySelector("textarea")!);
    const stored = (title = "Note"): string | undefined => $tw.wiki.getTiddler(title)?.fields.text;
    let writes = 0;
    let last = TEXT;
    $tw.wiki.addEventListener("change", () => {
      if (stored() !== last) writes += 1;
      last = stored()!;
    });
    const type = (value: string) => fireEvent.input(area, { target: { value } });
    type(`${TEXT} typed`);
    expect(stored()).toBe(TEXT);
    return { ...session, $tw, area, button, card, stored, type, writes: () => writes };
  };

  const onDisk = () => {
    const file = path.join(wiki!.rootPath, "tiddlers", "Note.tid");
    return existsSync(file) ? readFileSync(file, "utf8") : "";
  };
  const pause = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  it("are written once for a burst of keys, after the pause", async () => {
    const { type, writes, stored, area } = await openSource();
    for (let key = 0; key < 30; key++) type(`${area.value}x`);
    await pause(100);
    expect(writes()).toBe(0);
    await waitFor(() => expect(writes()).toBe(1), { timeout: 3000 });
    await pause(1300);
    expect(writes()).toBe(1);
    expect(stored()).toBe(`${TEXT} typed${"x".repeat(30)}`);
    expect(area.isConnected).toBe(true);
    await waitFor(() => expect(onDisk()).toContain("typedx"), { timeout: 5000 });
  });

  it("are written within two seconds while the typing goes on", async () => {
    const { type, writes, area } = await openSource();
    for (let key = 0; key < 8; key++) {
      await pause(350);
      type(`${area.value}x`);
    }
    expect(writes()).toBeGreaterThanOrEqual(1);
  });

  type Session = Awaited<ReturnType<typeof openSource>>;
  const inWiki = (win: Window, name: string) => new (win as unknown as typeof window).Event(name, { cancelable: true });

  it.each<[string, (session: Session) => unknown]>([
    ["the focus leaves", ({ area }) => fireEvent.blur(area)],
    ["a press outside the text", ({ card }) => fireEvent.pointerDown(card())],
    ["a shortcut", ({ area }) => fireEvent.keyDown(area, { key: "p", ctrlKey: true })],
    ["a command that asks for it", ({ iframeWin }) => iframeWin.dispatchEvent(inWiki(iframeWin, "tiddly:save-now"))],
    ["a reload", ({ iframeWin }) => iframeWin.dispatchEvent(inWiki(iframeWin, "beforeunload"))],
    ["a page that goes", ({ iframeWin }) => iframeWin.dispatchEvent(inWiki(iframeWin, "pagehide"))],
    ["Done", ({ user, button }) => user.click(button("Done"))],
    ["Escape", ({ area }) => fireEvent.keyDown(area, { key: "Escape" })],
    ["the note closing", ({ $tw }) => $tw.wiki.addTiddler({ title: "$:/StoryList", list: [] })],
    ["another note opening", ({ iframeWin }) => openNote(iframeWin, "GettingStarted")],
  ])("are written on %s", async (_name, leave) => {
    const session = await openSource();
    await leave(session);
    await waitFor(() => expect(session.stored()).toBe(`${TEXT} typed`), { timeout: 500 });
    await waitFor(() => expect(onDisk()).toContain("Heading typed"), { timeout: 5000 });
  });

  it.each(["close", "reload"])("are on disk before the window's %s goes ahead", async (leave) => {
    const answers: string[] = [];
    setCommandHandler("leave_window", () => void answers.push(onDisk()));
    await openSource();
    await act(async () => emitEvent("leave-window", leave));
    await waitFor(() => expect(answers).toHaveLength(1), { timeout: 4000 });
    expect(answers[0]).toContain("Heading typed");
  });

  it("are saved before the wiki is left", async () => {
    const { iframeWin } = await openSource();
    const leaver = iframeWin as Window & { __TIDDLY_LEAVE_WIKI__?: (change: () => Promise<unknown>) => unknown };
    let found = "";
    await leaver.__TIDDLY_LEAVE_WIKI__!(async () => (found = onDisk()));
    expect(found).toContain("Heading typed");
  });

  const menu = async ({ card, user }: WikiOpenSession & { card: () => HTMLElement }, item: string) => {
    await user.click(within(card()).getByTitle("More actions"));
    await user.click(await within(card()).findByTitle(item));
  };

  it("go to the trash with a note that is deleted", async () => {
    const session = await openSource();
    await menu(session, "Move to trash");
    const { items } = JSON.parse(session.$tw.wiki.getTiddlerText("$:/TiddlyTrash"));
    expect(JSON.stringify(items)).toContain("Heading typed");
  });

  it("go with a note that gets a new title", async () => {
    const { card, user, stored } = await openSource();
    const title = card().querySelector<HTMLElement>(".tc-title")!;
    await user.click(title);
    await user.clear(title);
    await user.keyboard("Renamed{Enter}");
    await waitFor(() => expect(stored("Renamed")).toBe(`${TEXT} typed`));
    expect(stored()).toBeUndefined();
  });

  it.each([
    ["is rewritten", (tw: any) => tw.wiki.addTiddler({ title: "Note", text: "theirs" }), "theirs"],
    ["is deleted", (tw: any) => tw.wiki.deleteTiddler("Note"), undefined],
  ])("are kept in a copy when the note %s outside", async (_name, change, left) => {
    const { $tw, stored } = await openSource();
    change($tw);
    await waitFor(() => expect(stored("Note (unsaved copy)")).toBe(`${TEXT} typed`));
    await pause(1300);
    expect(stored()).toBe(left);
  });

  it("stay in the box, with the cursor, when something else of the note changes", async () => {
    const { $tw, area, stored } = await openSource();
    area.setSelectionRange(3, 3);
    $tw.wiki.addTiddler({ ...$tw.wiki.getTiddler("Note").fields, tags: "other" });
    await pause(100);
    expect(area.isConnected).toBe(true);
    expect([area.value, area.selectionStart]).toEqual([`${TEXT} typed`, 3]);
    await waitFor(() => expect(stored()).toBe(`${TEXT} typed`), { timeout: 3000 });
    expect($tw.wiki.getTiddler("Note").fields.tags).toEqual(["other"]);
  });

  it("are not written back over a text that a second box of the note saved", async () => {
    const { $tw, iframeBody, iframeWin, user, area, stored } = await openSource();
    fireEvent.blur(area);
    $tw.wiki.addTiddler({ title: "Host", text: '<$tiddly-editor tiddler="Note"/>' });
    openNote(iframeWin, "Host");
    const host = () => iframeBody.querySelector<HTMLElement>('[data-tiddler-title="Host"]')!;
    const edits = () => host()?.querySelectorAll<HTMLElement>(".tiddly-source-button") ?? [];
    await waitFor(() => expect(edits()).toHaveLength(2));
    await user.click(edits()[1]);
    const second = await waitFor(() => host().querySelector("textarea")!);
    expect(second.value).toBe(`${TEXT} typed`);
    fireEvent.input(second, { target: { value: `${TEXT} typed twice` } });
    fireEvent.blur(second);
    expect(stored()).toBe(`${TEXT} typed twice`);
    await pause(1300);
    expect(stored()).toBe(`${TEXT} typed twice`);
    expect(stored("Note (unsaved copy)")).toBeUndefined();
  });

  it("keep the cursor in the box when a text from outside replaces the note's", async () => {
    const { $tw, area, card, stored } = await openSource();
    area.focus();
    area.setSelectionRange(4, 4);
    act(() => $tw.wiki.addTiddler({ title: "Note", text: "!!.big From outside", tags: "kept" }));
    await waitFor(() => expect(card().querySelector("textarea")?.value).toBe("!!.big From outside"));
    const box = card().querySelector("textarea")!;
    expect(box.ownerDocument.activeElement === box).toBe(true);
    expect(box.selectionStart).toBe(4);
    expect(stored("Note (unsaved copy)")).toBe(`${TEXT} typed`);
  });
});
