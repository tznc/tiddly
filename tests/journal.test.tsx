import { render, waitFor } from "@testing-library/react";
import type { TiptapEditorHTMLElement } from "@tiptap/core";
import { afterEach, describe, expect, it } from "vitest";
import App from "../src/App";
import { twPutTiddler } from "../src/lib/api";
import { TestWiki, waitForTiddlerSynced } from "./test-utils";

type JournalWindow = Window & {
  $tw: {
    Tiddler: new (fields: Record<string, unknown>) => unknown;
    utils: { formatDateString(date: Date, template: string): string; stringifyDate(date: Date): string };
    wiki: {
      tiddlerExists(title: string): boolean;
      addTiddler(tiddler: unknown): void;
      getTiddlerText(title: string, fallback: string): string;
    };
  };
};

const JOURNAL_VIEW = "$:/plugins/tiddly-app-journal/ui/JournalView";

describe("journal", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  async function openWiki(options?: Parameters<TestWiki["open"]>[0]) {
    render(<App />);
    wiki = new TestWiki();
    const opened = await wiki.open(options);
    const { iframeBody, iframeWin } = opened;
    const { $tw } = iframeWin as unknown as JournalWindow;
    const days = () => [...iframeBody.querySelectorAll<HTMLElement>("section[data-day]")];
    const frame = () => iframeBody.querySelector(`.tc-tiddler-frame[data-tiddler-title="${JOURNAL_VIEW}"]`);
    return { ...opened, $tw, days, frame, titleOf: (date: Date) => $tw.utils.formatDateString(date, "DDth MMM YYYY") };
  }

  it("opens on today's entry and saves nothing until it is written", async () => {
    const { iframeBody, iframeQueries, user, days, frame, titleOf } = await openWiki();

    await user.click(await iframeQueries.findByText("Journal", { selector: "button *" }));
    await waitFor(() => expect(days()[0]?.querySelector(".ProseMirror")).toBeTruthy());
    expect(days()).toHaveLength(1);
    expect(days()[0].textContent).toContain("Today");
    expect(iframeBody.querySelector("nav.tb-crumb")?.textContent?.trim()).toBe("Journal");
    expect(iframeQueries.getByText("Journal", { selector: "button *" }).closest("button")?.dataset.active).toBe("true");

    await user.click(iframeQueries.getByText("Home", { selector: "button *" }));
    await waitFor(() => expect(frame()).toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(wiki?.listTidBasenames().filter((name) => name.startsWith(titleOf(new Date())))).toEqual([]);
  });

  it("lists earlier days, newest first, and loads more on request", async () => {
    const { iframeQueries, iframeWin, user, days, titleOf } = await openWiki();
    const now = new Date();
    const daysAgo = (count: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - count, 12);
    for (let count = 1; count <= 12; count++) {
      await twPutTiddler(titleOf(daysAgo(count)), { tags: "Journal", text: `Written ${count} days ago` });
    }
    await waitForTiddlerSynced(iframeWin, titleOf(daysAgo(12)));

    await user.click(await iframeQueries.findByText("Journal", { selector: "button *" }));
    await iframeQueries.findByText("Written 1 days ago");
    expect(days()).toHaveLength(11);
    await user.click(iframeQueries.getByText("Show earlier days"));
    await iframeQueries.findByText("Written 12 days ago");
    const keys = days().map((day) => day.dataset.day);
    expect(keys).toEqual([...keys].sort().reverse());
    expect(iframeQueries.queryByText("Show earlier days")).toBeNull();
  });

  it("goes to the day picked in the calendar and saves a missed one only when written", async () => {
    const { iframeQueries, iframeWin, user, $tw, days, titleOf } = await openWiki();
    (iframeWin as unknown as typeof globalThis).Element.prototype.scrollIntoView = () => {};
    const now = new Date();
    const daysAgo = (count: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - count, 12);
    const missedLastMonthOnAnyDate = 33;
    const written = [1, ...Array.from({ length: 14 }, (_, index) => index + 27)].filter(
      (count) => count !== missedLastMonthOnAnyDate,
    );
    for (const count of written) {
      await twPutTiddler(titleOf(daysAgo(count)), { tags: "Journal", text: `Written ${count} days ago` });
    }
    await waitForTiddlerSynced(iframeWin, titleOf(daysAgo(40)));
    await user.click(await iframeQueries.findByText("Journal", { selector: "button *" }));
    await iframeQueries.findByText("Written 1 days ago");

    await user.click(iframeQueries.getByLabelText(/previous month/i));
    await user.click((await iframeQueries.findAllByLabelText(/, missed/))[0]);
    const missed = await waitFor(() => {
      const day = days().find((element) => !element.textContent?.includes("Written") && element !== days()[0]);
      expect(day?.querySelector(".ProseMirror")).toBeTruthy();
      return day as HTMLElement;
    });
    expect($tw.wiki.tiddlerExists(titleOf(new Date(`${missed.dataset.day}T12:00`)))).toBe(false);
  });

  it("keeps the editor when a field alone creates an entry that starts from a template, after an erase", async () => {
    const { iframeQueries, user, $tw, days, titleOf } = await openWiki();
    $tw.wiki.addTiddler(new $tw.Tiddler({ title: "$:/config/NewJournal/Text", text: "How was the day?" }));
    await user.click(await iframeQueries.findByText("Journal", { selector: "button *" }));
    const editor = await waitFor(() => {
      const found = days()[0]?.querySelector(".ProseMirror");
      expect(found).toBeTruthy();
      return found!;
    });
    const title = titleOf(new Date());
    const tiptap = (editor as TiptapEditorHTMLElement).editor!;
    tiptap.commands.insertContent("x");
    await waitFor(() => expect($tw.wiki.tiddlerExists(title)).toBe(true));
    tiptap.commands.undo();
    await waitFor(() => expect($tw.wiki.tiddlerExists(title)).toBe(false));
    await new Promise((resolve) => setTimeout(resolve, 100));
    const record = JSON.parse($tw.wiki.getTiddlerText(`$:/temp/tiddly-editor/unwritten/${title}`, ""));
    $tw.wiki.addTiddler(new $tw.Tiddler({ ...record, todo: "TODO" }));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(days()[0].querySelector(".ProseMirror") === editor).toBe(true);
  });

  it("shows an entry that only has the tag instead of a second, blank one", async () => {
    const { iframeQueries, iframeWin, user, $tw, days, titleOf } = await openWiki();
    await twPutTiddler("My day", { tags: "Journal", text: "Tag only", created: $tw.utils.stringifyDate(new Date()) });
    await waitForTiddlerSynced(iframeWin, "My day");
    await user.click(await iframeQueries.findByText("Journal", { selector: "button *" }));
    await iframeQueries.findByText("Tag only");
    expect(days()[0].querySelectorAll(".ProseMirror")).toHaveLength(1);
    expect($tw.wiki.getTiddlerText(`$:/temp/tiddly-editor/unwritten/${titleOf(new Date())}`, "")).toBe("");
  });

  it("opens from the palette with Enter and leaves no blank entry behind", async () => {
    const { iframeBody, iframeQueries, user, $tw, days, frame, titleOf } = await openWiki();
    await user.keyboard("{Control>}k{/Control}");
    await user.type(await iframeQueries.findByPlaceholderText("Search, jump, or run a command…"), "New journal");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(days()[0]?.querySelector(".ProseMirror")).toBeTruthy());
    const record = () => $tw.wiki.getTiddlerText(`$:/temp/tiddly-editor/unwritten/${titleOf(new Date())}`, "");
    expect(record()).not.toBe("");

    await user.click(iframeQueries.getByText("Home", { selector: "button *" }));
    await waitFor(() => expect(frame()).toBeNull());
    expect(record()).toBe("");
    expect(iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Untitled"]')).toBeNull();
  });

  it("opens the page from the state that used to show the journal", async () => {
    const { iframeQueries, $tw, frame } = await openWiki();
    await iframeQueries.findByText("Journal", { selector: "button *" });
    const title = "$:/state/tiddly-ui/journal-mode";
    $tw.wiki.addTiddler(new $tw.Tiddler({ title, text: "yes" }));
    await waitFor(() => expect(frame()).toBeTruthy());
    expect($tw.wiki.getTiddlerText(title, "")).toBe("");
  });

  it("leaves the sidebar when the plugin is off", async () => {
    const { iframeQueries } = await openWiki({
      search: `?disabledPlugins=${encodeURIComponent(JSON.stringify(["$:/plugins/tiddly-app-journal"]))}`,
    });
    await iframeQueries.findByText("Inbox", { selector: "button *" });
    expect(iframeQueries.queryByText("Journal", { selector: "button *" })).toBeNull();
  });
});
