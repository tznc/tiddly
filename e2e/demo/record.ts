// Records the demo video's clips (`npm run demo`; needs xvfb-run, ffmpeg and
// xdotool): the real app (`npm run build:app`) on a seeded wiki, driven with
// the real X pointer and keys while ffmpeg grabs the screen. Its agents are a
// scripted stand-in for the agent CLI (fake-agent.ts), so no model runs. Each
// clip is an MP4 and a track (track.ts) the video draws its pointer and zooms
// from. Writes web/demo/public/clips/ (or `DEMO_OUT`).
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect as baseExpect } from "@playwright/test";
import { encode, type Query, type Surface, wiki } from "../dom.ts";
import { wikiReady } from "../flows.ts";
import { type App, launch, type Running, stop } from "../harness.ts";
import { openWikiFromMenu } from "../native.ts";
import { clipArgs } from "./encode.ts";
import { ASK } from "./fake-agent.ts";
import { writePluginNotes } from "./plugin-notes.ts";
import { seed } from "./seed.ts";
import { type Log, type Point, path, type Rect, toTrack } from "./track.ts";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(process.env.DEMO_OUT ?? join(here, "../../web/demo/public/clips"));
const raw = mkdtempSync(join(tmpdir(), "tiddly-demo-"));
/** `DEMO_ONLY=files,ai` re-records just those; the others still run, unrecorded, for their state. */
const only = process.env.DEMO_ONLY?.split(",");
const expect = baseExpect.configure({ timeout: 20_000 });
/** Screen pixels per window pixel: the app runs at GDK_SCALE=2. */
const SCALE = 2;
const FPS = 30;
const [WIDTH, HEIGHT] = [1400, 900];
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const xdo = (...args: string[]) => execFileSync("xdotool", args, { encoding: "utf8" }).trim();

/** An element in the shell or the wiki iframe, found when the pointer needs it. */
type Target = { ui: Surface; q: Query };
const on = (ui: Surface, q: Query): Target => ({ ui, q });

/** Where the webview starts in the window: the native menu bar is above it. */
let top = 0;

/** The element's box in window pixels, once exactly one is visible. */
async function box({ ui, q }: Target): Promise<Rect> {
  let rect: Rect | null = null;
  await expect
    .poll(
      async () =>
        (rect = await ui.eval<Rect | null>(
          `var f = __one(${JSON.stringify(ui.scope)}, ${encode(q)});
           if (!f.el) return null;
           var r = f.el.getBoundingClientRect(), o = { left: 0, top: 0 };
           if (${JSON.stringify(ui.scope)} === 'wiki') o = __frame().getBoundingClientRect();
           return [r.left + o.left, r.top + o.top, r.width, r.height];`,
        )),
      { message: `${JSON.stringify(q)} is on screen` },
    )
    .not.toBeNull();
  const [x, y, w, h] = rect as unknown as Rect;
  return [x, y + top, w, h];
}

/** Drives the pointer and keyboard while ffmpeg records one clip. */
class Recorder {
  private at: Point = [700, 860];
  private log: Log = { pointer: [], clicks: [], focus: [] };
  private ffmpeg: ChildProcess | undefined;
  private id = "";
  private skip = false;

  async start(id: string): Promise<void> {
    this.id = id;
    this.skip = only !== undefined && !only.includes(id);
    if (this.skip) return;
    this.log = { pointer: [], clicks: [], focus: [{ at: Date.now(), rect: null }] };
    this.ffmpeg = spawn(
      "ffmpeg",
      // -copyts keeps x11grab's wall-clock timestamps, which the track lines up with.
      [
        "-v",
        "error",
        "-y",
        "-f",
        "x11grab",
        "-draw_mouse",
        "0",
        "-framerate",
        String(FPS),
        "-video_size",
        `${WIDTH * SCALE}x${HEIGHT * SCALE}`,
        "-i",
        `${process.env.DISPLAY}+0,0`,
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-crf",
        "10",
        "-copyts",
        join(raw, `${id}.mkv`),
      ],
      { stdio: ["pipe", "inherit", "inherit"] },
    );
    await sleep(600);
    this.sample();
  }

  private sample(): void {
    this.log.pointer.push({ at: Date.now(), x: this.at[0], y: this.at[1] });
  }

  /** The center of `target`. */
  async point(target: Target | Point): Promise<Point> {
    if (Array.isArray(target)) return target;
    const [x, y, w, h] = await box(target);
    return [x + w / 2, y + h / 2];
  }

  /** Glides the pointer to `target`, about 60 moves a second. */
  async move(target: Target | Point, ms = 650): Promise<void> {
    const to = await this.point(target);
    const points = path(this.at, to, Math.max(2, Math.round(ms / 16)));
    const start = Date.now();
    const moves: Promise<unknown>[] = [];
    for (const [i, p] of points.entries()) {
      // The video draws the pointer from the track, so the X pointer only
      // needs to keep up for hover states: move it every 6th step, without
      // waiting, and onto the target at the end.
      const xy = [String(Math.round(p[0] * SCALE)), String(Math.round(p[1] * SCALE))];
      if (i === points.length - 1) {
        // A late move would land after this one.
        await Promise.all(moves);
        xdo("mousemove", ...xy);
      } else if (i % 6 === 0) moves.push(once(spawn("xdotool", ["mousemove", ...xy], { stdio: "ignore" }), "exit"));
      this.at = p;
      this.sample();
      await sleep(Math.max(0, start + (i + 1) * 16 - Date.now()));
    }
  }

  async click(target: Target | Point, { ms = 650 } = {}): Promise<void> {
    await this.move(target, ms);
    await sleep(140);
    xdo("click", "1");
    this.log.clicks.push({ at: Date.now(), x: this.at[0], y: this.at[1] });
    await sleep(220);
  }

  /** Types into the control a real click focused, a key at a time. */
  async type(text: string, delay = 65): Promise<void> {
    xdo("type", "--delay", String(delay), text);
  }

  async key(name: string): Promise<void> {
    xdo("key", "--clearmodifiers", name);
  }

  /** Points the video's camera at `target` (padded), or back at the whole window. */
  async focus(target: Target | Rect | null, pad = 24): Promise<void> {
    let rect: Rect | null = null;
    if (Array.isArray(target)) rect = target;
    else if (target) {
      const [x, y, w, h] = await box(target);
      rect = [x - pad, y - pad, w + 2 * pad, h + 2 * pad];
    }
    this.log.focus.push({ at: Date.now(), rect });
  }

  /** Stops a grab that a failure cut short. */
  abort(): void {
    this.ffmpeg?.kill("SIGKILL");
  }

  /** Stops the grab and writes `<id>.mp4` and `<id>.json`, both starting at the first frame. */
  async stop(): Promise<void> {
    if (this.skip) return;
    const ffmpeg = this.ffmpeg;
    if (!ffmpeg?.stdin) throw new Error(`${this.id} is not recording`);
    ffmpeg.stdin.end("q");
    await once(ffmpeg, "exit");
    const mkv = join(raw, `${this.id}.mkv`);
    const pts = execFileSync("ffprobe", [
      "-v",
      "error",
      "-select_streams",
      "v",
      "-show_entries",
      "packet=pts_time",
      "-of",
      "csv=p=0",
      mkv,
    ])
      .toString()
      .trim()
      .split("\n")
      .map(Number);
    const startMs = Math.min(...pts) * 1000;
    const duration = Math.round((Math.max(...pts) - Math.min(...pts)) * 1000 + 1000 / FPS) / 1000;
    execFileSync("ffmpeg", clipArgs(mkv, join(outDir, `${this.id}.mp4`), FPS));
    const track = toTrack(this.log, { startMs, duration });
    writeFileSync(join(outDir, `${this.id}.json`), `${JSON.stringify(track)}\n`);
    console.log(`[demo] ${this.id}: ${duration}s`);
  }
}

const frame = (title: string) => `.tc-tiddler-frame[data-tiddler-title="${title}"]`;
/** The note written on camera; the seed has the two before it. */
const JOURNAL = "Journal 11 December";

/** Opens just `title` in the story river, off camera. */
async function show(ui: Surface, title: string): Promise<void> {
  // No editor keeps focus: a focused editor holds off changes from disk.
  await ui.eval("if (doc.activeElement) doc.activeElement.blur(); return null;");
  await ui.eval(`win.$tw.wiki.addTiddler({ title: '$:/StoryList', list: ${JSON.stringify([title])} }); return null;`);
  await expect.poll(() => ui.count({ css: frame(title) })).toBe(1);
  await sleep(800);
}

async function record(app: App, dir: string): Promise<void> {
  const r = recorder;
  const ui = wiki(app.page);
  const btn = (name: string | RegExp, scope?: string): Target =>
    on(ui, { role: "button", name, ...(scope ? { in: scope } : {}) });
  const bodyOf = (title: string) => `${frame(title)} .ProseMirror`;
  /** Waits until the app has caught up with what xdotool typed. */
  const shows = (css: string, text: string) =>
    expect.poll(() => ui.text({ css }), { message: `${css} shows ${text}` }).toContain(text);
  /** Types into the input `css`, typing it again if the busy app dropped a key. */
  const typeInto = async (css: string, text: string, delay: number) => {
    const value = () =>
      ui.eval<string>(`var el = doc.querySelector(${JSON.stringify(css)}); return el ? el.value : "";`);
    for (let attempt = 0; attempt < 3; attempt++) {
      await r.type(text, delay);
      const ok = await expect
        .poll(value, { timeout: 3000 })
        .toBe(text)
        .then(
          () => true,
          () => false,
        );
      if (ok) return;
      // Clears the field the way React sees typing, then types it again.
      await ui.eval(
        `var el = doc.querySelector(${JSON.stringify(css)}); el.focus();
         Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set.call(el, "");
         el.dispatchEvent(new win.Event("input", { bubbles: true })); return null;`,
      );
      await expect.poll(value).toBe("");
      await sleep(400);
    }
    throw new Error(`${css} did not take "${text}": it holds "${await value()}"`);
  };
  /** Waits for a tiddler an agent wrote to reach the wiki from disk. */
  const landed = (title: string) =>
    expect
      .poll(() => ui.eval<boolean>(`return win.$tw.wiki.tiddlerExists(${JSON.stringify(title)});`), {
        message: `${title} reaches the wiki`,
        timeout: 180_000,
      })
      .toBe(true);
  await show(ui, "Reading list");

  // A rough journal note, written in the rich editor and saved as a Markdown file.
  await r.start("files");
  await sleep(800);
  await r.click(btn("New…"));
  await r.click(on(ui, { role: "menuitem", name: "Note" }));
  await r.click(on(ui, { css: `${frame("Untitled")} .tc-title` }));
  // Selects the title as a double click would, without a modifier key racing
  // the typing, once the click has focused it.
  const title = JSON.stringify(`${frame("Untitled")} .tc-title`);
  await expect
    .poll(() =>
      ui.eval<boolean>(
        `var el = doc.querySelector(${title}), at = doc.activeElement;
         if (!el || !at || !(at === el || el.contains(at))) return false;
         if (at.select) at.select(); else { var range = doc.createRange(); range.selectNodeContents(el);
           var sel = win.getSelection(); sel.removeAllRanges(); sel.addRange(range); }
         return true;`,
      ),
    )
    .toBe(true);
  await r.type(JOURNAL);
  await r.key("Return");
  await expect.poll(() => ui.count({ css: frame(JOURNAL) })).toBe(1);
  await r.click(on(ui, { css: bodyOf(JOURNAL) }));
  await r.focus(on(ui, { css: frame(JOURNAL) }), 40);
  await sleep(600);
  // Each sentence waits for the editor to show it: keys sent while the app is
  // busy saving can be lost.
  for (const sentence of ["Started the Anarres glossary.", " Ask Ana about A Psalm for the Wild-Built."]) {
    await r.type(sentence);
    await shows(bodyOf(JOURNAL), sentence.trim());
  }
  await r.move([1000, 560], 900);
  await sleep(1500);
  await r.stop();
  await expect.poll(() => existsSync(join(dir, "tiddlers", `${JOURNAL}.md`)), "the note is a .md file").toBe(true);

  // The agent, asked from the dock: the orchestrator's chat sits in the expanded panel.
  await show(ui, "Reading list");
  await r.start("ai");
  await sleep(1000);
  await r.click(on(ui, { css: "button[aria-expanded]", text: "AI Agents" }));
  const orchestrator = "[role=group][aria-label=Orchestrator]";
  const input = `${orchestrator} textarea`;
  await r.click(on(ui, { css: input }), { ms: 800 });
  await r.focus(on(ui, { css: orchestrator }), 160);
  await sleep(500);
  await typeInto(input, ASK, 60);
  await r.click(btn("Send", orchestrator), { ms: 700 });
  await r.move([560, 420], 1400);
  await landed("Week 50");
  // The reply streams in after the last write.
  await expect.poll(() => ui.count({ css: `${orchestrator} [aria-label=Working]` }), { timeout: 120_000 }).toBe(0);
  await sleep(1500);
  await r.focus(null);
  await show(ui, "Week 50");
  await r.focus(on(ui, { css: frame("Week 50") }), 40);
  await sleep(3000);
  await r.stop();

  // The workshop: a new plugin, and a line of JSX its preview shows at once.
  await ui.click({ css: "button[aria-expanded=true]", text: "AI Agents" });
  await show(ui, "$:/plugins/tiddly-app-workshop/ui/WorkshopView");
  await r.start("workshop");
  await sleep(800);
  await r.click(on(ui, { css: "#workshop-new" }));
  await typeInto("#workshop-new", "Reading list", 60);
  await r.click(btn("Create plugin"));
  const code = ".cm-content";
  await expect.poll(() => ui.count({ css: code })).toBe(1);
  await expect.poll(() => ui.count({ text: "Starting the preview…" })).toBe(0);
  await r.focus([225, 60, 1175, 755]);
  await sleep(1800);
  await r.click(on(ui, { css: ".cm-line", text: /^\s*<div>$/ }), { ms: 900 });
  await r.key("End");
  await r.key("Return");
  // The editor closes the tag itself.
  await r.type("<h2>{titles.length} books", 90);
  await shows(code, "<h2>{titles.length} books</h2>");
  await r.move([1180, 420], 900);
  await sleep(3000);
  // The page says so when the code on screen is not the code that runs.
  await expect.poll(() => ui.count({ text: "Showing the last version that worked." })).toBe(0);
  await r.stop();

  // Three of the built-in plugins: the calendar, a board found from the palette, and the graph.
  await show(ui, "Reading list");
  await r.start("plugins");
  await sleep(800);
  await r.click(on(ui, { css: '[data-tiddly-part="sidebar:calendar"] button' }));
  await box(on(ui, { css: '[data-tiddly-part="calendar:tabs"]' }));
  await sleep(2500);
  await r.click(btn("Open command menu"));
  await box(on(ui, { css: "[role=dialog] input" }));
  await sleep(800); // the window paints a beat after the DOM changes
  await r.type("Book club", 100);
  await expect.poll(() => ui.count({ role: "option", name: /^Book club/ })).toBe(1);
  await sleep(1200); // text matches arrive after title matches, and move the rows
  await r.click(on(ui, { role: "option", name: /^Book club/ }), { ms: 900 });
  await box(on(ui, { css: frame("Book club") }));
  await r.focus(on(ui, { css: frame("Book club") }), 40);
  await sleep(2500);
  await r.focus(null);
  await r.click(btn("Graph view"), { ms: 900 });
  await box(on(ui, { css: ".tiddly-graph-page" }));
  await sleep(3500);
  await r.stop();
}

mkdirSync(outDir, { recursive: true });
// WebKitGTK renders at 2x, so the 1080p video shows the clips at full resolution.
process.env.GDK_SCALE = String(SCALE);
// The app runs `claude` from PATH: the scripted agent goes first.
process.env.PATH = `${join(import.meta.dirname, "bin")}:${process.env.PATH}`;
const recorder = new Recorder();
let running: Running | undefined;
let failed = false;
try {
  running = await launch("demo");
  const pid = running.proc.pid as number;
  const dir = join(running.root, "Field notes");
  seed(dir);
  writePluginNotes(dir);
  await openWikiFromMenu(pid, dir);
  const app: App = { page: running.page, root: running.root, pid, folder: () => "", log: () => "" };
  await wikiReady(app, dir);
  const win = xdo("search", "--onlyvisible", "--pid", String(pid), "--name", "^tiddly$").split("\n")[0] ?? "";
  xdo("windowsize", "--sync", win, String(WIDTH * SCALE), String(HEIGHT * SCALE));
  xdo("windowmove", "--sync", win, "0", "0");
  xdo("windowfocus", "--sync", win);
  await sleep(1500);
  top = HEIGHT - (await running.page.evaluate<number>("innerHeight"));
  await record(app, dir);
  console.log(`wrote the demo clips to ${outDir}`);
} catch (error) {
  failed = true;
  console.error(error);
  const failure = resolve(here, "../test-results/demo/failure.png");
  mkdirSync(dirname(failure), { recursive: true });
  try {
    // ffmpeg is on the runner already (the clips use it); ImageMagick is not.
    execFileSync("ffmpeg", [
      "-y",
      "-loglevel",
      "error",
      "-f",
      "x11grab",
      "-i",
      `${process.env.DISPLAY}+0,0`,
      "-frames:v",
      "1",
      failure,
    ]);
  } catch (shotError) {
    console.error("failure screenshot failed:", shotError);
  }
} finally {
  recorder.abort();
  await stop(running);
}
process.exit(failed ? 1 : 0);
