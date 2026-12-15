// Records the demo video's clips (`npm run demo`; needs xvfb-run, ffmpeg,
// xdotool and xterm): the real app (`npm run build:app`) on a seeded wiki,
// driven with the real X pointer and keys while ffmpeg grabs the screen. Each
// clip is an MP4 and a track (track.ts) the video draws its pointer and zooms
// from. Writes web/demo/public/clips/ (or `DEMO_OUT`).
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect as baseExpect } from "@playwright/test";
import { encode, type Query, type Surface, wiki } from "../dom.ts";
import { wikiReady } from "../flows.ts";
import { type App, launch, type Running, stop } from "../harness.ts";
import { openWikiFromMenu, refocus } from "../native.ts";
import { clipArgs } from "./encode.ts";
import { seed } from "./seed.ts";
import { type Log, type Point, path, type Rect, toTrack } from "./track.ts";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(process.env.DEMO_OUT ?? join(here, "../../web/demo/public/clips"));
const raw = mkdtempSync(join(tmpdir(), "tiddly-demo-"));
/** `DEMO_ONLY=note,graph` re-records just those; the others still run, unrecorded, for their state. */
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
      ["-v", "error", "-y", "-f", "x11grab", "-draw_mouse", "0", "-framerate", String(FPS),
        "-video_size", `${WIDTH * SCALE}x${HEIGHT * SCALE}`, "-i", `${process.env.DISPLAY}+0,0`,
        "-c:v", "libx264", "-preset", "ultrafast", "-crf", "10", "-copyts", join(raw, `${id}.mkv`)],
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
    const pts = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v",
      "-show_entries", "packet=pts_time", "-of", "csv=p=0", mkv]).toString().trim().split("\n").map(Number);
    const startMs = Math.min(...pts) * 1000;
    const duration = Math.round((Math.max(...pts) - Math.min(...pts)) * 1000 + 1000 / FPS) / 1000;
    execFileSync("ffmpeg", clipArgs(mkv, join(outDir, `${this.id}.mp4`), FPS));
    const track = toTrack(this.log, { startMs, duration });
    writeFileSync(join(outDir, `${this.id}.json`), `${JSON.stringify(track)}\n`);
    console.log(`[demo] ${this.id}: ${duration}s`);
  }
}

const frame = (title: string) => `.tc-tiddler-frame[data-tiddler-title="${title}"]`;
const RIVER: Rect = [216, 64, 880, 836];

/** Opens just `title` in the story river, off camera. */
async function show(ui: Surface, title: string): Promise<void> {
  // No editor keeps focus: a focused editor holds off changes from disk.
  await ui.eval("if (doc.activeElement) doc.activeElement.blur(); return null;");
  await ui.eval(`win.$tw.wiki.addTiddler({ title: '$:/StoryList', list: ${JSON.stringify([title])} }); return null;`);
  await expect.poll(() => ui.count({ css: frame(title) })).toBe(1);
  await sleep(800);
}

/** An xterm over the bottom of the river, in the wiki folder, for the folder clip. */
async function terminal(dir: string): Promise<{ id: string; rect: Rect; close: () => void }> {
  const rc = join(raw, "bashrc");
  writeFileSync(rc, "PS1='Field notes $ '\n");
  const term = spawn(
    "xterm",
    ["-T", "demo-term", "-fa", "DejaVu Sans Mono", "-fs", "18", "-bg", "#1d1c2e", "-fg", "#f3ede4",
      "-cr", "#b9a8e6", "-b", "24", "-bw", "0", "-geometry", "64x20+1080+800", "-e", "bash", "--rcfile", rc, "-i"],
    { cwd: dir, stdio: "ignore" },
  );
  // --sync waits for the window to map.
  const id = execFileSync("xdotool", ["search", "--sync", "--name", "^demo-term$"], { encoding: "utf8", timeout: 15_000 })
    .trim()
    .split("\n")[0];
  if (!id) throw new Error("the terminal did not open");
  const geometry = Object.fromEntries(
    xdo("getwindowgeometry", "--shell", id).split("\n").map((line) => line.split("=") as [string, string]),
  );
  const rect = (["X", "Y", "WIDTH", "HEIGHT"] as const).map((k) => Number(geometry[k]) / SCALE) as Rect;
  return { id, rect, close: () => term.kill() };
}

async function record(app: App, dir: string): Promise<void> {
  const r = recorder;
  const ui = wiki(app.page);
  const btn = (name: string | RegExp, scope?: string): Target =>
    on(ui, { role: "button", name, ...(scope ? { in: scope } : {}) });
  /** A view in the wiki's sidebar. */
  const nav = (text: string | RegExp): Target => on(ui, { css: "[data-sidebar=menu-button]", text });
  const bodyOf = (title: string) => `${frame(title)} .ProseMirror`;
  /** Waits until the app has caught up with what xdotool typed. */
  const shows = (css: string, text: string) =>
    expect.poll(() => ui.text({ css }), { message: `${css} shows ${text}` }).toContain(text);
  await show(ui, "Reading list");

  // A new note, titled and written in the rich editor, saved as its own file.
  await r.start("note");
  await r.click(btn("New note"));
  await r.focus(RIVER, 0);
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
  await r.type("Week 50");
  await r.key("Return");
  await expect.poll(() => ui.count({ css: frame("Week 50") })).toBe(1);
  await r.click(on(ui, { css: bodyOf("Week 50") }));
  await r.focus(on(ui, { css: frame("Week 50") }), 12);
  await sleep(400);
  // Each line waits for the editor to show it: keys sent while the app is
  // busy saving can be lost.
  await r.type("Lunch with Ana. Next up:");
  await shows(bodyOf("Week 50"), "Next up:");
  await r.key("Return");
  await r.click(btn("Bullet List", frame("Week 50")), { ms: 450 });
  await r.type("Return Piranesi");
  await shows(bodyOf("Week 50"), "Return Piranesi");
  await r.key("Return");
  await r.type("Finish the glossary");
  await shows(bodyOf("Week 50"), "Finish the glossary");
  await sleep(900);
  await r.stop();

  // The note on disk: its own .tid file in the wiki folder, read from a terminal.
  await show(ui, "Week 50");
  const term = await terminal(dir);
  await sleep(800);
  await r.start("folder");
  const [tx, ty, tw, th] = term.rect;
  await r.focus([tx - 16, ty - 16, tw + 32, th + 32]);
  await r.move([tx + tw - 60, ty + th - 40], 600);
  xdo("windowfocus", "--sync", term.id);
  await r.type("ls tiddlers | grep -v '\\$'", 45);
  await r.key("Return");
  await sleep(1500);
  await r.type("cat 'tiddlers/Week 50.tid'", 45);
  await r.key("Return");
  await sleep(2600);
  await r.stop();
  term.close();
  await refocus(app.pid);

  // The command palette: search titles and text, then jump to a note.
  await show(ui, "Reading list");
  await r.start("palette");
  await r.move([700, 520], 500);
  await r.key("ctrl+k");
  const palette = on(ui, { role: "dialog", name: "Command Menu" });
  await box(palette);
  await sleep(600); // the window paints a beat after the DOM changes
  await r.focus(palette, 30);
  await sleep(300);
  await r.type("glossary", 90);
  await expect.poll(() => ui.count({ role: "option", name: /^Anarres glossary/ })).toBe(1);
  await sleep(900);
  await r.click(on(ui, { role: "option", name: /^Anarres glossary/ }));
  await r.focus(null);
  await expect.poll(() => ui.count({ css: frame("Anarres glossary") })).toBe(1);
  await sleep(2200);
  await r.stop();

  // Version history: two saved edits, then compare and restore.
  await show(ui, "Reading list");
  for (const line of [" Ana lent it.", " Due back in January."]) {
    await ui.caretAtEnd({ css: bodyOf("Reading list") });
    await ui.type(line);
    await sleep(2500);
  }
  await r.start("history");
  await r.click(btn("Version history", frame("Reading list")));
  const dialog = on(ui, { role: "dialog" });
  // The dialog zooms in and grows once its versions load.
  await box(on(ui, { css: "[aria-label=Versions]" }));
  await sleep(600);
  await r.focus(dialog, 12);
  await sleep(500);
  await r.click(btn("Changes"));
  await sleep(1800);
  await r.click(on(ui, { css: "[aria-label=Versions] li:last-child button" }));
  await sleep(1400);
  await r.click(btn("Restore this version"));
  await expect.poll(() => ui.count({ role: "button", name: "Restored" })).toBeGreaterThan(0);
  await sleep(1800);
  await r.key("Escape");
  await r.focus(null);
  await sleep(700);
  await r.stop();

  // Views: Journal and Calendar, from the sidebar.
  await show(ui, "Reading list");
  await r.start("views");
  await r.click(nav("Journal"));
  await sleep(1800);
  await r.click(nav("Calendar"));
  await sleep(3000);
  await r.stop();

  // Reminders: typed in plain words, kept in the wiki.
  // The view opens off camera: the save that follows re-renders it, and
  // would clear the field mid-word.
  await ui.click({ css: "[data-sidebar=menu-button]", text: "Reminders" });
  const remind = on(ui, { css: "textarea[placeholder^='Remind me to']" });
  await box(remind);
  await sleep(3000);
  await r.start("reminders");
  await r.focus([216, 64, 880, 330], 0);
  const text = "Return Piranesi to Ana";
  await r.click(remind, { ms: 450 });
  await sleep(500);
  await r.type(text);
  // The field holds all of it before the chip saves it.
  await expect
    .poll(() => ui.eval<string>("var el = doc.querySelector(\"textarea[placeholder^='Remind me to']\"); return el ? el.value : '';"))
    .toBe(text);
  // A preset chip saves the reminder with its time.
  await r.click(btn("Tomorrow morning"));
  await expect.poll(() => ui.count({ text })).toBeGreaterThan(0);
  await sleep(2600);
  await r.stop();

  // Trash: a deleted note is kept, and restored from the Trash view.
  await show(ui, "Piranesi");
  await r.start("trash");
  await r.click(btn("Move to trash", frame("Piranesi")));
  await expect.poll(() => ui.count({ css: frame("Piranesi") })).toBe(0);
  await sleep(500);
  await r.click(nav("Trash"));
  await expect.poll(() => ui.count({ css: ".tiddly-trash-table td", text: "Piranesi" })).toBe(1);
  await r.focus(on(ui, { css: ".tiddly-trash-table" }), 40);
  await sleep(900);
  await r.click(btn("Restore", ".tiddly-trash-table"));
  await expect.poll(() => ui.count({ css: ".tiddly-trash-empty" })).toBe(1);
  await sleep(1200);
  await r.stop();
}

mkdirSync(outDir, { recursive: true });
// WebKitGTK renders at 2x, so the 1080p video shows the clips at full resolution.
process.env.GDK_SCALE = String(SCALE);
const recorder = new Recorder();
let running: Running | undefined;
let failed = false;
try {
  running = await launch("demo");
  const pid = running.proc.pid as number;
  const dir = join(running.root, "Field notes");
  seed(dir);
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
    execFileSync("import", ["-window", "root", failure]);
  } catch (shotError) {
    console.error("failure screenshot failed:", shotError);
  }
} finally {
  recorder.abort();
  await stop(running);
}
process.exit(failed ? 1 : 0);
