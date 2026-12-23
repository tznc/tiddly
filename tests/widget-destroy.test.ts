import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });

/* Widgets clean up in onDestroy(), since overriding destroy() without the base leaks DOM on re-render. */
describe("widget cleanup", () => {
  it("uses onDestroy, or hands destroy on to TiddlyWiki's base destroy", () => {
    const offenders: string[] = [];
    for (const file of [...sources("src/wiki/plugins"), ...sources("src/wiki/template-src")]) {
      const text = readFileSync(file, "utf8");
      const methods = text.matchAll(/^( *)destroy\([^)]*\)(?:: void)? \{\n([\s\S]*?)^\1\}/gm);
      const assigned = text.matchAll(/^( *)\w+\.prototype\.destroy = ([\s\S]*?)(?:^\1\};|;$)/gm);
      for (const match of [...methods, ...assigned]) {
        if (!/BaseWidget\.prototype\.destroy|super\.destroy\(options\)/.test(match[2])) {
          offenders.push(`${file}:${text.slice(0, match.index).split("\n").length}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
