import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { capture } from "../capture.ts";
import { tidFiles } from "../disk.ts";
import { wiki } from "../dom.ts";
import { wikiReady } from "../flows.ts";
import { useApp } from "../harness.ts";
import { openWikiFromMenu } from "../native.ts";

const app = useApp("onboarding");

test("a first launch shows the onboarding screen", async () => {
  await expect.poll(() => app.page.allInnerTexts("h1")).toContain("Open a wiki folder");
  await expect.poll(() => app.page.allInnerTexts("[aria-label='Recent wikis']")).toEqual([
    expect.stringContaining("No recent folders yet."),
  ]);
  await capture(app.page, "onboarding-01-first-launch", [
    "The onboarding card reads 'Open a wiki folder' with an 'Open Wiki…' button.",
    "The Recent Wikis column says there are no recent folders.",
  ]);
});

test("File > Open... provisions an empty folder as a wiki", async () => {
  const dir = app.folder("first-wiki");
  await openWikiFromMenu(app.pid, dir);
  await wikiReady(app, dir);

  expect(existsSync(join(dir, "tiddlywiki.info"))).toBe(true);
  const files = tidFiles(dir);
  for (const title of ["GettingStarted", "$:/DefaultTiddlers", "$:/StoryList", "$:/SiteTitle"]) {
    expect(files.has(title), `${title}.tid on disk`).toBe(true);
  }
  expect(files.get("$:/SiteTitle")?.text.trim()).toBe("first-wiki");

  const ui = wiki(app.page);
  await expect.poll(() => ui.count({ css: ".tc-tiddler-frame[data-tiddler-title='GettingStarted']" })).toBe(1);
  await expect.poll(() => ui.text({ css: ".tb-title" })).toContain("first-wiki");
  await capture(app.page, "onboarding-02-wiki-open", [
    "The wiki shell shows the site title 'first-wiki' in the top bar.",
    "The GettingStarted tiddler is open in the story river.",
  ]);
});
