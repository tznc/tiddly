import { render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import App from "../../src/App";
import { TestWiki } from "../test-utils";

type Tw = {
  wiki: {
    addTiddler(fields: Record<string, unknown>): void;
    getTiddler(title: string): { fields: { text: string } } | undefined;
    getTiddlerList(title: string): string[];
  };
};

describe("Embed in a Markdown note", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("is an open card with the note's name, also for a note that does not exist", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();
    const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
    const text = "Mine\n\n{{Other}}\n\n![[Nowhere]]\n\n{{Other!!caption}}";
    tw.wiki.addTiddler({ title: "Other", text: "Borrowed words", caption: "Field value" });
    tw.wiki.addTiddler({ title: "Host", text, type: "text/x-markdown" });
    tw.wiki.addTiddler({ title: "$:/StoryList", list: "Host" });

    const note = await waitFor(
      () => {
        const element = iframeBody.querySelector<HTMLElement>('[data-tiddler-title="Host"] .ProseMirror');
        expect(element).toBeTruthy();
        return within(element!);
      },
      { timeout: 15000 },
    );
    await waitFor(() => expect(note.getByText("Borrowed words")).toBeTruthy());
    expect(note.getByRole("button", { name: "Fold Other" })).toBeTruthy();
    expect(note.getByRole("button", { name: "Fold Nowhere" })).toBeTruthy();
    expect(note.getByText("Note not found")).toBeTruthy();
    await waitFor(() => expect(note.getByText("Field value")).toBeTruthy());
    expect(note.queryByRole("button", { name: "Fold Other!!caption" })).toBeNull();
    expect(note.getByLabelText("Drag to move Other")).toBeTruthy();
    expect(note.queryByRole("button", { name: "Change embedded note" })).toBeNull();
    expect(tw.wiki.getTiddler("Host")?.fields.text).toBe(text);

    await user.click(note.getByRole("button", { name: "Other" }));
    await waitFor(() => expect(tw.wiki.getTiddlerList("$:/StoryList")).toEqual(["Host", "Other"]));
  });
});
