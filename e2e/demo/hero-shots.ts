// Takes the home page's hero screenshots (`npm run hero-shots`; needs xvfb-run,
// ffmpeg and xdotool): one wiki in the real desktop app (`npm run build:app`)
// and in the web app at phone size, each in light and in dark. The desktop app
// has no phone layout to show: its window is at least 1024 px wide. Writes
// web/static/img/hero/<desktop|phone>-<theme>.webp.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, devices, expect as baseExpect } from "@playwright/test";
import { capture } from "../capture.ts";
import { wiki } from "../dom.ts";
import { wikiReady } from "../flows.ts";
import { type App, launch, type Running, stop } from "../harness.ts";
import { openWikiFromMenu } from "../native.ts";
import { type Fields, journalTitle, PLUGIN_NOTES, writeNote, writePluginNotes } from "./plugin-notes.ts";
import { NOTES as SEED_NOTES, seed } from "./seed.ts";

const WEB_APP = process.env.HERO_WEB_APP ?? "https://tiddly.app/web/";
const PREVIEW_IDS = [
  "ai",
  "kanban",
  "tree",
  "org",
  "collab",
  "cite",
  "canvas",
  "srs",
  "workshop",
  "workflows",
  "browser",
];
const THEMES = ["light", "dark"] as const;
const outDir = join(import.meta.dirname, "../../web/static/img/hero");
const expect = baseExpect.configure({ timeout: 40_000 });
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const xdo = (...args: string[]) => execFileSync("xdotool", args, { encoding: "utf8" }).trim();
const frame = (title: string) => `.tc-tiddler-frame[data-tiddler-title="${title}"]`;

/** TiddlyWiki's date format, in UTC. */
const stamp = (daysAgo: number, time: string) =>
  new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10).replaceAll("-", "") + time;

const today = journalTitle(0);
const OPEN: Fields[] = [
  {
    title: "Reading list",
    tags: "books",
    tag: "archive",
    type: "text/x-markdown",
    created: stamp(23, "181200000"),
    modified: stamp(0, "094100000"),
    text: `Started *The Dispossessed*. Notes go in [Le Guin](#Le%20Guin) and the [Anarres glossary](#Anarres%20glossary).

## Next up

- [x] The Left Hand of Darkness
- [ ] Piranesi, from [Ana](#Ana)
- [ ] A Psalm for the Wild-Built

## For the book club

> What does the wall keep in, and what does it keep out?

Start with the first page, then compare it with the last.`,
  },
  {
    title: today,
    tags: "Journal",
    tag: "archive",
    type: "text/x-markdown",
    created: stamp(0, "081500000"),
    modified: stamp(0, "083000000"),
    text: `Finished chapter 4 on the train. Shevek's first weeks on Urras read like a travel diary.

- Added six words to the [Anarres glossary](#Anarres%20glossary)
- Book club is on Thursday, [Ana](#Ana) brings the snacks`,
  },
];

const save = (png: string, name: string, width: number) =>
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-i",
    png,
    "-vf",
    `scale=${width}:-1:flags=lanczos`,
    "-quality",
    "88",
    join(outDir, `${name}.webp`),
  ]);

type Theme = (typeof THEMES)[number];

async function desktop(theme: Theme): Promise<void> {
  let running: Running | undefined;
  try {
    running = await launch("hero-shots");
    const { page, root } = running;
    const pid = running.proc.pid as number;
    // `build:app` turns the feature previews on. A release has them off.
    await page.evaluate(`(function () {
      ${JSON.stringify(PREVIEW_IDS)}.forEach(function (id) { localStorage.setItem("tiddly.featurePreview." + id, "false"); });
      localStorage.setItem("tiddly-theme-enabled", "${theme === "light"}");
      return null;
    })()`);
    const dir = join(root, "Field notes");
    seed(dir);
    writePluginNotes(dir);
    for (const note of OPEN) writeNote(dir, note);
    await openWikiFromMenu(pid, dir);
    const app: App = { page, root, pid, folder: () => "", log: () => "" };
    await wikiReady(app, dir);
    const win = xdo("search", "--onlyvisible", "--pid", String(pid), "--name", "^tiddly$").split("\n")[0] ?? "";
    xdo("windowsize", "--sync", win, "2284", "1352");
    const ui = wiki(page);
    await ui.eval(
      `win.$tw.wiki.addTiddler({ title: "$:/StoryList", list: ${JSON.stringify(OPEN.map((n) => n.title))} }); return null;`,
    );
    for (const { title } of OPEN) await expect.poll(() => ui.count({ css: frame(title as string) })).toBe(1);
    await expect.poll(() => ui.eval<string>("return doc.documentElement.dataset.theme;")).toBe(theme);
    await sleep(1500);
    save(await capture(page, `hero-desktop-${theme}`, [`The Reading list note in ${theme}`]), `desktop-${theme}`, 2284);
  } finally {
    await stop(running);
  }
}

async function phone(theme: Theme): Promise<void> {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH });
  try {
    const page = await browser.newPage({
      ...devices["iPhone 14"],
      viewport: { width: 390, height: 798 },
      colorScheme: theme,
    });
    await page.goto(WEB_APP);
    const ui = page.frameLocator('iframe[aria-label="TiddlyWiki"]');
    await expect(ui.locator(".tc-tiddler-frame").first()).toBeVisible();
    await expect(page.getByRole("progressbar")).toHaveCount(0);
    await ui.locator("body").evaluate(
      (_, { notes, open }) => {
        const { $tw } = window as unknown as {
          $tw: { wiki: { addTiddler(fields: object): void; deleteTiddler(title: string): void } };
        };
        $tw.wiki.deleteTiddler("GettingStarted");
        $tw.wiki.addTiddler({ title: "$:/SiteTitle", text: "Field notes" });
        for (const note of notes) $tw.wiki.addTiddler(note);
        $tw.wiki.addTiddler({ title: "$:/StoryList", list: open });
      },
      { notes: [...SEED_NOTES, ...PLUGIN_NOTES, ...OPEN], open: OPEN.map((note) => note.title) },
    );
    await expect(ui.getByText("A Psalm for the Wild-Built")).toBeVisible();
    await sleep(5000); // the editor mounts, then the save status settles
    // Only the web app has a save status that asks for an account.
    await ui.locator("body").evaluate(() => {
      window.postMessage({ type: "tiddly:save-state", state: null }, location.origin);
    });
    await expect(ui.getByText("Save to account")).toHaveCount(0);
    const png = join(mkdtempSync(join(tmpdir(), "tiddly-hero-")), "phone.png");
    await page.screenshot({ path: png });
    save(png, `phone-${theme}`, 780);
  } finally {
    await browser.close();
  }
}

mkdirSync(outDir, { recursive: true });
process.env.GDK_SCALE = "2";
// The two desktop runs share the screen and its keyboard, so they take turns.
await Promise.all([desktop("light").then(() => desktop("dark")), ...THEMES.map(phone)]);
