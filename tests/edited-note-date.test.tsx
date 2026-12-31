import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { openNote, TestWiki, type WikiOpenSession } from "./test-utils";

type Fields = Record<string, unknown>;
type TwWindow = Window & {
  $tw: {
    Tiddler: new (...fields: unknown[]) => unknown;
    utils: { stringifyDate(date: Date): string };
    wiki: {
      addTiddler(tiddler: unknown): void;
      deleteTiddler(title: string): void;
      getTiddler(title: string): { fields: Fields } | undefined;
      filterTiddlers(filter: string): string[];
    };
  };
};
type Bridge = { tw_put_tiddler(title: string, fields: Fields): Promise<unknown> };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const OLD = "20200101000000000";
const NEWER = "20210101000000000";

describe("the date of an edited note", () => {
  let wiki: TestWiki;

  afterEach(() => wiki.disposeWikiShellIframe());

  const seed = (title: string, modified: string, type = "text/vnd.tiddlywiki") =>
    writeFileSync(
      join(wiki.tiddlersDir, `${title}.tid`),
      `created: ${OLD}\nmodified: ${modified}\ntitle: ${title}\ntype: ${type}\n\nbody of ${title}`,
    );

  const open = async (notes: () => void) => {
    wiki = new TestWiki();
    mkdirSync(wiki.tiddlersDir, { recursive: true });
    notes();
    render(<App />);
    const session = await wiki.open();
    return watch(session);
  };

  const watch = (session: WikiOpenSession) => {
    const win = session.iframeWin as TwWindow;
    const puts: string[] = [];
    const gate = { held: Promise.resolve() };
    const bridge = (win as unknown as { __TW_TAURI_BRIDGE__: Bridge }).__TW_TAURI_BRIDGE__;
    const put = bridge.tw_put_tiddler;
    bridge.tw_put_tiddler = async (title, fields) => {
      const result = await put(title, fields);
      if (title.startsWith("$:/")) return result;
      puts.push(title);
      await gate.held;
      return result;
    };
    const date = (title: string, field = "modified") => {
      const value = win.$tw.wiki.getTiddler(title)?.fields[field];
      return value ? win.$tw.utils.stringifyDate(value as Date) : undefined;
    };
    const byDate = () => win.$tw.wiki.filterTiddlers("[!is[system]!has[draft.of]!sort[modified]]");
    const editor = (title: string) =>
      waitFor(() => {
        const found = session.iframeDoc.querySelector<HTMLElement>(`[data-tiddler-title="${title}"] .ProseMirror`);
        expect(found).toBeTruthy();
        return found!;
      });
    return { ...session, win, puts, gate, date, byDate, editor };
  };

  const onDisk = (file: string, field = "modified") =>
    new RegExp(`^${field}: (.*)$`, "m").exec(readFileSync(join(wiki.tiddlersDir, file), "utf8"))?.[1];

  it("moves a note edited in the rich editor to the top without a reload, with one write", async () => {
    const { win, puts, date, byDate, editor, user, iframeDoc } = await open(() => {
      seed("First", OLD);
      seed("Second", NEWER);
    });
    openNote(win, "First");
    const body = await editor("First");
    await sleep(2500);
    expect(puts).toEqual([]);
    expect(date("First")).toBe(OLD);

    await user.click(body);
    await user.keyboard("typed ");
    await waitFor(() => expect(readFileSync(join(wiki.tiddlersDir, "First.tid"), "utf8")).toContain("typed"), {
      timeout: 5000,
    });
    await waitFor(() => expect(date("First")).toBe(onDisk("First.tid")), { timeout: 5000 });
    expect(byDate().slice(0, 2)).toEqual(["First", "Second"]);
    expect(date("First", "created")).toBe(OLD);
    expect(onDisk("First.tid", "created")).toBe(OLD);

    await sleep(3000);
    expect(puts).toEqual(["First"]);
    expect(onDisk("First.tid", "revision")).toBe("1");
    expect(iframeDoc.activeElement).toBe(body);
    expect(await editor("First")).toBe(body);
    await user.keyboard("{Control>}z{/Control}");
    await waitFor(() => expect(body.textContent).toBe("body of First"));
  }, 40000);

  it("keeps the text typed while a save is under way, and the same dates after a reload", async () => {
    const first = await open(() => {
      seed("Plain", OLD);
      seed("Marked", NEWER, "text/x-markdown");
    });
    const { win, puts, gate, editor, user } = first;
    openNote(win, "Marked");
    const body = await editor("Marked");
    let release = () => {};
    gate.held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await user.click(body);
    await user.keyboard("one ");
    await waitFor(() => expect(puts).toEqual(["Marked"]), { timeout: 5000 });
    await user.keyboard("two ");
    await sleep(500);
    release();

    await waitFor(() => expect(puts).toEqual(["Marked", "Marked"]), { timeout: 5000 });
    await sleep(3000);
    expect(puts).toHaveLength(2);
    expect(String(win.$tw.wiki.getTiddler("Marked")?.fields.text)).toContain("one two ");
    const dates = () => ["Plain", "Marked"].map((title) => [title, first.date(title)]);
    const before = dates();
    const order = first.byDate();
    expect(order[0]).toBe("Marked");

    const reloaded = watch(await wiki.reload());
    await waitFor(() => expect(reloaded.win.$tw.wiki.getTiddler("Marked")).toBeTruthy());
    expect(["Plain", "Marked"].map((title) => [title, reloaded.date(title)])).toEqual(before);
    expect(reloaded.byDate()).toEqual(order);
  }, 40000);

  it("dates a new note and a plugin write as the file does, and leaves system tiddlers alone", async () => {
    const { win, puts, date } = await open(() => seed("Old", OLD));
    const add = (title: string, fields: Fields) =>
      win.$tw.wiki.addTiddler(new win.$tw.Tiddler(win.$tw.wiki.getTiddler(title), { title }, fields));
    add("Old", { tags: "tagged" });
    add("Fresh", { text: "new" });
    add("$:/config/EditedDateTest", { text: "yes" });
    await waitFor(
      () => {
        expect(date("Old")).not.toBe(OLD);
        expect(date("Old")).toBe(onDisk("Old.tid"));
        expect(date("Fresh")).toBe(onDisk("Fresh.tid"));
      },
      { timeout: 8000 },
    );
    expect(date("$:/config/EditedDateTest")).toBeUndefined();
    await sleep(3000);
    expect(puts.sort()).toEqual(["Fresh", "Old"]);
  }, 40000);

  it("keeps file and wiki dates together across a draft, a rename and another program", async () => {
    const { win, puts, date } = await open(() => seed("Kept", OLD));
    const { wiki: tw, Tiddler } = win.$tw;
    tw.addTiddler(new Tiddler(tw.getTiddler("Kept"), { title: "Draft of Kept", "draft.of": "Kept" }));
    await sleep(2500);
    expect(puts).toEqual([]);
    expect(date("Kept")).toBe(OLD);

    tw.addTiddler(new Tiddler(tw.getTiddler("Kept"), { title: "Moved" }));
    tw.deleteTiddler("Kept");
    await waitFor(() => expect(date("Moved")).toBe(onDisk("Moved.tid")), { timeout: 8000 });
    expect(date("Moved", "created")).toBe(OLD);

    const file = join(wiki.tiddlersDir, "Moved.tid");
    writeFileSync(file, readFileSync(file, "utf8").replace(/^modified: .*$/m, `modified: ${NEWER}`) + " elsewhere");
    win.postMessage({ type: "tiddly:window-focused" }, "*");
    await waitFor(() => expect(date("Moved")).toBe(NEWER), { timeout: 8000 });
    await sleep(3000);
    expect(puts).toEqual(["Moved"]);
  }, 40000);

  it("does not redraw a drawing preview when only the date of the drawing arrives", async () => {
    const { win, iframeDoc, date } = await open(() => seed("Plain", OLD));
    const { wiki: tw, Tiddler } = win.$tw;
    const add = (fields: Fields) => tw.addTiddler(new Tiddler(fields));
    add({ title: "Sketch", type: "application/vnd.excalidraw+json", text: '{"type":"excalidraw","elements":[]}' });
    add({ title: "Holder", type: "text/x-markdown", text: "intro\n\n{{Sketch}}" });
    openNote(win, "Holder");
    const find = () => iframeDoc.querySelector('[data-tiddler-title="Holder"] .tiddly-excalidraw-empty');
    const preview = await waitFor(() => {
      expect(find()).toBeTruthy();
      return find();
    });
    expect(date("Sketch")).toBeUndefined();
    await waitFor(() => expect(date("Sketch")).toBeDefined(), { timeout: 8000 });
    await sleep(500);
    expect(find() === preview).toBe(true);
  }, 40000);

  it("does not reload a PDF viewer when only the date of the PDF arrives", async () => {
    const { win, iframeDoc, date } = await open(() => seed("Plain", OLD));
    const { wiki: tw, Tiddler } = win.$tw;
    const add = (fields: Fields) => tw.addTiddler(new Tiddler(tw.getTiddler(String(fields.title)), fields));
    add({ title: "Paper.pdf", type: "application/pdf", text: btoa("%PDF-1.4 one") });
    add({ title: "Holder", text: '<$tiddly-pdf-viewer tiddler="Paper.pdf"/>' });
    openNote(win, "Holder");
    const find = () => iframeDoc.querySelector('[data-tiddler-title="Holder"] .tiddly-pdf');
    const viewer = await waitFor(() => {
      expect(find()).toBeTruthy();
      return find();
    });
    expect(date("Paper.pdf")).toBeUndefined();
    await waitFor(() => expect(date("Paper.pdf")).toBeDefined(), { timeout: 8000 });
    await sleep(500);
    expect(find() === viewer).toBe(true);

    add({ title: "Paper.pdf", text: btoa("%PDF-1.4 two") });
    await waitFor(() => expect(find() === viewer).toBe(false));
  }, 40000);

  it("dates an Org note whether or not its file keeps what was sent, with one write for each edit", async () => {
    const { win, puts, date } = await open(() =>
      writeFileSync(join(wiki.tiddlersDir, "Task.org"), "#+TITLE: Task\n\nbody\n"),
    );
    const { wiki: tw, Tiddler } = win.$tw;
    const note = () => tw.getTiddler("Task")!.fields;
    const add = (fields: Fields) => tw.addTiddler(new Tiddler(tw.getTiddler("Task"), fields));
    await waitFor(() => expect(note()).toBeTruthy());
    const seeded = date("Task");
    await sleep(1100);
    add({ text: "#+TITLE: Task\n\nbody typed\n" });
    await waitFor(() => expect(date("Task")).not.toBe(seeded), { timeout: 8000 });
    await sleep(3000);
    expect(puts).toEqual(["Task"]);

    const kept = date("Task");
    add({ tags: "[[two words]]" });
    await waitFor(() => expect(String(note().text)).toContain("#+FILETAGS: :two_words:"), { timeout: 8000 });
    expect(date("Task")).not.toBe(kept);
    await sleep(3000);
    expect(puts).toEqual(["Task", "Task"]);
  }, 40000);
});
