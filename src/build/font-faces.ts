import { readFileSync } from "node:fs";
import path from "node:path";

// One woff2 `src` in a Fontsource stylesheet, plus the woff fallback some of them list after it.
const WOFF2_SRC =
  /src:\s*url\((['"]?)([^)'"]+\.woff2)\1\)\s*format\((['"])(woff2(?:-variations)?)\3\)(?:,\s*url\([^)]+\.woff\)\s*format\(['"]woff['"]\))?/g;

/** Inlines each woff2 `src` as a data URL, so the wiki HTML needs no font files on disk. */
export const inlineFontFaces = (
  css: string,
  cssDir: string,
  readFile: (file: string) => Buffer = (file) => readFileSync(file),
): string =>
  css.replace(WOFF2_SRC, (_match, _quote, rel: string, _formatQuote, format: string) => {
    const data = readFile(path.resolve(cssDir, rel)).toString("base64");
    return `src: url(data:font/woff2;base64,${data}) format("${format}")`;
  });

/** Reads a Fontsource stylesheet and returns it with its fonts inlined. */
export const inlineFontsourceCss = (stylesheetPath: string): string =>
  inlineFontFaces(readFileSync(stylesheetPath, "utf8"), path.dirname(stylesheetPath));
