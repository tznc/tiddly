import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const BANNED =
  /bg-white|#fff\b|#ffffff|rgba\(15, ?14, ?12|#38362f|#8a8578|#1a1916|#6a6760|#a09c92|#f4f3ee|#1f6f4f|#185a40|#edf4f0|#ddd\b|#555\b|#666\b|rgb\(255|bg-(?:emerald|green|red|amber|yellow|blue)-(?:50|100|200)\b/g;

const ROOTS = ["src"];
const STANDALONE_PAGES_WITH_OWN_PALETTE = ["src/publish/site.ts", "src/wiki/plugins/tiddly-docs/preview.tsx"];
const SKIP = new Set(["src/themes/first-party.ts", ...STANDALONE_PAGES_WITH_OWN_PALETTE]);

const sourceFiles = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === ".generated" ? [] : sourceFiles(rel);
    if (!/\.(ts|tsx|css)$/.test(entry.name) || /\.test\.tsx?$/.test(entry.name) || SKIP.has(rel)) return [];
    return [rel];
  });

describe("theme colours", () => {
  it("UI sources use theme variables instead of hard-coded light colours", () => {
    const offenders = ROOTS.flatMap(sourceFiles).flatMap((file) =>
      fs
        .readFileSync(file, "utf8")
        .split("\n")
        .flatMap((line, i) => (line.match(BANNED) ?? []).map((hit) => `${file}:${i + 1} ${hit}`)),
    );
    expect(offenders).toEqual([]);
  });
});
