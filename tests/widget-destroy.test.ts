import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** First-party TiddlyWiki widget sources (plugins and the shell). */
const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });

/**
 * TiddlyWiki 5.4 removes a widget's DOM nodes inside the base `destroy()` (also on `refreshSelf()`).
 * A widget that overrides `destroy()` without calling the base leaves its container behind on
 * every re-render, so widgets clean up in `onDestroy()`, which the base `destroy()` calls.
 */
describe("widget cleanup", () => {
  it("uses onDestroy, or hands destroy on to TiddlyWiki's base destroy", () => {
    const offenders: string[] = [];
    for (const file of [...sources("src/wiki/plugins"), ...sources("src/wiki/template-src")]) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(/^ {2}destroy\(([^)]*)\)(?:: void)? \{\n([\s\S]*?)^ {2}\}/gm)) {
        if (!/BaseWidget\.prototype\.destroy|super\.destroy\(options\)/.test(match[2])) {
          offenders.push(`${file}:${text.slice(0, match.index).split("\n").length}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
