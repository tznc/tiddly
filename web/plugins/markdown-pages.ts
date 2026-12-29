import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { LoadedContent } from "@docusaurus/plugin-content-docs";
import type { LoadContext, Plugin } from "@docusaurus/types";
import { type DocRoute, toMarkdown } from "../src/lib/markdown-pages";
import { markdownPath } from "../src/lib/markdown-path";

// Runs in Node.js. Writes a Markdown copy of each docs page (src/lib/markdown-pages.ts).
export default function markdownPages({ siteDir, siteConfig }: LoadContext): Plugin {
  let docs: DocRoute[] = [];
  return {
    name: "markdown-pages",
    async allContentLoaded({ allContent }) {
      const loaded = allContent["docusaurus-plugin-content-docs"]!.default as LoadedContent;
      docs = loaded.loadedVersions.flatMap((version) => version.docs);
    },
    async postBuild({ outDir }) {
      await Promise.all(
        docs.map(async (doc) => {
          const raw = await readFile(path.join(siteDir, doc.source.replace(/^@site\//, "")), "utf8");
          const file = path.join(outDir, markdownPath(doc.permalink));
          await mkdir(path.dirname(file), { recursive: true });
          await writeFile(file, toMarkdown(raw, doc, docs, siteConfig.url));
        }),
      );
    },
  };
}
