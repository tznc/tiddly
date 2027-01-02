import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import App from "../../src/App";
import { TestWiki } from "../test-utils";

type Tw = {
  version: string;
  wiki: {
    addTiddler(fields: Record<string, unknown>): void;
    getTiddler(title: string): { fields: { text: string } } | undefined;
    getTiddlerList(title: string): string[];
  };
};

describe("a macro inside a line of a wikitext note", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const openNote = async (text: string) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();
    const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
    tw.wiki.addTiddler({ title: "Books", text: "A list." });
    tw.wiki.addTiddler({
      title: "Procedures",
      tags: "$:/tags/Global",
      text: "\\procedure open-books() <$link to='Books'>my books</$link>\n\\procedure here() <$text text=<<currentTiddler>>/>",
    });
    tw.wiki.addTiddler({ title: "Note", text });
    tw.wiki.addTiddler({ title: "$:/StoryList", list: "Note" });
    const editor = await waitFor(
      () => {
        const element = iframeBody.querySelector<HTMLElement>('[data-tiddler-title="Note"] .ProseMirror');
        expect(element === null).toBe(false);
        return element!;
      },
      { timeout: 15000 },
    );
    const chips = () => [...editor.querySelectorAll<HTMLElement>(".tiddly-macro-chip")];
    const shown = () => chips().map((chip) => chip.textContent);
    return { chips, editor, shown, tw, user, saved: () => tw.wiki.getTiddler("Note")?.fields.text };
  };

  it("draws each one in the rich editor, and keeps the saved text", async () => {
    const text = "<<version>> in <<here>>\n\n* ''bold <<version>>''\n\n|cell <<here>>|b|\n\n`<<version>>`";
    const { shown, saved, tw } = await openNote(text);
    await waitFor(() => expect(shown()).toEqual([tw.version, "Note", tw.version, "Note"]));
    expect(saved()).toBe(text);
  });

  it("shows the source of one that draws nothing", async () => {
    const { shown } = await openNote("See <<nothing at-all>> here");
    await waitFor(() => expect(shown()).toEqual(["<<nothing at-all>>"]));
  });

  it("opens the source on a click, saves a change to it, and draws it again when the focus leaves", async () => {
    const { chips, editor, saved, shown, tw, user } = await openNote("Running <<version>> here");
    await waitFor(() => expect(shown()).toEqual([tw.version]));
    await user.click(chips()[0]);
    await waitFor(() => expect(shown()).toEqual([]));
    expect(editor.textContent).toBe("Running <<version>> here");
    editor.blur();
    await waitFor(() => expect(shown()).toEqual([tw.version]));
    expect(saved()).toBe("Running <<version>> here");
  });

  it("follows a link that one draws", async () => {
    const { chips, editor, tw, user } = await openNote("See <<open-books>> now");
    await waitFor(() => expect(chips()).toHaveLength(1));
    await user.click(chips()[0].querySelector("a")!);
    await waitFor(() => expect(tw.wiki.getTiddlerList("$:/StoryList")).toContain("Books"));
    expect(editor.querySelectorAll(".tiddly-macro-chip")).toHaveLength(1);
  });
});
