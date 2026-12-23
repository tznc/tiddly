import { render, waitFor } from "@testing-library/react";
import path from "node:path";
import { readFileSync, rmSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

import App from "../src/App";
import { subwikiAdd, subwikiSwitch, twPutTiddler } from "../src/lib/api";
import { TestWiki, waitForTiddlerSynced } from "./test-utils";

interface WidgetNode {
  parseTreeNode?: { type?: string };
  children?: WidgetNode[];
  dispatchEvent(event: Record<string, unknown>): void;
}

const findNavigator = (widget: WidgetNode): WidgetNode | undefined =>
  widget.parseTreeNode?.type === "navigator"
    ? widget
    : widget.children?.map(findNavigator).find((found) => found !== undefined);

/* Drafts are never on disk, so each test also deletes a real note there: one sync must tell them apart. */
describe("open drafts", () => {
  let wiki: TestWiki | undefined;

  afterEach(() => {
    wiki?.disposeWikiShellIframe();
    wiki = undefined;
  });

  const openWiki = async () => {
    render(<App />);
    wiki = new TestWiki();
    const { iframeWin } = await wiki.open();
    const { $tw } = iframeWin as Window & { $tw?: any };
    const focus = () => iframeWin.postMessage({ type: "tiddly:window-focused" }, "*");
    const poll = () => {
      $tw.syncer.timestampLastSyncFromServer = new Date(0);
      $tw.syncer.processTaskQueue();
    };
    return {
      root: wiki.rootPath,
      iframeWin,
      $tw,
      focus,
      poll,
      send: (type: string, tiddlerTitle?: string) =>
        findNavigator($tw.rootWidget)?.dispatchEvent({ type, tiddlerTitle }),
      drafts: (): string[] => $tw.wiki.filterTiddlers("[has[draft.of]sort[title]]"),
    };
  };
  type OpenWiki = Awaited<ReturnType<typeof openWiki>>;

  const expectDraftsToOutliveSync = async (open: OpenWiki, dir: string, startSync: () => void) => {
    const { $tw, drafts, focus, iframeWin, send } = open;
    await twPutTiddler("Plan", { text: "body" });
    await twPutTiddler("Gone", { text: "body" });
    focus();
    await waitForTiddlerSynced(iframeWin, "Plan");
    await waitForTiddlerSynced(iframeWin, "Gone");
    send("tm-edit-tiddler", "Plan");
    send("tm-new-tiddler");
    const [untitled, plan] = drafts();
    expect(plan).toContain("Plan");
    $tw.wiki.setText(plan, "text", null, "typed");
    await waitFor(() => expect([plan, untitled].every((title) => $tw.syncer.tiddlerInfo[title])).toBe(true));

    rmSync(path.join(dir, "tiddlers", "Gone.tid"));
    startSync();
    await waitFor(() => expect($tw.wiki.tiddlerExists("Gone")).toBe(false), { timeout: 4000 });
    expect(drafts()).toEqual([untitled, plan]);

    send("tm-save-tiddler", plan);
    expect($tw.wiki.getTiddlerText("Plan")).toBe("typed");
    expect(drafts()).toEqual([untitled]);
  };

  it("survive when the window gets the focus, while a note deleted on disk goes away", async () => {
    const open = await openWiki();
    await expectDraftsToOutliveSync(open, open.root, open.focus);
  });

  it("survive when the syncer polls the disk", async () => {
    const open = await openWiki();
    await expectDraftsToOutliveSync(open, open.root, open.poll);
  });

  it("survive in a sub wiki, but do not move to another wiki", async () => {
    const open = await openWiki();
    const { $tw, drafts, focus, iframeWin } = open;
    const dir = path.join(open.root, "alpha");
    await subwikiSwitch((await subwikiAdd("Alpha", dir)).id);
    await expectDraftsToOutliveSync(open, dir, focus);
    await waitFor(() => expect(readFileSync(path.join(dir, "tiddlers", "Plan.tid"), "utf8")).toContain("typed"), {
      timeout: 4000,
    });

    await subwikiSwitch(null);
    await twPutTiddler("MainOnly", { text: "body" });
    focus();
    await waitForTiddlerSynced(iframeWin, "MainOnly");
    expect($tw.wiki.tiddlerExists("Plan")).toBe(false);
    expect(drafts()).toEqual([]);
  });
});
