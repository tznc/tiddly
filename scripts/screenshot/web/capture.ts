// The website's QA screenshot helper, ported from treq's e2e/desktop/qa/capture.ts.
// `capture` writes `<name>-<theme>.png` and `<name>-<theme>.json` (what a reviewer checks on the
// picture) into QA_OUT, default `.shots/` next to this file. The theme is the page's `<html data-theme>`.
// `npm run qa:gallery` turns the folder into a page to publish as an Artifact.
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Page } from "@playwright/test";

export const outDir = resolve(process.env.QA_OUT ?? join(import.meta.dirname, ".shots"));

export interface Capture {
  /** `<area>-<NN>-<what-it-shows>`; the theme is added. */
  name: string;
  /** One to three visual claims a reviewer checks on the PNG. */
  expectations: string[];
  /** A title for the gallery; defaults to the file name. */
  title?: string;
  /** A known issue the shot shows. */
  issue?: string;
  /** Capture the whole page, not only the viewport. */
  fullPage?: boolean;
}

export const shotName = (name: string, theme: string): string =>
  /-(dark|light)$/.test(name) ? name : `${name}-${theme}`;

export const manifest = (shot: Capture, file: string) => {
  if (shot.expectations.length < 1 || shot.expectations.length > 3) {
    throw new Error(`${shot.name}: give one to three expectations`);
  }
  return {
    file,
    title: shot.title ?? file.replace(/\.png$/, ""),
    what_to_check: shot.expectations,
    ...(shot.issue ? { issue: shot.issue } : {}),
  };
};

/** Takes the shot and records what to check on it. Returns the PNG's name. */
export const capture = async (page: Page, shot: Capture): Promise<string> => {
  const theme = (await page.evaluate(() => document.documentElement.dataset.theme)) ?? "light";
  const name = shotName(shot.name, theme);
  const file = `${name}.png`;
  const record = manifest(shot, file);
  mkdirSync(outDir, { recursive: true });
  // Move the pointer off every control, so no hover state shows.
  await page.mouse.move(0, 0);
  // Wait for entrance animations, so no shot catches one half-way. Looping ones never finish.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  await page.screenshot({ path: join(outDir, file), fullPage: shot.fullPage ?? false });
  writeFileSync(join(outDir, `${name}.json`), `${JSON.stringify(record, null, 2)}\n`);
  return file;
};
