// @vitest-environment node
import { readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { type ScanResult, scanResult } from "./findings";
import { scanPack } from "./index";

interface Tw {
  boot: { argv: string[]; boot: (callback: () => void) => void };
  loadPluginFolder: (path: string) => Record<string, unknown> | null;
}

/* The plugins that come with TiddlyWiki are ordinary code. A check that warns about most of them would be ignored. */
describe("scanPack on the plugins that come with TiddlyWiki", () => {
  it("warns only about the ones that run code from text, load other code or take over saving", async () => {
    const require = createRequire(import.meta.url);
    const tw = require("tiddlywiki").TiddlyWiki() as Tw;
    tw.boot.argv = ["--version"];
    await new Promise<void>((resolve) => tw.boot.boot(resolve));

    const folder = join(dirname(require.resolve("tiddlywiki/package.json")), "plugins/tiddlywiki");
    const results = new Map<ScanResult, string[]>();
    for (const name of readdirSync(folder)) {
      const plugin = tw.loadPluginFolder(join(folder, name));
      if (!plugin) continue;
      const result = scanResult(scanPack(plugin, { time: 60_000 }));
      results.set(result, [...(results.get(result) ?? []), name]);
    }
    expect(results.get("warning")).toEqual([
      "confetti",
      "dom-to-image",
      "filesystem",
      "geospatial",
      "googleanalytics",
      "highlight",
      "jasmine",
      "tiddlyweb",
      "twitter",
    ]);
    expect(results.get("unchecked")).toEqual(["share"]);
  }, 120_000);
});
