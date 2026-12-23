import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Plugin } from "@docusaurus/types";
import type { LoadedContent } from "@docusaurus/plugin-content-docs";

// Attach the index to the search route so other pages don't load every guide.
export default function docsSearch(): Plugin {
  return {
    name: "tiddly-docs-search",
    async allContentLoaded({ allContent, actions }) {
      const docs = allContent["docusaurus-plugin-content-docs"]!.default as LoadedContent;
      const pages = docs.loadedVersions.flatMap((version) => version.docs).filter((doc) => !doc.draft && !doc.unlisted);
      const index = await Promise.all(
        pages.map(async (doc) => {
          const source = await readFile(join(__dirname, doc.source.replace(/^@site\//, "")), "utf8");
          const body = source
            .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "")
            .replace(/^import .*$/gm, "")
            .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
            .replace(/```\w*|`|\*\*|^#+ /gm, "")
            .replace(/\s+/g, " ")
            .trim();
          return { title: doc.title, path: doc.permalink, description: doc.description, body };
        }),
      );
      actions.addRoute({
        path: "/search/",
        component: "@site/src/components/DocsSearch/index.tsx",
        modules: { docs: await actions.createData("docs.json", JSON.stringify(index)) },
        exact: true,
      });
    },
  };
}
