import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Plugin } from "@docusaurus/types";
import { addFontPreloads, fontPreloadHrefs } from "../src/lib/preload-fonts";

// Runs in Node.js. Adds font preload links to every built page (src/lib/preload-fonts.ts).
export default function preloadFonts(): Plugin {
  return {
    name: "preload-fonts",
    async postBuild({ outDir }) {
      const hrefs = fontPreloadHrefs(await readdir(path.join(outDir, "assets", "fonts")));
      const pages = (await readdir(outDir, { recursive: true })).filter((f) => f.endsWith(".html"));
      await Promise.all(
        pages.map(async (page) => {
          const file = path.join(outDir, page);
          await writeFile(file, addFontPreloads(await readFile(file, "utf8"), hrefs));
        }),
      );
    },
  };
}
