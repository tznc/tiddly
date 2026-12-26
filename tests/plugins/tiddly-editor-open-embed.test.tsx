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
    expect(iframeBody.querySelector('input[placeholder="Tiddler title"]')).toBeNull();
  });

  it("opens the note that a field or spaced embed names, and offers none for the note's own field", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();
    const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
    tw.wiki.addTiddler({ title: "Plan", text: "Ship it.", caption: "Field value" });
    tw.wiki.addTiddler({ title: "Host", text: "{{Plan!!caption}}\n\n{{ Plan }}\n\n{{!!title}}" });
    tw.wiki.addTiddler({ title: "$:/StoryList", list: "Host" });
    const field = await waitFor(() => within(iframeBody).getByRole("button", { name: "Plan!!caption" }), {
      timeout: 15000,
    });

    expect(within(iframeBody).queryByText("Missing tiddler")).toBeNull();
    expect(within(iframeBody).queryByRole("button", { name: "!!title" })).toBeNull();
    await waitFor(() =>
      expect(iframeBody.querySelector('[data-tiddler-title="Host"] .ProseMirror')?.textContent).toContain("Host"),
    );
    await user.click(field);
    await waitFor(() => expect(tw.wiki.getTiddlerList("$:/StoryList")).toEqual(["Host", "Plan"]));
    tw.wiki.addTiddler({ title: "$:/StoryList", list: "Host" });
    await user.click(within(iframeBody).getByRole("button", { name: "Plan" }));
    await waitFor(() => expect(tw.wiki.getTiddlerList("$:/StoryList")).toEqual(["Host", "Plan"]));
  });

  it("keeps the card for a title that ends in !! and for an embed with no title", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();
    const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
    tw.wiki.addTiddler({ title: "Wow!!", text: "Still here." });
    tw.wiki.addTiddler({ title: "Host", text: "{{Wow!!}}\n\n{{}}" });
    tw.wiki.addTiddler({ title: "$:/StoryList", list: "Host" });
    const name = await waitFor(() => within(iframeBody).getByRole("button", { name: "Wow!!" }), { timeout: 15000 });

    expect(within(iframeBody).getAllByRole("button", { name: "Edit transclusion" })).toHaveLength(2);
    expect(within(iframeBody).getAllByText("Missing tiddler")).toHaveLength(1);
    await user.click(name);
    await waitFor(() => expect(tw.wiki.getTiddlerList("$:/StoryList")).toEqual(["Host", "Wow!!"]));
  });
});
