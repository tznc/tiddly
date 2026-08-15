import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import App from "../../src/App";
import { twGetTiddler } from "../../src/lib/api";
import { TestWiki } from "../test-utils";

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
    expect(tiddler?.["zettel-type"]).toBe("fleeting");
    expect(String(tiddler?.["zettel-id"] ?? "").length).toBeGreaterThan(0);
  }, 15000);
});
