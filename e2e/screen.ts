// Whole-screen captures for specs that run more than one app: the X root
// window, so the shot shows the real native windows side by side. Run under
// Xvfb with a screen wide enough for both, e.g. -screen 0 2600x880x24.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "@playwright/test";
import type { TauriPage } from "@srsholmes/tauri-playwright";
import { shotsDir } from "./env.ts";

export const WINDOW = { width: 1280, height: 860, gap: 20 };

function xdo(...args: string[]): string {
  try {
    return execFileSync("xdotool", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

/** The app windows on screen, as xdotool ids. */
async function appWindows(count: number): Promise<string[]> {
  let ids: string[] = [];
  await expect
    .poll(() => (ids = xdo("search", "--onlyvisible", "--name", "^tiddly$").split("\n").filter(Boolean)).length, {
      message: `${count} app windows are on screen`,
    })
    .toBeGreaterThanOrEqual(count);
  return ids;
}

/**
 * Sizes the apps' windows and lines them up left to right in `apps` order.
 * Each app reports its own window position (`screenX`), which is what decides
 * the order: xdotool's pid lookup is not reliable for these windows.
 */
export async function sideBySide(apps: { page: TauriPage }[]): Promise<void> {
  const ids = await appWindows(apps.length);
  const slot = (i: number) => i * (WINDOW.width + WINDOW.gap);
  for (const [i, id] of ids.entries()) {
    xdo("windowsize", "--sync", id, String(WINDOW.width), String(WINDOW.height));
    xdo("windowmove", "--sync", id, String(slot(i)), "0");
  }
  const at = () => Promise.all(apps.map((app) => app.page.evaluate<number>("window.screenX")));
  await expect
    .poll(async () => (await at()).sort((a, b) => a - b), { message: "the windows move" })
    .toEqual(apps.map((_, i) => slot(i)));
  // Window ids[j] sits in slot j. Move each app's window to the app's slot.
  const moves = (await at()).map((x, i) => [ids[x / (WINDOW.width + WINDOW.gap)], slot(i)] as const);
  for (const [id, x] of moves) if (id) xdo("windowmove", "--sync", id, String(x), "0");
  await expect.poll(at, { message: "each app sits in its slot" }).toEqual(apps.map((_, i) => slot(i)));
}

const screenSize = (count: number) => ({
  width: count * WINDOW.width + (count - 1) * WINDOW.gap,
  height: WINDOW.height,
});

/** Saves `<name>.png` of the whole screen and `<name>.json` with up to three claims. */
export async function captureScreen(
  name: string,
  expectations: string[],
  apps = 2,
  screenHeight = WINDOW.height,
): Promise<string> {
  if (expectations.length === 0 || expectations.length > 3) throw new Error("give one to three expectations");
  // The X root shows what each webview last painted; give both a frame to catch up.
  await new Promise((resolve) => setTimeout(resolve, 700));
  mkdirSync(shotsDir, { recursive: true });
  const png = join(shotsDir, `${name}.png`);
  const { width } = screenSize(apps);
  execFileSync("import", ["-window", "root", "-crop", `${width}x${screenHeight}+0+0`, "+repage", png]);
  writeFileSync(join(shotsDir, `${name}.json`), `${JSON.stringify({ name, expectations }, null, 2)}\n`);
  return png;
}

/** Records the screen to `<name>.mp4` until the returned function is called. */
export function record(name: string, apps = 2): () => Promise<void> {
  mkdirSync(shotsDir, { recursive: true });
  const { width, height } = screenSize(apps);
  const ffmpeg: ChildProcess = spawn(
    "ffmpeg",
    [
      "-y",
      "-loglevel",
      "error",
      "-f",
      "x11grab",
      "-framerate",
      "12",
      "-video_size",
      `${width}x${height}`,
      "-i",
      `${process.env.DISPLAY ?? ":99"}+0,0`,
      "-vf",
      "scale=iw/2:-2",
      "-pix_fmt",
      "yuv420p",
      join(shotsDir, `${name}.mp4`),
    ],
    { stdio: ["pipe", "ignore", "inherit"] },
  );
  return () =>
    new Promise((resolve) => {
      ffmpeg.once("exit", () => resolve());
      ffmpeg.stdin?.end("q");
    });
}
