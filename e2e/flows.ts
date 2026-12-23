// Steps several specs share.
import { expect } from "@playwright/test";
import { button, wiki, type Surface } from "./dom.ts";
import { tidFiles } from "./disk.ts";
import type { App } from "./harness.ts";
import { openWikiFromMenu } from "./native.ts";

/**
 * Waits until TiddlyWiki has booted in the iframe and has loaded every
 * `.tid` file in `dir` from disk.
 */
export async function wikiReady(app: App, dir: string): Promise<void> {
  const ui = wiki(app.page);
  await expect
    .poll(() => ui.count(button("Open command menu")), { message: "the wiki shell renders", timeout: 30_000 })
    .toBe(1);
  await expect
    .poll(() => ui.eval<boolean>("return !!(win.$tw && win.$tw.syncer && win.$tw.syncer.syncadaptor.isReady());"), {
      message: "the sync adaptor is ready",
    })
    .toBe(true);
  const titles = JSON.stringify([...tidFiles(dir).keys()]);
  await expect
    .poll(
      () => ui.eval<string[]>(`return ${titles}.filter(function (t) { return !win.$tw.wiki.tiddlerExists(t); });`),
      {
        message: "every .tid file on disk is loaded",
      },
    )
    .toEqual([]);
}

/** Creates a plain note from the header's New… menu. */
export async function newNote(ui: Surface): Promise<void> {
  await ui.click(button("New…"));
  await ui.click({ role: "menuitem", name: "Note" });
}

/** Opens a new empty folder as a wiki through File > Open... and returns its path. */
export async function openNewWiki(app: App, name: string): Promise<string> {
  const dir = app.folder(name);
  await openWikiFromMenu(app.pid, dir);
  await wikiReady(app, dir);
  return dir;
}

/** Makes the syncer look for changes on disk every second. Its default is once a minute. */
export async function pollDiskEverySecond(app: App): Promise<void> {
  await wiki(app.page).eval(
    "const { syncer } = win.$tw; syncer.pollTimerInterval = 1000; syncer.triggerTimeout(1000);",
  );
}
