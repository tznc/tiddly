import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import App from "../../src/App";
import { TestWiki } from "../test-utils";

type Tw = {
  wiki: {
    addTiddler(fields: Record<string, unknown>): void;
    getTiddler(title: string): { fields: { text: string } } | undefined;
  };
};
type Live = HTMLElement & {
  editor: {
    getText(): string;
    commands: { undo(): boolean; setTextSelection(at: number): boolean; focus(): boolean };
  };
};

describe("A change to the open note from outside the editor", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it.each([
    ["wikitext", undefined],
    ["Markdown", "text/x-markdown"],
  ])("keeps the %s editor, the cursor and Undo", async (_kind, type) => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();
    const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
    tw.wiki.addTiddler({ title: "Host", text: "First\n\nSecond", ...(type && { type }) });
    tw.wiki.addTiddler({ title: "$:/StoryList", list: "Host" });
    const find = () => iframeBody.querySelector<Live>('[data-tiddler-title="Host"] .ProseMirror');
    const element = await waitFor(
      () => {
        expect(find()).toBeTruthy();
        return find()!;
      },
      { timeout: 15000 },
    );
    const saved = () => tw.wiki.getTiddler("Host")!.fields.text.trim();

    await user.click(element);
    element.editor.commands.focus();
    element.editor.commands.setTextSelection(6);
    await user.keyboard("X");
    await waitFor(() => expect(saved()).toBe("FirstX\n\nSecond"));
    tw.wiki.addTiddler({ ...tw.wiki.getTiddler("Host")!.fields, text: "FirstX\n\nSecond\n\nResult" });

    await waitFor(() => expect(find()?.textContent).toContain("Result"));
    expect(find() === element).toBe(true);
    expect(element.ownerDocument.activeElement === element).toBe(true);
    await user.keyboard("Y");
    await waitFor(() => expect(saved()).toBe("FirstXY\n\nSecond\n\nResult"));

    element.editor.commands.undo();
    await waitFor(() => expect(saved()).toBe("FirstX\n\nSecond\n\nResult"));
    element.editor.commands.undo();
    await waitFor(() => expect(saved()).toBe("FirstX\n\nSecond"));
    element.editor.commands.undo();
    await waitFor(() => expect(saved()).toBe("First\n\nSecond"));
  });
});
