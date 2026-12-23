import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { TestWiki } from "./test-utils";

type TwWindow = Window & {
  $tw: {
    Tiddler: new (...fields: unknown[]) => unknown;
    wiki: {
      addTiddler(tiddler: unknown): void;
      getTiddler(title: string): unknown;
      getTiddlerText(title: string): string | undefined;
    };
  };
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/* A sync loads only the notes that changed on disk: it neither misses an outside edit nor undoes typing. */
describe("syncing a wiki folder other programs write to", () => {
  let wiki: TestWiki;

  afterEach(() => wiki.disposeWikiShellIframe());

  const open = async () => {
    render(<App />);
    const { iframeWin } = await wiki.open();
    const win = iframeWin as TwWindow;
    const text = (title: string) => win.$tw.wiki.getTiddlerText(title);
    const setText = (title: string, value: string) =>
      win.$tw.wiki.addTiddler(new win.$tw.Tiddler({ title }, win.$tw.wiki.getTiddler(title), { text: value }));
    const sync = () => win.postMessage({ type: "tiddly:window-focused" }, "*");
    return { text, setText, sync };
  };

  it("keeps every character typed into an Obsidian note while the wiki syncs", async () => {
    wiki = new TestWiki();
    mkdirSync(join(wiki.rootPath, ".obsidian"));
    const note = join(wiki.rootPath, "Daily.md");
    writeFileSync(note, "Start:");
    writeFileSync(join(wiki.rootPath, "GettingStarted.md"), "hello");
    const { text, setText, sync } = await open();
    await waitFor(() => expect(text("Daily")).toBe("Start:"));

    const typed = "the quick brown fox jumps over the lazy dog";
    for (const [index, key] of [...typed].entries()) {
      setText("Daily", `${text("Daily")}${key}`);
      if (index % 4 === 3) sync();
      await sleep(80);
    }

    await waitFor(() => expect(readFileSync(note, "utf8")).toBe(`Start:${typed}`), { timeout: 5000 });
    expect(text("Daily")).toBe(`Start:${typed}`);
  }, 40000);

  it("shows an edit another program made to a note Tiddly saved", async () => {
    wiki = new TestWiki();
    const { text, setText, sync } = await open();
    const note = join(wiki.tiddlersDir, "Plan.tid");
    setText("Plan", "saved here");
    await waitFor(() => expect(readFileSync(note, "utf8")).toContain("saved here"), { timeout: 5000 });

    writeFileSync(note, readFileSync(note, "utf8").replace("saved here", "edited elsewhere"));
    sync();

    await waitFor(() => expect(text("Plan")).toBe("edited elsewhere"), { timeout: 5000 });
  }, 40000);
});
