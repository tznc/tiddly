// Native screenshots of the webview (WebKitGTK snapshot through the plugin),
// each with up to three plain-English claims about what it should show.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "@playwright/test";
import type { TauriPage } from "@srsholmes/tauri-playwright";
import { shotsDir } from "./env.ts";

// Finite CSS transitions and animations still running in the shell or the wiki.
const RUNNING = `(function () {
  var docs = [document], f = document.querySelector('iframe');
  if (f && f.contentDocument) docs.push(f.contentDocument);
  return docs.reduce(function (n, d) {
    return n + d.getAnimations().filter(function (a) {
      return a.playState === 'running' && isFinite(a.effect.getComputedTiming().endTime);
    }).length;
  }, 0);
})()`;

/** Waits for transitions to finish, then saves `<name>.png` and `<name>.json`. */
export async function capture(page: TauriPage, name: string, expectations: string[]): Promise<string> {
  await expect.poll(() => page.evaluate<number>(RUNNING), { message: "animations settle", timeout: 3_000 }).toBe(0);
  mkdirSync(shotsDir, { recursive: true });
  const png = join(shotsDir, `${name}.png`);
  await page.screenshot({ path: png });
  writeFileSync(join(shotsDir, `${name}.json`), `${JSON.stringify({ name, expectations }, null, 2)}\n`);
  return png;
}
