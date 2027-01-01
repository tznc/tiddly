// Takes the home page's hero pictures (`npm run hero-shots`; needs xvfb-run,
// ffmpeg and xdotool): close-ups of ten plugins at work in the real desktop
// app (`npm run build:app`), as web/static/img/hero/<slug>-<theme>.webp. They
// also go in one grid for posts, e2e/.shots/hero-grid-<theme>.png.
// The agent is scripted (fake-agent.ts). `HERO_THEME=dark` takes only that theme.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, expect as baseExpect } from "@playwright/test";
import { capture } from "../capture.ts";
import { button, type Surface, wiki } from "../dom.ts";
import { shotsDir } from "../env.ts";
import { wikiReady } from "../flows.ts";
import { launch, type Running, stop } from "../harness.ts";
import { openWikiFromMenu } from "../native.ts";
import { ASK } from "./fake-agent.ts";
import { HERO_BIB, HERO_NOTES } from "./hero-notes.ts";
import { writeNote, writePluginNotes } from "./plugin-notes.ts";
import { seed } from "./seed.ts";
import { captureScreen, serveWebPage } from "./web-page.ts";

const SCALE = 2;
const WINDOW = { width: 1320, height: 880 };
const PREVIEWS_OFF = ["collab", "srs", "workflows"];
const outDir = join(import.meta.dirname, "../../web/static/img/hero");
const expect = baseExpect.configure({ timeout: 20_000 });
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const xdo = (...args: string[]) => execFileSync("xdotool", args, { encoding: "utf8" }).trim();
const frame = (title: string) => `.tc-tiddler-frame[data-tiddler-title="${title}"]`;

async function open(ui: Surface, title: string): Promise<void> {
  await ui.eval(`win.$tw.wiki.addTiddler({ title: "$:/StoryList", list: [${JSON.stringify(title)}] }); return null;`);
  await expect.poll(() => ui.count({ css: frame(title) }), title).toBe(1);
}

/** Shows the "Talk map" canvas above the notes, or no canvas. */
const canvas = (ui: Surface, title: string) =>
  ui.eval(
    `win.$tw.wiki.addTiddler({ title: "$:/state/tiddly-canvas/open", text: ${JSON.stringify(title)} }); return null;`,
  );

interface Shot {
  slug: string;
  name: string;
  show: (ui: Surface) => Promise<void>;
  reset?: (ui: Surface) => Promise<unknown>;
  /** The part of the window to keep, in CSS px. It is 3:2, as the window is. */
  crop: { x: number; y: number; width: number };
}

const SHOTS: Shot[] = [
  {
    slug: "agents",
    name: "AI agents",
    show: async (ui) => {
      await ui.click({ css: "button[aria-expanded=false]", text: "AI Agents" });
      const chat = "[role=group][aria-label=Orchestrator]";
      await ui.fill({ css: `${chat} textarea` }, ASK);
      await ui.click(button("Send", { in: chat }));
      await expect.poll(() => ui.text({ css: chat }), { timeout: 60_000 }).toContain("three follow-ups");
      await canvas(ui, "Talk map");
      await open(ui, "Week 50");
      await sleep(1000);
    },
    reset: async (ui) => {
      await ui.click({ css: "button[aria-expanded=true]", text: "AI Agents" });
      await canvas(ui, "");
    },
    crop: { x: 700, y: 340, width: 620 },
  },
  {
    slug: "workshop",
    name: "Plugin workshop",
    show: async (ui) => {
      await open(ui, "$:/plugins/tiddly-workshop/ui/WorkshopView");
      await ui.click(button("Edit Reading progress"));
      await expect.poll(() => ui.count({ text: "Starting the preview…" })).toBe(0);
      await sleep(3000);
    },
    crop: { x: 265, y: 160, width: 1020 },
  },
  {
    slug: "excalidraw",
    name: "Excalidraw",
    show: (ui) => open(ui, "How a book becomes a talk"),
    crop: { x: 345, y: 80, width: 850 },
  },
  {
    slug: "tags",
    name: "Hierarchical tags and boards",
    show: async (ui) => {
      await open(ui, "Research board");
      // Opens the closed branches of the sidebar's tag tree, one at a time.
      for (let left = true; left; await sleep(150))
        left = await ui.eval<boolean>(
          `var b = doc.querySelector("button.-rotate-90"); if (b) b.click(); return Boolean(b);`,
        );
    },
    crop: { x: 0, y: 40, width: 1250 },
  },
  {
    slug: "canvas",
    name: "Canvas",
    show: async (ui) => {
      await canvas(ui, "Talk map");
      await open(ui, "Linguistic relativity");
      await sleep(1000);
    },
    reset: (ui) => canvas(ui, ""),
    crop: { x: 235, y: 195, width: 500 },
  },
  {
    slug: "graph",
    name: "Graph",
    show: async (ui) => {
      await open(ui, "$:/plugins/tiddly-graph/ui/GraphView");
      await sleep(2000);
    },
    crop: { x: 300, y: 75, width: 1000 },
  },
  { slug: "trees", name: "Trees", show: (ui) => open(ui, "Talk outline"), crop: { x: 250, y: 100, width: 950 } },
  {
    slug: "agenda",
    name: "Org agenda",
    show: async (ui) => {
      await open(ui, "$:/plugins/tiddly-calendar/ui/CalendarView");
      await ui.click({ css: '[data-tiddly-part="calendar:tabs"] button', text: "Agenda" });
    },
    crop: { x: 410, y: 305, width: 730 },
  },
  {
    slug: "browser",
    name: "Web browser",
    show: async (ui) => {
      await open(ui, "Words without owners");
      await ui.click({ css: 'a[href*=":~:text="]' });
      await expect.poll(() => ui.count({ css: '[aria-label="Web address"]' })).toBe(1);
      await sleep(3000); // the page is not in the app's document, so nothing there says that it is painted
    },
    reset: (ui) => ui.click(button("Close web browser")),
    crop: { x: 215, y: 40, width: 1105 },
  },
  {
    slug: "citations",
    name: "Citations",
    show: async (ui) => {
      await open(ui, "Language as a tool");
      await sleep(1000);
    },
    crop: { x: 345, y: 80, width: 850 },
  },
];

type Theme = "light" | "dark";
const HEIGHT = 2 / 3;

async function takeShots(theme: Theme): Promise<void> {
  let running: Running | undefined;
  try {
    running = await launch("hero-shots");
    const { page, root } = running;
    const pid = running.proc.pid as number;
    // `build:app` turns the feature previews on. Those that no shot needs would only fill the sidebar.
    await page.evaluate(`(function () {
      ${JSON.stringify(PREVIEWS_OFF)}.forEach(function (id) { localStorage.setItem("tiddly.featurePreview." + id, "false"); });
      localStorage.setItem("tiddly-theme-enabled", "${theme === "light"}");
      return null;
    })()`);
    const dir = join(root, "Field notes");
    seed(dir);
    writePluginNotes(dir);
    for (const note of HERO_NOTES) writeNote(dir, note);
    const bib = join(root, "library.bib");
    writeFileSync(bib, HERO_BIB);
    await openWikiFromMenu(pid, dir);
    await wikiReady({ page, root, pid, folder: () => "", log: () => "" }, dir);
    const win = xdo("search", "--onlyvisible", "--pid", String(pid), "--name", "^tiddly$").split("\n")[0] ?? "";
    // The window is as high as the page and its 25 px menu bar.
    xdo("windowsize", "--sync", win, String(WINDOW.width * SCALE), String((WINDOW.height + 25) * SCALE));
    const ui = wiki(page);
    await expect.poll(() => ui.eval<string>("return doc.documentElement.dataset.theme;")).toBe(theme);
    await ui.eval(`win.__TW_TAURI_BRIDGE__.cite_add_source(${JSON.stringify(bib)}); return null;`);
    // A narrow window hides the details panel itself once it has laid out again.
    await sleep(1000);
    if (await ui.count(button("Details panel"))) await ui.click(button("Details panel"));
    for (const { slug, name, show, reset, crop } of SHOTS) {
      await show(ui);
      await ui.eval("if (doc.activeElement) doc.activeElement.blur(); return null;");
      await sleep(1200);
      const png = await capture(page, `hero-${slug}-${theme}`, [`${name} in ${theme}`]);
      if (slug === "browser") await captureScreen(running, win, png);
      const [w, h, x, y] = [crop.width, crop.width * HEIGHT, crop.x, crop.y].map((px) => Math.round(px * SCALE));
      execFileSync("ffmpeg", [
        ...["-v", "error", "-y", "-i", png, "-vf", `crop=${w}:${h}:${x}:${y},scale=1200:-1:flags=lanczos`],
        ...["-quality", "86", join(outDir, `${slug}-${theme}.webp`)],
      ]);
      await reset?.(ui);
      console.log(`[hero] ${slug}-${theme}`);
    }
  } finally {
    await stop(running);
  }
}

/** All the close-ups in one picture, with their names. */
async function postGrid(theme: Theme): Promise<void> {
  const cell = 800;
  const base64 = (file: string) => readFileSync(file).toString("base64");
  const tiles = SHOTS.map(({ slug, name, crop }) => {
    const zoom = cell / crop.width;
    return `<figure><div><img src="data:image/png;base64,${base64(join(shotsDir, `hero-${slug}-${theme}.png`))}"
      style="width:${WINDOW.width * zoom}px;margin:${-crop.y * zoom}px 0 0 ${-crop.x * zoom}px"></div>
      <figcaption>${name}</figcaption></figure>`;
  });
  const [ground, ink, line] = theme === "light" ? ["#efe8df", "#1b1830", "#d5ccc0"] : ["#100e1c", "#f1eefc", "#3b3654"];
  const font = join(
    import.meta.dirname,
    "../../web/node_modules/@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2",
  );
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 1900, height: 3400 } });
    await page.setContent(`<style>
      @font-face { font-family: Figtree; font-weight: 300 900; src: url(data:font/woff2;base64,${base64(font)}) }
      body { margin: 0 }
      main { display: inline-grid; grid-template-columns: repeat(2, ${cell}px); gap: 56px 48px; padding: 64px; background: ${ground} }
      figure { margin: 0 }
      div { height: ${Math.round(cell * HEIGHT)}px; overflow: hidden; border-radius: 20px; outline: 2px solid ${line} }
      img { display: block }
      figcaption { margin-top: 18px; color: ${ink}; font: 600 32px/1.3 Figtree; text-align: center }
    </style><main>${tiles.join("")}</main>`);
    await page.evaluate(() => document.fonts.ready);
    await page.locator("main").screenshot({ path: join(shotsDir, `hero-grid-${theme}.png`) });
  } finally {
    await browser.close();
  }
}

mkdirSync(outDir, { recursive: true });
process.env.GDK_SCALE = String(SCALE);
// The app runs `claude` from PATH: the scripted agent goes first.
process.env.DEMO_AGENT_VERSION = "Claude Code";
process.env.PATH = `${join(import.meta.dirname, "bin")}:${process.env.PATH}`;
const site = await serveWebPage();
for (const theme of process.env.HERO_THEME ? [process.env.HERO_THEME as Theme] : (["light", "dark"] as const)) {
  await takeShots(theme);
  await postGrid(theme);
}
site.close();
