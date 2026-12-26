import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { bridge } from "../src/wiki/bridge";
import { TestWiki } from "./test-utils";

type TwWindow = Window & {
  $tw?: {
    syncer?: { syncFromServer(): void; syncadaptor: { loadTiddler(...args: unknown[]): void } };
    wiki: {
      addTiddler(fields: Record<string, unknown>): void;
      getTiddlerText(title: string, fallback?: string): string;
      addEventListener(type: "change", listener: (changes: Record<string, unknown>) => void): void;
    };
  };
};

const ON_DISK = "MORNING ENTRY: three things I must not forget.";
const TYPED = "evening note";

const writeNotes = (wiki: TestWiki, titles: string[]) => {
  mkdirSync(wiki.tiddlersDir, { recursive: true });
  for (const title of ["GettingStarted", ...titles]) {
    writeFileSync(join(wiki.tiddlersDir, `${title}.tid`), `title: ${title}\n\n${title} text`);
  }
};

const holdReads = (except?: string) => {
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const getTiddler = bridge.tw_get_tiddler;
  const reads: string[] = [];
  vi.spyOn(bridge, "tw_get_tiddler").mockImplementation(async (title) => {
    reads.push(title);
    if (title !== except) await gate;
    return getTiddler(title);
  });
  return { reads, release };
};

const holdList = () => {
  let list = () => {};
  const listed = new Promise<void>((resolve) => (list = resolve));
  const getSkinny = bridge.tw_get_skinny_tiddlers;
  const skinny = vi.spyOn(bridge, "tw_get_skinny_tiddlers").mockImplementation(() => listed.then(getSkinny));
  return { skinny, list };
};

describe("notes that are still loading", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
    vi.restoreAllMocks();
  });

  it("shows a loading state, and keeps both texts when a note is written over one still on disk", async () => {
    const { skinny, list } = holdList();
    render(<App />);
    wiki = new TestWiki();
    mkdirSync(wiki.tiddlersDir, { recursive: true });
    writeFileSync(join(wiki.tiddlersDir, "GettingStarted.tid"), "title: GettingStarted\n\nHello");
    writeFileSync(join(wiki.tiddlersDir, "Day.tid"), `title: Day\n\n${ON_DISK}`);
    const loading = () => screen.queryAllByRole("status", { name: "Loading notes" });
    const filesWith = (text: string) =>
      readdirSync(wiki!.tiddlersDir).filter((name) =>
        readFileSync(join(wiki!.tiddlersDir, name), "utf8").includes(text),
      ).length;

    const opened = wiki.open();
    await waitFor(() => expect(skinny).toHaveBeenCalled(), { timeout: 10000 });
    const frame = screen.getByLabelText("TiddlyWiki") as HTMLIFrameElement;
    const win = frame.contentWindow as TwWindow;
    expect(loading()).toHaveLength(1);
    expect(frame.hasAttribute("inert")).toBe(true);
    win.$tw!.wiki.addTiddler({ title: "Day", text: TYPED });
    list();
    await opened;

    await waitFor(() => expect(loading()).toHaveLength(0));
    await waitFor(() => expect(filesWith(TYPED)).toBe(1), { timeout: 5000 });
    expect(filesWith(ON_DISK)).toBe(1);
    expect(win.$tw!.wiki.getTiddlerText("Day")).toBe(TYPED);
    await waitFor(() => expect(win.$tw!.wiki.getTiddlerText("Day (saved copy)")).toBe(ON_DISK), { timeout: 5000 });
    expect(wiki.listTidBasenames().filter((name) => name.includes("saved copy"))).toHaveLength(1);
  }, 30000);

  it("stores them in one pass, and reads none twice when a sync is asked for during the load", async () => {
    const titles = Array.from({ length: 40 }, (_, i) => `Note ${i}`);
    const { reads, release } = holdReads();
    const skinny = vi.spyOn(bridge, "tw_get_skinny_tiddlers");
    render(<App />);
    wiki = new TestWiki();
    writeNotes(wiki, titles);

    const opened = wiki.open();
    await waitFor(() => expect(reads).toContain("$:/DefaultTiddlers"));
    const win = (screen.getByLabelText("TiddlyWiki") as HTMLIFrameElement).contentWindow as TwWindow;
    const loads = vi.spyOn(win.$tw!.syncer!.syncadaptor, "loadTiddler");
    let noteChanges = 0;
    win.$tw!.wiki.addEventListener("change", (changes) => {
      if (titles.some((title) => title in changes)) noteChanges++;
    });
    win.$tw!.syncer!.syncFromServer();
    release();
    await opened;
    await waitFor(() => expect(skinny).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("status", { name: "Loading notes" })).toBeNull());

    expect(reads.filter((title) => titles.includes(title))).toHaveLength(titles.length);
    expect(loads).not.toHaveBeenCalled();
    expect(noteChanges).toBe(1);
  }, 30000);

  it("shows a note window its note before the other notes, and takes no input until all are here", async () => {
    const { release } = holdReads("Zed");
    const { list } = holdList();
    render(<App />);
    wiki = new TestWiki();
    writeNotes(wiki, ["Ana", "Zed"]);

    const opened = wiki.open();
    const frame = () => screen.getByLabelText("TiddlyWiki") as HTMLIFrameElement;
    const win = () => frame().contentWindow as TwWindow;
    await waitFor(() => expect(win().$tw?.syncer).toBeDefined(), { timeout: 10000 });
    (win().parent as Window).__TIDDLY_NOTE__ = "Zed";
    list();
    await waitFor(() => expect(win().$tw!.wiki.getTiddlerText("Zed")).toBe("Zed text"), { timeout: 10000 });
    const cover = () => screen.queryByRole("status", { name: "Loading notes" });
    await waitFor(() => expect(cover()?.classList.contains("inset-0")).toBe(false));
    expect(frame().hasAttribute("inert")).toBe(true);
    expect(win().$tw!.wiki.getTiddlerText("Ana", "")).toBe("");
    release();
    await opened;
    await waitFor(() => expect(cover()).toBeNull());
    expect(frame().hasAttribute("inert")).toBe(false);
    expect(win().$tw!.wiki.getTiddlerText("Ana")).toBe("Ana text");
  }, 30000);
});
