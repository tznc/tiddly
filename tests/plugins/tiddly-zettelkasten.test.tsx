import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { twGetTiddler, twPutTiddler } from "../../src/lib/api";
import { TestWiki, waitForTiddlerSynced } from "../test-utils";

const ZETTELKASTEN_VIEW = "$:/plugins/tiddly-zettelkasten/ui/ZettelkastenView";

describe("zettelkasten integration", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("opens the Zettelkasten view and captures a new fleeting note", async () => {
    render(<App />);
    wiki = new TestWiki();

    const { iframeQueries, user } = await wiki.open();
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
  });

  it("opens a listed note at the top of the river", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeDoc, iframeQueries, iframeWin, user } = await wiki.open();
    await twPutTiddler("Old idea", { text: "x", tags: "Zettel" });
    await waitForTiddlerSynced(iframeWin, "Old idea");
    await user.click(await iframeQueries.findByText("Zettelkasten", { selector: "button *" }));
    await user.click(await iframeQueries.findByText("Old idea"));
    await waitFor(() => expect(iframeDoc.querySelector('[data-tiddler-title="Old idea"]')).toBeTruthy());
    const { wiki: tw } = (iframeWin as unknown as { $tw: { wiki: { getTiddlerList(title: string): string[] } } }).$tw;
    await waitFor(() => expect(tw.getTiddlerList("$:/StoryList")).not.toContain(ZETTELKASTEN_VIEW));
  });
});
