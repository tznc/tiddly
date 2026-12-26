import { act, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { twPutTiddler } from "../src/lib/api";
import { openNote, TestWiki, waitForTiddlerSynced } from "./test-utils";

type EditingWindow = Window & {
  $tw: {
    utils: { formatDateString(date: Date, template: string): string };
    wiki: { addTiddler(fields: Record<string, unknown>): void };
  };
};

const NOTICE = /is editing this/;
const DRAFT = "Draft of 'Plan'";

/** The editing notice for two people in one note. */
describe("collab editing notice", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  async function openWiki() {
    render(<App />);
    wiki = new TestWiki();
    const opened = await wiki.open();
    const { iframeWin } = opened;
    const peerEdits = (editing: string) =>
      act(async () => {
        const peers = [{ userId: "u-anna", state: JSON.stringify({ editing }) }];
        const Message = (iframeWin as unknown as typeof globalThis).MessageEvent;
        const data = { type: "tiddly:presence-peers", peers };
        iframeWin.dispatchEvent(new Message("message", { data, source: iframeWin }));
      });
    return { ...opened, peerEdits, $tw: (iframeWin as unknown as EditingWindow).$tw };
  }

  it("warns on the Journal page about the day, not the page", async () => {
    const { iframeQueries, iframeBody, iframeWin, user, $tw, peerEdits } = await openWiki();
    const today = $tw.utils.formatDateString(new Date(), "DDth MMM YYYY");
    await user.click(await iframeQueries.findByText("Journal", { selector: "button *" }));
    const editor = await waitFor(() => {
      const found = iframeBody.querySelector<HTMLElement>("section[data-day] .ProseMirror");
      expect(found).toBeTruthy();
      return found as HTMLElement;
    });

    const post = vi.spyOn(iframeWin.parent, "postMessage");
    await user.click(editor);
    expect(post).toHaveBeenCalledWith({ type: "tiddly:presence-state", editing: today }, "*");
    post.mockRestore();

    await peerEdits(today);
    const notice = await iframeQueries.findByText(NOTICE);
    expect(notice.closest("section[data-day]")).toBe(editor.closest("section[data-day]"));
  });

  it("keeps the warning in the Edit view", async () => {
    const { iframeQueries, iframeBody, iframeWin, $tw, peerEdits } = await openWiki();
    await twPutTiddler("Plan", { text: "Body" });
    await waitForTiddlerSynced(iframeWin, "Plan");
    openNote(iframeWin, "Plan");
    await peerEdits("Plan");
    await iframeQueries.findByText(NOTICE);

    await act(async () => {
      $tw.wiki.addTiddler({ title: DRAFT, "draft.of": "Plan", "draft.title": "Plan", text: "Body" });
      openNote(iframeWin, DRAFT);
    });
    await waitFor(() => {
      const draft = iframeBody.querySelector(`.tc-tiddler-frame[data-tiddler-title="${DRAFT}"]`);
      expect(draft?.querySelector(".ProseMirror")).toBeTruthy();
      expect(draft?.textContent).toMatch(NOTICE);
    });
  });

  it("does not report toggles, search boxes or system pages as editing", async () => {
    const { iframeBody, iframeWin, user, $tw } = await openWiki();
    await twPutTiddler("Chores", { text: '* [ ] Water the plants\n\n<$radio field="pick" value="a"> A</$radio>' });
    await waitForTiddlerSynced(iframeWin, "Chores");
    openNote(iframeWin, "Chores");
    const frame = (title: string) => iframeBody.querySelector(`.tc-tiddler-frame[data-tiddler-title="${title}"]`);
    const found = <T extends Element>(selector: string) =>
      waitFor(() => {
        const element = iframeBody.querySelector<T & HTMLElement>(selector);
        expect(element).toBeTruthy();
        return element as T & HTMLElement;
      });
    const editor = await found('[data-tiddler-title="Chores"] .ProseMirror');
    const post = vi.spyOn(iframeWin.parent, "postMessage");
    const reported = () =>
      post.mock.calls.flatMap(([message]) => {
        const { type, editing } = message as { type?: string; editing?: string | null };
        return type === "tiddly:presence-state" && editing ? [editing] : [];
      });

    await user.click(await found('[data-tiddler-title="Chores"] input[type="checkbox"]'));
    await waitFor(() => expect(iframeWin.document.activeElement).toBe(editor));
    expect(reported()).toEqual([]);

    for (const part of ["input", "label"]) {
      (iframeWin.document.activeElement as HTMLElement).blur();
      const radio = await found<HTMLInputElement>('[data-tiddler-title="Chores"] .ProseMirror input[type="radio"]');
      await user.click(part === "input" ? radio : (radio.closest("label") as HTMLElement));
      await waitFor(() => expect(iframeWin.document.activeElement).toBe(editor));
      expect(reported()).toEqual([]);
    }

    for (const type of ["checkbox", "radio", "search"]) {
      const input = iframeWin.document.createElement("input");
      input.type = type;
      frame("Chores")?.appendChild(input);
      await user.click(input);
      input.remove();
    }
    expect(reported()).toEqual([]);

    act(() => $tw.wiki.addTiddler({ title: "$:/test/page", text: "<input class='filter'/>" }));
    openNote(iframeWin, "$:/test/page");
    await user.click(await found('[data-tiddler-title="$:/test/page"] input.filter'));
    expect(reported()).toEqual([]);

    openNote(iframeWin, "Chores");
    await user.click(await found('[data-tiddler-title="Chores"] .ProseMirror p'));
    await waitFor(() => expect(reported()).toEqual(["Chores"]));
    post.mockRestore();
  });
});
