import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { twGetTiddler, twPutTiddler, twReloadWikiStore } from "../../src/lib/api";
import { openTitles, TestWiki, waitForTiddlerSynced } from "../test-utils";

describe("zettelkasten integration", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const openWithZettel = async (title: string) => {
    render(<App />);
    wiki = new TestWiki();
    const session = await wiki.open();
    await twPutTiddler(title, { text: "slip-box body", tags: "Zettel", "note-stage": "permanent" });
    await twReloadWikiStore();
    await waitForTiddlerSynced(session.iframeWin, title);
    return session;
  };

  it.each([
    ["Slip Note", "Slip Note"],
    ["Rediscover a note", "Slip Note"],
    ["New Fleeting", "Untitled"],
  ])("clicking %s in the Zettelkasten opens the note", async (text, title) => {
    const { iframeDoc, iframeQueries, user } = await openWithZettel("Slip Note");

    await user.click(await iframeQueries.findByText("Zettelkasten", { selector: "button *" }));
    await user.click(await iframeQueries.findByText(text, { selector: ".tiddly-zettelkasten-manager *" }));

    await waitFor(() => expect(openTitles(iframeDoc)).toEqual([title]));
  });

  it.each([
    ["New Zettel", "Untitled"],
    ["Rediscover a note", "Slip Note"],
  ])("%s on Home opens the note in place of Home", async (label, title) => {
    const { iframeDoc, iframeQueries, user } = await openWithZettel("Slip Note");

    await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));
    await user.click(await iframeQueries.findByRole("button", { name: label }));

    await waitFor(() => expect(openTitles(iframeDoc)).toEqual([title]));
  });

  it.each([
    ["Zettelkasten", "New Permanent"],
    ["Home", "New Zettel"],
  ])("types into the title of the note that %s's %s opens", async (page, label) => {
    const { iframeDoc, iframeQueries, user } = await openWithZettel("Slip Note");

    await user.click(await iframeQueries.findByText(page, { selector: "button *" }));
    await user.click(await iframeQueries.findByRole("button", { name: label }));
    await waitFor(() => expect(iframeDoc.activeElement?.className).toContain("tc-title"));
    await user.keyboard("Typed words{Enter}");

    await waitFor(async () => expect((await twGetTiddler("Typed words"))?.tags).toContain("Zettel"));
  });

  it("opens the Zettelkasten view and captures a new fleeting note", async () => {
    render(<App />);
    wiki = new TestWiki();

    const { iframeQueries, user } = await wiki.open();
    await user.click(await iframeQueries.findByText("Zettelkasten", { selector: "button *" }));

    await user.click(await iframeQueries.findByText("New Fleeting", { selector: "button" }));

    await waitFor(async () => {
      const story = await twGetTiddler("$:/StoryList");
      expect(String(story?.list ?? "")).toContain("Untitled");
    });

    const tiddler = await twGetTiddler("Untitled");
    expect(String(tiddler?.tags ?? "")).toContain("Zettel");
    expect(tiddler?.["note-stage"]).toBe("fleeting");
    expect(String(tiddler?.["zettel-id"] ?? "").length).toBeGreaterThan(0);
  });

  const rows = (doc: Document) => Array.from(doc.querySelectorAll<HTMLElement>("[data-zettel-title]"));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
  const openMany = async (count: number) => {
    render(<App />);
    wiki = new TestWiki();
    const session = await wiki.open();
    const $tw = (session.iframeWin as any).$tw;
    for (let i = 1; i <= count; i++) {
      const title = `Z ${String(i).padStart(3, "0")}`;
      $tw.wiki.addTiddler({ title, tags: "Zettel", "note-stage": "permanent", created: `2020010100${1000000 - i}` });
    }
    await session.user.click(await session.iframeQueries.findByText("Zettelkasten", { selector: "button *" }));
    await session.iframeQueries.findByText(`${count} note${count === 1 ? "" : "s"}`);
    await settle();
    return { ...session, $tw };
  };

  it("draws 100 rows, the rest with Show more, and counts every zettel", async () => {
    const { iframeDoc, iframeQueries, user } = await openMany(250);
    expect(rows(iframeDoc)).toHaveLength(100);
    iframeQueries.getByRole("tab", { name: "Permanent (250)" });

    iframeQueries.getByRole("button", { name: "Show more (150 left)" }).focus();
    await user.keyboard("{Enter}");
    expect(rows(iframeDoc)).toHaveLength(200);
    expect(iframeDoc.activeElement).toBe(rows(iframeDoc)[100]);
    await user.click(iframeQueries.getByRole("button", { name: "Show more (50 left)" }));
    expect(rows(iframeDoc)).toHaveLength(250);
    expect(iframeQueries.queryByRole("button", { name: /^Show more/ })).toBeNull();

    await user.click(iframeQueries.getByRole("tab", { name: "Fleeting (0)" }));
    expect(iframeDoc.activeElement).toBe(iframeQueries.getByRole("tab", { name: "Fleeting (0)" }));
    await user.click(iframeQueries.getByRole("tab", { name: "Permanent (250)" }));
    expect(rows(iframeDoc)).toHaveLength(100);
  });

  it("redraws only when something on the page changes", async () => {
    const { iframeDoc, iframeQueries, $tw } = await openMany(120);
    const view = iframeDoc.defaultView as unknown as typeof globalThis;
    let redraws = 0;
    new view.MutationObserver(() => redraws++).observe(iframeDoc.querySelector(".tiddly-zettelkasten-manager")!, {
      childList: true,
    });
    const edit = (title: string, fields: object) =>
      $tw.wiki.addTiddler({ ...$tw.wiki.getTiddler(title)?.fields, title, ...fields });

    edit("Unrelated", { text: "a" });
    edit("Z 003", { text: "new words" });
    edit("Z 110", { text: "new words" });
    edit("Draft of 'Z 003'", { "draft.of": "Z 003", tags: "Zettel" });
    await settle();
    expect(redraws).toBe(0);

    edit("Z 004", { "note-stage": "fleeting" });
    await iframeQueries.findByRole("tab", { name: "Fleeting (1)" });
    $tw.wiki.deleteTiddler("Z 002");
    await iframeQueries.findByText("119 notes");
    edit("Z 119", { tags: "" });
    await iframeQueries.findByText("118 notes");
    $tw.wiki.renameTiddler("Z 001", "Renamed");
    await iframeQueries.findByRole("button", { name: "Renamed permanent" });
    expect(rows(iframeDoc)).toHaveLength(100);
  });

  it("keeps the focus when the list is redrawn or its last row goes away", async () => {
    const { iframeDoc, iframeQueries, $tw } = await openMany(120);
    rows(iframeDoc)[99].focus();
    $tw.wiki.addTiddler({ title: "Capture", tags: "Zettel", created: "20990101000000000" });
    await iframeQueries.findByText("Capture");
    expect(rows(iframeDoc)).toHaveLength(101);
    expect((iframeDoc.activeElement as HTMLElement).dataset.zettelTitle).toBe("Z 100");

    $tw.wiki.deleteTiddler("Z 100");
    await iframeQueries.findByText("120 notes");
    expect(rows(iframeDoc)).toHaveLength(100);
    expect(iframeDoc.activeElement).toBe(rows(iframeDoc)[99]);
  });

  it("opens no note when Enter is held on Show more, and starts at 100 rows again after a tab change", async () => {
    const { iframeDoc, iframeQueries, user } = await openMany(150);
    await user.click(iframeQueries.getByRole("button", { name: "Show more (50 left)" }));
    fireEvent.keyDown(iframeDoc.activeElement!, { key: "Enter", repeat: true });
    await settle();
    expect(openTitles(iframeDoc)).not.toContain("Z 101");
    expect(rows(iframeDoc)).toHaveLength(150);

    await user.click(iframeQueries.getByRole("tab", { name: "Fleeting (0)" }));
    await user.click(iframeQueries.getByRole("tab", { name: "All (150)" }));
    expect(rows(iframeDoc)).toHaveLength(100);
  });

  it("shows more in one copy of the view after a tab change in another", async () => {
    const { iframeDoc, $tw, user } = await openMany(250);
    const copy = iframeDoc.body.appendChild(iframeDoc.createElement("div"));
    const parser = $tw.wiki.parseText("text/vnd.tiddlywiki", "<$tiddly-zettelkasten-manager/>");
    $tw.wiki.makeWidget(parser, { document: iframeDoc, parentWidget: $tw.rootWidget }).render(copy, null);
    const [first, second] = [...iframeDoc.querySelectorAll<HTMLElement>(".tiddly-zettelkasten-manager")].map((view) =>
      within(view),
    );
    await user.click(first.getByRole("tab", { name: /^Fleeting/ }));
    await user.click(first.getByRole("tab", { name: /^All/ }));
    await user.click(second.getByRole("button", { name: "Show more (150 left)" }));
    second.getByRole("button", { name: "Show more (50 left)" });
  });

  it("opens a note from a row with the keyboard", async () => {
    const { iframeDoc, user } = await openMany(1);
    rows(iframeDoc)[0].focus();
    await user.keyboard(" ");
    await waitFor(() => expect(openTitles(iframeDoc)).toEqual(["Z 001"]));
  });
});
