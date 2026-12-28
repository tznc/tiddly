import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { openNote, TestWiki, waitForStartupSync, waitForTiddlerSynced } from "./test-utils";

type Fields = Record<string, string>;
type Bridge = {
  tw_put_tiddler(title: string, fields: Fields): Promise<unknown>;
  history_list_versions(title: string): Promise<{ id: number }[]>;
};
type TwWindow = Window & {
  __TW_TAURI_BRIDGE__: Bridge;
  $tw: {
    syncer: { isDirty(): boolean; syncadaptor: { pendingSaveQueue: Record<string, unknown> } };
    Tiddler: new (...fields: unknown[]) => unknown;
    wiki: {
      addTiddler(tiddler: unknown): void;
      getTiddler(title: string): { fields: Record<string, unknown> } | undefined;
    };
  };
};

const SLOW = { timeout: 10000 };
const untilAnySecondSaveWouldBeOnDisk = () => new Promise((resolve) => setTimeout(resolve, 4000));

describe("restoring a version from history", () => {
  let wiki: TestWiki;
  let listening: AbortController;

  beforeEach(() => void (listening = new AbortController()));
  afterEach(() => {
    listening.abort();
    wiki.disposeWikiShellIframe();
  });

  const pickOldestOfTenVersions = async () => {
    wiki = new TestWiki();
    render(<App />);
    const { iframeWin, iframeQueries, user } = await wiki.open();
    const win = iframeWin as TwWindow;
    await waitForStartupSync(win);
    const bridge = win.__TW_TAURI_BRIDGE__;
    await bridge.tw_put_tiddler("Plan", { title: "Plan", text: "version 1" });
    for (let n = 2; n <= 10; n += 1) {
      await bridge.tw_put_tiddler("Plan", { title: "Plan", text: `version ${n}`, later: "yes" });
    }
    await waitForTiddlerSynced(win, "Plan");
    openNote(win, "Plan");
    const before = (await bridge.history_list_versions("Plan")).map((version) => version.id);
    expect(before).toHaveLength(10);

    const openHistoryUntilNoLateLoadClosesTheMenu = () =>
      waitFor(
        async () => {
          await user.click(iframeQueries.getByRole("button", { name: "more" }));
          await user.click(await iframeQueries.findByRole("menuitem", { name: "Version history" }));
        },
        { timeout: 20000 },
      );
    await openHistoryUntilNoLateLoadClosesTheMenu();
    const dialog = within(await iframeQueries.findByRole("dialog", { name: /Version history/ }, SLOW));
    const rows = within(await dialog.findByRole("list", { name: "Versions" }, SLOW)).getAllByRole("button");
    await user.click(rows[rows.length - 1]);
    const button = await dialog.findByRole("button", { name: "Restore this version" }, SLOW);
    const restoreAtOnce = async () => {
      fireEvent.click(button);
      await waitFor(() => expect(note()?.text).toBe("version 1"), SLOW);
      await untilAnySecondSaveWouldBeOnDisk();
    };
    const versions = async () => (await bridge.history_list_versions("Plan")).map((version) => version.id);
    const file = join(wiki.tiddlersDir, "Plan.tid");
    const edit = (text: string) =>
      win.$tw.wiki.addTiddler(new win.$tw.Tiddler(win.$tw.wiki.getTiddler("Plan"), { text }));
    const note = () => win.$tw.wiki.getTiddler("Plan")?.fields;
    const waitForOtherSaves = () => waitFor(() => expect(win.$tw.syncer.isDirty()).toBe(false), SLOW);
    const saveHeldForDebounce = () => win.$tw.syncer.syncadaptor.pendingSaveQueue.Plan;
    return { before, restoreAtOnce, versions, file, edit, note, saveHeldForDebounce, waitForOtherSaves };
  };

  it("saves one new version with exactly the restored fields, and later edits still save", async () => {
    const { before, restoreAtOnce, versions, file, edit, note, waitForOtherSaves } = await pickOldestOfTenVersions();

    await waitForOtherSaves();
    const tellsSync = vi.fn();
    window.addEventListener("tiddly:local-change", tellsSync, { signal: listening.signal });
    await restoreAtOnce();

    expect(tellsSync).toHaveBeenCalledOnce();
    expect((await versions()).slice(1)).toEqual(before.slice(0, 9));
    expect(note()?.text).toBe("version 1");
    expect(note()?.later).toBeUndefined();

    edit("edited after");
    await waitFor(() => expect(readFileSync(file, "utf8")).toContain("edited after"), { timeout: 5000 });
    expect(readFileSync(file, "utf8")).not.toContain("later:");
  }, 60000);

  it("is not overwritten by an edit that was still waiting to be saved", async () => {
    const { restoreAtOnce, file, edit, note, saveHeldForDebounce } = await pickOldestOfTenVersions();

    edit("typed just before");
    await waitFor(() => expect(saveHeldForDebounce()).toBeTruthy(), SLOW);
    await restoreAtOnce();

    expect(readFileSync(file, "utf8")).toContain("version 1");
    expect(note()?.text).toBe("version 1");
  }, 60000);
});
