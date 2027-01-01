import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import App from "../../src/App";
import { TestWiki } from "../test-utils";

let wiki: TestWiki | undefined;

afterEach(() => {
  wiki?.disposeWikiShellIframe();
  wiki = undefined;
});

const reload = (frame: Window) => {
  const tiddlyWiki = frame.onbeforeunload!;
  frame.onbeforeunload = null;
  const { Event } = frame as unknown as typeof window;
  const event = new Event("beforeunload", { cancelable: true });
  const asked = Boolean(tiddlyWiki.call(frame, event as BeforeUnloadEvent));
  frame.dispatchEvent(event);
  frame.dispatchEvent(new Event("pagehide"));
  frame.onbeforeunload = tiddlyWiki;
  return asked || event.defaultPrevented;
};

const open = async (plugin: string, note: Record<string, unknown>, others: Record<string, unknown>[] = []) => {
  render(<App />);
  wiki = new TestWiki();
  const session = await wiki.open();
  const tw = (session.iframeWin as unknown as { $tw: any }).$tw;
  tw.wiki.deleteTiddler(`$:/config/Plugins/Disabled/$:/plugins/tiddly-app-${plugin}`);
  for (const fields of [...others, note]) tw.wiki.addTiddler(fields);
  tw.wiki.addTiddler({ title: "$:/StoryList", list: [note.title] });
  await waitFor(() => expect(tw.syncer.isDirty()).toBe(false), { timeout: 5000 });
  const puts = vi.spyOn(session.iframeWin.__TW_TAURI_BRIDGE__!, "tw_put_tiddler");
  const sent = (title: string) => puts.mock.calls.filter(([name]) => name === title).map(([, fields]) => fields.text);
  return { ...session, tw, sent };
};

/** Chromium runs TiddlyWiki's unload check before ours, so it does not see what our handlers change. */
describe("Words typed just before the page reloads", () => {
  const openCard = async () => {
    const session = await open("tree", { title: "Thesis", tags: "$:/tags/TreeRoot" }, [
      { title: "Chapter", "tree-root": "Thesis", "tree-parent": "Thesis", "tree-order": "1", text: "Alpha" },
    ]);
    await session.user.dblClick(await session.iframeQueries.findByText("Alpha"));
    return session;
  };

  it("are sent from a tree card", async () => {
    const { user, iframeWin, sent } = await openCard();
    await user.keyboard(" typed");
    expect(reload(iframeWin)).toBe(true);
    expect(sent("Chapter")).toContain("Alpha typed");
  }, 60000);

  it("are not made up for a tree card that was only opened", async () => {
    const { iframeWin, sent } = await openCard();
    expect(reload(iframeWin)).toBe(false);
    expect(sent("Chapter")).toEqual([]);
  }, 60000);
});
