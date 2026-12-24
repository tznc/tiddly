// The app's native GTK menu bar and folder chooser live outside the webview,
// so the plugin cannot reach them. These helpers drive them with real X key
// events through xdotool (Linux/X11 only; run the suite under Xvfb).
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect } from "@playwright/test";

function xdo(...args: string[]): string {
  try {
    return execFileSync("xdotool", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    // `search` exits 1 when no window matches.
    return "";
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The app's visible X windows named exactly `name`. */
function windows(pid: number, name: string): string {
  return xdo("search", "--all", "--onlyvisible", "--pid", String(pid), "--name", `^${name}$`);
}

/** The ids of the app's visible X windows named exactly `name`. */
export const windowIds = (pid: number, name: string): string[] => windows(pid, name).split("\n").filter(Boolean);

/** The ids of the app's visible main windows. */
export const appWindows = (pid: number): string[] => windowIds(pid, "tiddly");

/** The first of the app's visible X windows named exactly `name`. */
async function windowNamed(pid: number, name: string): Promise<string> {
  let id = "";
  await expect
    .poll(() => (id = windows(pid, name).split("\n")[0] ?? ""), { message: `a "${name}" window opens` })
    .not.toBe("");
  return id;
}

/** Presses keys in the focused X window, one chord at a time. */
function keys(...chords: string[]): void {
  for (const chord of chords) xdo("key", "--clearmodifiers", chord);
}

/** Opens a top-level menu item from the menu bar: `menu(1, 0)` is File > Open... */
export async function menu(pid: number, menuIndex: number, itemIndex: number, window?: string): Promise<void> {
  const app = window ?? (await windowNamed(pid, "tiddly"));
  xdo("windowfocus", "--sync", app);
  // F10 opens the first menu ("tiddly"); Right moves along the bar.
  keys("F10", ...Array<string>(menuIndex).fill("Right"), ...Array<string>(itemIndex + 1).fill("Down"), "Return");
}

/**
 * Picks `dir` in the open GTK "Select Folder" dialog. It opens `dir` as the
 * first bookmark, because the dialog completes a path while it is typed.
 */
export async function chooseFolder(pid: number, dir: string): Promise<void> {
  const env = readFileSync(`/proc/${pid}/environ`, "utf8").split("\0");
  const config = env.find((entry) => entry.startsWith("XDG_CONFIG_HOME="))?.split("=")[1] ?? "";
  await windowNamed(pid, "Select Folder");
  await expect(async () => {
    // Written on each try, because GTK can miss a change while the dialog opens.
    writeFileSync(join(config, "gtk-3.0/bookmarks"), `${pathToFileURL(dir).href}\n`);
    // GTK needs time to read the bookmark, and then to open its folder.
    await pause(800);
    const dialog = windows(pid, "Select Folder");
    if (dialog) {
      xdo("windowfocus", "--sync", dialog);
      keys("alt+1");
      await pause(800);
      keys("alt+o");
      await pause(300);
    }
    expect(windows(pid, "Select Folder"), "the folder dialog closes").toBe("");
  }).toPass({ timeout: 15_000 });
}

/** Saves to `path` in the open GTK save dialog (titled `title`). */
export async function saveFile(pid: number, path: string, title = "Save File"): Promise<void> {
  const dialog = await windowNamed(pid, title);
  xdo("windowfocus", "--sync", dialog);
  // The name field has focus with the suggested name; a full path replaces it.
  keys("ctrl+a");
  xdo("type", "--delay", "5", path);
  await pause(300);
  keys("Return");
  await expect.poll(() => windows(pid, title), { message: "the save dialog closes" }).toBe("");
}

/** File > Open..., then picks `dir`: the menu path to open a wiki. */
export async function openWikiFromMenu(pid: number, dir: string): Promise<void> {
  await menu(pid, 1, 0);
  await chooseFolder(pid, dir);
}

/** Moves X input focus off the app's window and back, as switching apps does. */
export async function refocus(pid: number): Promise<void> {
  const app = await windowNamed(pid, "tiddly");
  // No window manager runs under Xvfb, so the root window takes the focus.
  xdo("windowfocus", "--sync", xdo("search", "--maxdepth", "0", ""));
  xdo("windowfocus", "--sync", app);
}

async function focusApp(pid: number): Promise<void> {
  xdo("windowfocus", "--sync", await windowNamed(pid, "tiddly"));
}

/** Quit, the last item of the first menu. */
export async function quit(pid: number): Promise<void> {
  await focusApp(pid);
  keys("F10", "Up", "Return");
}

/** Window > Reload Window, by its key. */
export async function reload(pid: number): Promise<void> {
  await focusApp(pid);
  keys("ctrl+r");
}
