import { render, waitFor } from "@testing-library/react";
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

  it("opens the Zettelkasten view and captures a new fleeting note", async () => {
    render(<App />);
    wiki = new TestWiki();

    const { iframeDoc, iframeQueries, user } = await wiki.open();
    await user.click(await iframeQueries.findByText("Zettelkasten", { selector: "button *" }));

    await user.click(await iframeQueries.findByText("New Fleeting", { selector: "button" }));

    await waitFor(async () => {
      const story = await twGetTiddler("$:/StoryList");
      expect(String(story?.list ?? "")).toContain("New Zettel");
    });

    const tiddler = await twGetTiddler("New Zettel");
    expect(String(tiddler?.tags ?? "")).toContain("Zettel");
    expect(tiddler?.["note-stage"]).toBe("fleeting");
    expect(String(tiddler?.["zettel-id"] ?? "").length).toBeGreaterThan(0);
    await waitFor(() => expect(openTitles(iframeDoc)).toEqual(["New Zettel"]));
  }, 15000);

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
    ["a row", "Slip Note"],
    ["Rediscover a note", "Rediscover a note"],
  ])("clicking %s in the Zettelkasten opens the note", async (_control, text) => {
    const { iframeDoc, iframeQueries, user } = await openWithZettel("Slip Note");

    await user.click(await iframeQueries.findByText("Zettelkasten", { selector: "button *" }));
    await user.click(await iframeQueries.findByText(text, { selector: ".tiddly-zettelkasten-manager *" }));

    await waitFor(() => expect(openTitles(iframeDoc)).toEqual(["Slip Note"]));
  });

  it.each([
    ["New Zettel", "New Zettel"],
    ["Rediscover a note", "Slip Note"],
  ])("%s on Home opens the note in place of Home", async (label, title) => {
    const { iframeDoc, iframeQueries, user } = await openWithZettel("Slip Note");

    await user.click(await iframeQueries.findByText("Home", { selector: "button *" }));
    await user.click(await iframeQueries.findByRole("button", { name: label }));

    await waitFor(() => expect(openTitles(iframeDoc)).toEqual([title]));
  });
});
