import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import App from "../../src/App";
import { SAVE_NOW_EVENT } from "../../src/wiki/plugins/lib/save-now";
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
    commands: {
      insertContent(text: string): boolean;
      undo(): boolean;
      setTextSelection(at: number): boolean;
      focus(): boolean;
    };
  };
};

describe("A change to the open note from outside the editor", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const openHost = async (type?: string, text = "First\n\nSecond") => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();
    frame = iframeWin as typeof frame;
    const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
    tw.wiki.addTiddler({ title: "Host", text, ...(type && { type }) });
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
    const outside = (text: string, fields?: Record<string, string>) =>
      tw.wiki.addTiddler({ ...tw.wiki.getTiddler("Host")!.fields, ...fields, text });
    await user.click(element);
    element.editor.commands.focus();
    element.editor.commands.setTextSelection(6);
    return { user, find, element, saved, outside };
  };
  let frame: Window & typeof globalThis;
  const pastTheSaveDelay = async () => {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      frame.dispatchEvent(new frame.Event(SAVE_NOW_EVENT));
    }
  };

  it.each([
    ["wikitext", undefined],
    ["Markdown", "text/x-markdown"],
  ])("keeps the %s editor and the cursor, and Undo steps over the change", async (_kind, type) => {
    const { user, find, element, saved, outside } = await openHost(type);
    await user.keyboard("X");
    await waitFor(() => expect(saved()).toBe("FirstX\n\nSecond"));
    outside("FirstX\n\nSecond\n\nResult");

    await waitFor(() => expect(find()?.textContent).toContain("Result"));
    expect(find() === element).toBe(true);
    expect(element.ownerDocument.activeElement === element).toBe(true);
    await user.keyboard("Y");
    await waitFor(() => expect(saved()).toBe("FirstXY\n\nSecond\n\nResult"));

    element.editor.commands.undo();
    element.editor.commands.undo();
    element.editor.commands.undo();
    await waitFor(() => expect(saved()).toBe("First\n\nSecond\n\nResult"));
  });

  it("leaves a definition list that the change adds to a Markdown note", async () => {
    const { user, element, saved, outside } = await openHost("text/x-markdown", "Ext note\n\nsecond");
    const added = "E = mc^^2^^ now\n\nTerm\n\n: meaning";
    outside(`Ext note\n\nsecond\n\n${added}`);
    await waitFor(() => expect(element.textContent).toContain("meaning"));
    await user.keyboard("Q");
    await waitFor(() => expect(saved()).toContain("Q"));
    expect(saved()).toContain(added);
  });

  it("undoes my typing in a paragraph the change also touched", async () => {
    const { user, element, saved, outside } = await openHost();
    await user.keyboard("X");
    await waitFor(() => expect(saved()).toBe("FirstX\n\nSecond"));
    outside("Start FirstX\n\nSecond");
    await waitFor(() => expect(element.textContent).toContain("Start"));

    element.editor.commands.undo();
    element.editor.commands.undo();
    await waitFor(() => expect(saved()).toBe("Start First\n\nSecond"));
  });

  it.each([
    ["after", 6, "First\n\nSecond\n\nResult", "FirstX\n\nSecond\n\nResult"],
    ["before", 14, "Zero\n\nFirst\n\nSecond", "Zero\n\nFirst\n\nSecondX"],
    ["over", 3, "Changed\n\nSecond", "FiXrst\n\nChanged\n\nSecond"],
  ])("handles a change %s text I have typed and not yet saved", async (_where, at, incoming, result) => {
    const { element, saved, outside } = await openHost();
    element.editor.commands.setTextSelection(at);
    element.editor.commands.insertContent("X");
    outside(incoming);
    await pastTheSaveDelay();
    expect(saved()).toBe(result);
  });

  it.each([
    ["wikitext", undefined, "* item"],
    ["Markdown", "text/x-markdown", "- item"],
  ])("keeps unsaved typing in a %s note that ends in a list", async (_kind, type, list) => {
    const { element, saved, outside } = await openHost(type, `First\n\nSecond\n\n${list}`);
    element.editor.commands.setTextSelection(14);
    element.editor.commands.insertContent("X");
    outside(`Other\n\nSecond\n\n${list}`);
    await pastTheSaveDelay();
    expect(saved()).toBe(`Other\n\nSecondX\n\n${list}`);
  });

  it("shows changes at the edge of a list, a table and a macro block as saved", async () => {
    const { find, element, outside } = await openHost();
    const table = "|a|b|\n|c|d|";
    for (const text of [
      "First\n\n* one\n* two",
      "First\n\n* one\n* two\n* three\n\nTail",
      `First\n\n${table}\n\nTail`,
      `First\n\n${table}\n\n<<now>>`,
      "<<now>>\n\n* one",
      "Only",
    ]) {
      outside(text);
      const words = text.match(/one|two|three|Tail|Only/g) ?? [];
      await waitFor(() => words.forEach((word) => expect(element.textContent).toContain(word)));
      await pastTheSaveDelay();
      expect(find() === element).toBe(true);
    }
  });
});
