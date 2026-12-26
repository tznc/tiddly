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
});
