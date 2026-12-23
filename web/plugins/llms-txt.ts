import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { LoadedContent } from "@docusaurus/plugin-content-docs";
import type { LoadContext, Plugin } from "@docusaurus/types";
import { type LlmsDoc, llmsTxt } from "../src/lib/llms-txt";

// Runs in Node.js. Writes /llms.txt from the listed docs (src/lib/llms-txt.ts).
export default function llmsTxtPlugin(context: LoadContext): Plugin {
  let docs: LlmsDoc[] = [];
  return {
    name: "llms-txt",
    async allContentLoaded({ allContent }) {
      const loaded = allContent["docusaurus-plugin-content-docs"]!.default as LoadedContent;
      docs = loaded.loadedVersions
        .flatMap((version) => version.docs)
        .filter((doc) => !doc.draft && !doc.unlisted)
        .sort((a, b) => a.permalink.localeCompare(b.permalink))
        .map((doc) => ({ title: doc.title, permalink: doc.permalink, description: doc.description }));
    },
    async postBuild({ outDir }) {
      const { url, tagline } = context.siteConfig;
      await writeFile(path.join(outDir, "llms.txt"), llmsTxt({ siteUrl: url, tagline, docs }));
    },
  };
}
