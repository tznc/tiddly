import { render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import App from "../../src/App";
import { TestWiki } from "../test-utils";

type Tw = {
  wiki: {
    addTiddler(fields: Record<string, unknown>): void;
    getTiddlerList(title: string): string[];
  };
};

describe("Embedded note card", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("changes the embedded note through fields named for notes", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();
    const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
    tw.wiki.addTiddler({ title: "Project plan", text: "Ship it." });
    tw.wiki.addTiddler({ title: "Host", text: "{{Project plan}}\n\nAfter" });
    tw.wiki.addTiddler({ title: "$:/StoryList", list: "Host" });
    const change = await waitFor(() => within(iframeBody).getByRole("button", { name: "Change embedded note" }), {
      timeout: 15000,
    });

    await user.click(change);
    const field = await waitFor(() => within(iframeBody).getByRole("textbox", { name: "Note" }));
    expect(field.getAttribute("placeholder")).toBe("Note title");
  });

  it("opens the note from its name and keeps the card", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();
    const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
    tw.wiki.addTiddler({ title: "Project plan", text: "Ship it." });
    tw.wiki.addTiddler({ title: "Host", text: "{{Project plan}}\n\nAfter" });
    tw.wiki.addTiddler({ title: "$:/StoryList", list: "Host" });
    const name = await waitFor(() => within(iframeBody).getByRole("button", { name: "Project plan" }), {
      timeout: 15000,
    });

    await user.click(name);
    await waitFor(() => expect(tw.wiki.getTiddlerList("$:/StoryList")).toEqual(["Host", "Project plan"]));
    expect(iframeBody.querySelector('input[placeholder="Note title"]')).toBeNull();
  });
});
