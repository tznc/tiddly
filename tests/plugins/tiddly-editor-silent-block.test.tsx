import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import App from "../../src/App";
import { TestWiki } from "../test-utils";

type Tw = {
  wiki: {
    addTiddler(fields: Record<string, unknown>): void;
    getTiddler(title: string): { fields: { text: string } } | undefined;
  };
};

/** jsdom has no layout: an element is as high as it has text. */
const fakeLayout = (win: Window) => {
  const view = win as unknown as typeof globalThis;
  Object.defineProperty(view.HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return this.textContent?.trim() ? 20 : 0;
    },
  });
  view.ResizeObserver = class {
    constructor(private readonly callback: ResizeObserverCallback) {}
    observe() {
      queueMicrotask(() => this.callback([], this));
    }
    unobserve() {}
    disconnect() {}
  };
};

describe("a block that shows nothing", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  it("says so, opens its fields on a press or Enter, and keeps the saved text", async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeBody, iframeWin, user } = await wiki.open();
    const tw = (iframeWin as unknown as { $tw: Tw }).$tw;
    fakeLayout(iframeWin);
    const text = [
      "Top.",
      "<div>\n\n</div>",
      '<$list filter="[tag[nope]]">\nRow\n</$list>',
      "<<nothing>>",
      "<div>Shown</div>",
      "End.",
    ].join("\n\n");
    tw.wiki.addTiddler({ title: "Silent", text });
    tw.wiki.addTiddler({ title: "$:/StoryList", list: "Silent" });
    const editor = await waitFor(
      () => {
        const element = iframeBody.querySelector<HTMLElement>('[data-tiddler-title="Silent"] .ProseMirror');
        expect(element).toBeTruthy();
        return element!;
      },
      { timeout: 15000 },
    );
    const note = within(editor);
    const html = await waitFor(() => note.getByRole("button", { name: "Empty HTML block" }));
    await waitFor(() => expect(note.getAllByRole("button", { name: "This block shows nothing" })).toHaveLength(2));
    expect(tw.wiki.getTiddler("Silent")?.fields.text).toBe(text);

    const focused = (selector: string) =>
      waitFor(() => {
        const field = editor.querySelector(selector);
        expect(field).toBeTruthy();
        expect(iframeWin.document.activeElement === field).toBe(true);
      });
    fireEvent.mouseDown(html);
    await focused("textarea");
    await user.click(note.getByText("End."));

    const [, macro] = await waitFor(() => note.getAllByRole("button", { name: "This block shows nothing" }));
    macro.focus();
    await user.keyboard("{Enter}");
    await focused('input[placeholder="macro name"]');
    expect(tw.wiki.getTiddler("Silent")?.fields.text).toBe(text);

    await user.click(note.getByText("End."));
    const [list] = await waitFor(() => note.getAllByRole("button", { name: "This block shows nothing" }));
    fireEvent.mouseDown(list);
    // The cursor goes into the list's content, so typing lands there.
    await waitFor(() =>
      expect(iframeWin.getSelection()?.anchorNode?.parentElement?.closest("[data-block]")).toBeTruthy(),
    );
  });
});
