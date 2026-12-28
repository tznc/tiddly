import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { bridge } from "../src/wiki/bridge";
import { TestWiki } from "./test-utils";

type TwWindow = Window & {
  $tw?: {
    syncer?: { syncFromServer(): void };
    wiki: { addTiddler(fields: Record<string, unknown>): void; getTiddlerText(title: string): string };
  };
};

const ON_DISK = "MORNING ENTRY: three things I must not forget.";
const TYPED = "evening note";

describe("notes that are still loading", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
    vi.restoreAllMocks();
  });

  it("shows a loading state, and keeps both texts when a note is written over one still on disk", async () => {
    const releases: (() => void)[] = [];
    const gatePerSync = [0, 1].map(() => new Promise<void>((resolve) => releases.push(resolve)));
    const getTiddler = bridge.tw_get_tiddler;
    const reads: string[] = [];
    const dayReads = () => reads.filter((title) => title === "Day").length;
    vi.spyOn(bridge, "tw_get_tiddler").mockImplementation(async (title) => {
      reads.push(title);
      await gatePerSync[reads.filter((read) => read === title).length - 1];
      return getTiddler(title);
    });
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
    await waitFor(() => expect(dayReads()).toBe(1));
    const frame = screen.getByLabelText("TiddlyWiki") as HTMLIFrameElement;
    const win = frame.contentWindow as TwWindow;
    expect(loading()).toHaveLength(1);
    const syncAsOnWindowFocus = () => win.$tw!.syncer!.syncFromServer();
    syncAsOnWindowFocus();
    releases[0]();
    await waitFor(() => expect(dayReads()).toBe(2));
    const severalCoverChecks = 300;
    await new Promise((resolve) => setTimeout(resolve, severalCoverChecks));
    expect(loading()).toHaveLength(1);
    expect(frame.hasAttribute("inert")).toBe(true);
    win.$tw!.wiki.addTiddler({ title: "Day", text: TYPED });
    releases[1]();
    await opened;

    await waitFor(() => expect(loading()).toHaveLength(0));
    await waitFor(() => expect(filesWith(TYPED)).toBe(1), { timeout: 5000 });
    expect(filesWith(ON_DISK)).toBe(1);
    expect(win.$tw!.wiki.getTiddlerText("Day")).toBe(TYPED);
    await waitFor(() => expect(win.$tw!.wiki.getTiddlerText("Day (saved copy)")).toBe(ON_DISK), { timeout: 5000 });
    expect(wiki.listTidBasenames().filter((name) => name.includes("saved copy"))).toHaveLength(1);
  }, 30000);
});
