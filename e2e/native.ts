// The app's native GTK menu bar and folder chooser live outside the webview,
// so the plugin cannot reach them. These helpers drive them with real X key
// events through xdotool (Linux/X11 only; run the suite under Xvfb).
import { execFileSync } from "node:child_process";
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

/** The ids of the app's visible main windows. */
export const appWindows = (pid: number): string[] => windows(pid, "tiddly").split("\n").filter(Boolean);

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

/** Picks `dir` in the open GTK "Select Folder" dialog. */
export async function chooseFolder(pid: number, dir: string): Promise<void> {
  const dialog = await windowNamed(pid, "Select Folder");
  xdo("windowfocus", "--sync", dialog);
  // The chooser starts in "Recent", which has no current folder to select.
  keys("alt+Home", "ctrl+l");
  // GTK then completes the empty location to what the names in the home folder
  // share, such as ".", and does not always select it. Type over it.
  await pause(800);
  keys("ctrl+a");
  // A trailing slash makes Return open the folder. GTK may append the only
  // subfolder as a selected completion; Delete drops it.
  xdo("type", "--delay", "5", `${dir.replace(/\/$/, "")}/`);
  await pause(800);
  keys("Delete", "Return");
  await pause(800);
  // With the location empty and no row selected, Open picks the folder
  // shown, not one of its subfolders.
  keys("ctrl+l", "ctrl+a", "BackSpace", "alt+o");
  await expect.poll(() => windows(pid, "Select Folder"), { message: "the folder dialog closes" }).toBe("");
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
