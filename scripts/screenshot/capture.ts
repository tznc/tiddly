// Rasterizes a live jsdom Document into a PNG via headless Chromium.
//
// jsdom renders no pixels: it only builds a DOM. This module serializes that DOM
// (real markup, real inline styles set by React/Radix at runtime) plus the app's
// actually-compiled CSS (see build-css.mjs) into a standalone HTML file, then hands
// it to Chromium purely to paint it. The DOM state under test — and whether it's
// correct — is still proven by the spec's own `screen.findBy*`/`expect` calls;
// this only produces the picture a human reviews afterward.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium, type Browser } from "playwright-core";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..");
const outputDir = join(here, ".generated");
const compiledCssPath = join(outputDir, "app.css");

let cachedCss: string | null = null;
function loadCompiledCss(): string {
  if (cachedCss === null) {
    if (!existsSync(compiledCssPath)) {
      throw new Error(
        `[screenshot] ${compiledCssPath} not found. Run \`npm run screenshot:css\` first (or \`npm run screenshot\`, which does it for you).`,
      );
    }
    cachedCss = readFileSync(compiledCssPath, "utf8");
  }
  return cachedCss;
}

/** Override with PLAYWRIGHT_CHROMIUM_PATH; otherwise scan PLAYWRIGHT_BROWSERS_PATH for a
 *  pre-installed Chromium (this repo's sandboxed CI environments set this instead of running
 *  `playwright install`); otherwise fall back to playwright-core's own default resolution. */
function resolveChromiumExecutable(): string | undefined {
  if (process.env.PLAYWRIGHT_CHROMIUM_PATH) return process.env.PLAYWRIGHT_CHROMIUM_PATH;
  const browsersPath = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (!browsersPath || !existsSync(browsersPath)) return undefined;
  const revisionDirs = readdirSync(browsersPath).filter(
    (name) => name.startsWith("chromium-") && !name.includes("headless_shell"),
  );
  for (const dir of revisionDirs) {
    const candidates = [
      join(browsersPath, dir, "chrome-linux", "chrome"),
      join(browsersPath, dir, "chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium"),
      join(browsersPath, dir, "chrome-win", "chrome.exe"),
    ];
    const found = candidates.find((path) => existsSync(path));
    if (found) return found;
  }
  return undefined;
}

let browserPromise: Promise<Browser> | null = null;
function getBrowser(): Promise<Browser> {
  if (!browserPromise) {
    browserPromise = chromium.launch({ executablePath: resolveChromiumExecutable() });
  }
  return browserPromise;
}

/** The shared headless Chromium, for specs that drive a page themselves. */
export const screenshotBrowser = (): Promise<Browser> => getBrowser();

/** Writes a PNG a spec produced itself, with its expectations manifest, next to the captures. */
export function writeCapture(name: string, png: Buffer, expectations: string[]): void {
  if (expectations.length === 0 || expectations.length > 3) {
    throw new Error(`writeCapture("${name}"): give 1 to 3 expectations`);
  }
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(join(outputDir, `${name}.png`), png);
  writeFileSync(
    join(outputDir, `${name}.json`),
    JSON.stringify({ name, expectations, capturedAt: new Date().toISOString() }, null, 2),
    "utf8",
  );
}

/** Closes the shared browser instance. Call once from a suite's `afterAll`. */
export async function closeScreenshotBrowser(): Promise<void> {
  if (browserPromise) {
    const browser = await browserPromise;
    await browser.close();
    browserPromise = null;
  }
}

export type CaptureOptions = {
  /** PNG + manifest basename. Name it `<slug>-<NN>-<what-it-shows>`. */
  name: string;
  /**
   * Plain-English claims a reviewer should be able to confirm by *looking at the image*
   * (layout, copy, which element is visible/highlighted). Not code assertions — keep the
   * real `screen.findBy*`/`expect` calls in the spec too; these are a human's checklist for
   * step 5 of the app-qa skill. 1-3 items: a screenshot needing more is showing more than
   * one thing and should be split into a second capture.
   */
  expectations: string[];
  /** file:// base for resolving relative asset URLs in the captured markup. Defaults to `public/`. */
  baseHref?: string;
  /** Viewport size for the capture. Defaults to 1280x800. */
  viewport?: { width: number; height: number };
};

/**
 * Serializes `doc` (the top-level app document, or an `iframe.contentDocument` for wiki-side
 * UI) into a standalone HTML file with the app's real compiled CSS inlined, rasterizes it with
 * headless Chromium, and writes `<name>.png` plus a `<name>.json` manifest recording
 * `expectations` next to it under `scripts/screenshot/.generated/`.
 */
const escapeAttribute = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
const attributesOf = (element: Element | null) =>
  Array.from(element?.attributes ?? [], (attr) => ` ${attr.name}="${escapeAttribute(attr.value)}"`).join("");

/** The body's HTML with each checkbox and radio's live `checked` state written as an attribute:
 *  React sets `checked` as a property only, which `innerHTML` drops. Works on a clone. */
const bodyHtml = (doc: Document) => {
  if (!doc.body) return "";
  const clone = doc.body.cloneNode(true) as HTMLElement;
  const live = doc.body.querySelectorAll("input");
  clone.querySelectorAll("input").forEach((input, index) => {
    input.toggleAttribute("checked", (live[index] as HTMLInputElement).checked);
  });
  return clone.innerHTML;
};

/** A standalone HTML page for `doc`: its head and body, with the html and body attributes kept
 *  (the theme's .dark class, data-theme, TiddlyWiki's body.tc-body), plus the compiled app CSS. */
export function serializeDocument(doc: Document, options: { css: string; baseHref: string }): string {
  return `<!doctype html>
<html${attributesOf(doc.documentElement)}>
<head>
<meta charset="utf-8">
<base href="${options.baseHref}">
<style>${options.css}</style>
${doc.head?.innerHTML ?? ""}
</head>
<body${attributesOf(doc.body)}>${bodyHtml(doc)}</body>
</html>`;
}

export async function captureDocument(doc: Document, options: CaptureOptions): Promise<void> {
  const { name, expectations, baseHref, viewport = { width: 1280, height: 800 } } = options;
  if (expectations.length === 0) {
    throw new Error(`captureDocument("${name}"): expectations must not be empty`);
  }
  if (expectations.length > 3) {
    throw new Error(
      `captureDocument("${name}"): at most 3 expectations, got ${expectations.length} — take a second, separately named capture instead`,
    );
  }

  mkdirSync(outputDir, { recursive: true });

  const resolvedBase = baseHref ?? pathToFileURL(`${join(repoRoot, "public")}/`).href;
  const html = serializeDocument(doc, { css: loadCompiledCss(), baseHref: resolvedBase });

  const tmpDir = mkdtempSync(join(tmpdir(), "tiddly-screenshot-"));
  const tmpHtmlPath = join(tmpDir, "capture.html");
  writeFileSync(tmpHtmlPath, html, "utf8");

  const browser = await getBrowser();
  const page = await browser.newPage({ viewport });
  try {
    await page.goto(pathToFileURL(tmpHtmlPath).href, { waitUntil: "load" });
    const pngPath = join(outputDir, `${name}.png`);
    await page.screenshot({ path: pngPath, fullPage: true });
    const manifestPath = join(outputDir, `${name}.json`);
    writeFileSync(
      manifestPath,
      JSON.stringify({ name, expectations, capturedAt: new Date().toISOString() }, null, 2),
      "utf8",
    );
    console.log(`[screenshot] captured ${name} -> ${pngPath}`);
  } finally {
    await page.close();
  }
}
