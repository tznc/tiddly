import { fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import App from "../src/App";
import { openNote, TestWiki } from "./test-utils";

type Wiki = {
  addTiddler(fields: Record<string, unknown>): void;
  tiddlerExists(title: string): boolean;
  filterTiddlers(filter: string): string[];
  getTiddlerText(title: string): string;
};

describe("a wiki shared with you as viewer", () => {
  let wiki: TestWiki;

  beforeEach(() => {
    render(<App />);
    wiki = new TestWiki();
  });
  afterEach(() => wiki.disposeWikiShellIframe());

  it("takes no edits, says so, and gives them back to an editor", async () => {
    const { iframeBody, iframeQueries, user } = await wiki.open();
    const win = iframeBody.ownerDocument.defaultView as unknown as Window & {
      $tw: { wiki: Wiki; rootWidget: unknown };
    };
    win.$tw.wiki.addTiddler({
      title: "Plan",
      text: "Ship it\n\n```filter\n[[17]]\n```",
    });
    openNote(win, "Plan");
    const run = () => iframeQueries.queryByTitle("Run this filter block");
    const card = () => iframeBody.querySelector('.tc-tiddler-frame[data-tiddler-title="Plan"]')!;
    const body = () => card().querySelector(".ProseMirror")?.getAttribute("contenteditable");
    const title = () => card().querySelector(".tc-title")?.getAttribute("contenteditable");
    const say = (viewOnly: boolean) =>
      win.dispatchEvent(
        new MessageEvent("message", {
          data: { type: "tiddly:view-only", viewOnly },
          source: win.parent,
        }),
      );
    const entries = () =>
      [...iframeBody.querySelectorAll('.tc-popup:not([hidden]) [role="menuitem"]')].map((item) =>
        item.getAttribute("aria-label"),
      );
    await waitFor(() => expect(body()).toBe("true"), { timeout: 15000 });
    expect(title()).toBe("true");
    await waitFor(() => expect(run()).toBeTruthy());

    say(true);
    await waitFor(() => expect(body()).toBe("false"));
    expect(title()).toBeNull();
    expect(card().querySelector('[role="toolbar"]')).toBeNull();
    expect(iframeQueries.getByText("View only. Ask the owner for edit access.")).toBeTruthy();
    expect(iframeBody.ownerDocument.documentElement.hasAttribute("data-view-only")).toBe(true);
    await user.click(card().querySelector('button[aria-label="more"]')!);
    await waitFor(() => expect(entries()).toContain("Copy"));
    for (const name of ["Edit this tiddler", "Move to trash", "Clone this tiddler", "Mark done"]) {
      expect(entries()).not.toContain(name);
    }
    expect(Boolean(run())).toBe(false);
    const notes = () => win.$tw.wiki.filterTiddlers("[all[tiddlers]!prefix[$:/]]");
    const before = notes();
    await user.keyboard("{Escape}");
    for (const [key, keyCode] of [
      ["n", 78],
      ["j", 74],
    ] as const) {
      fireEvent.keyDown(card(), { key, keyCode, which: keyCode, altKey: true });
    }
    expect(notes()).toEqual(before);
    expect(await iframeQueries.findByText("View only: ask the owner for edit access")).toBeTruthy();

    say(false);
    await waitFor(() => expect(body()).toBe("true"));
    expect(title()).toBe("true");
    expect(iframeQueries.queryByText("View only. Ask the owner for edit access.")).toBeNull();
    await user.click(card().querySelector('button[aria-label="more"]')!);
    await waitFor(() => expect(entries()).toContain("Edit this tiddler"));
  });
});
