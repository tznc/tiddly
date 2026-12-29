/**
 * A Markdown copy of each docs page, for crawlers and AI agents: /docs/x/ has its
 * copy at /docs/x.md. plugins/markdown-pages.ts writes them after each build.
 */

import path from "node:path";
import { entries, shared } from "../components/PluginIndex/entries.ts";
import { markdownPath } from "./markdown-path.ts";

export interface DocRoute {
  /** The file, as Docusaurus names it: @site/docs/guides/x.md. */
  source: string;
  permalink: string;
}

const CODE_BLOCK = /(^[ \t]*```[^\n]*\n[\s\S]*?^[ \t]*```[ \t]*$)/m;

/** What <PluginIndex /> shows, as a list. */
const pluginIndex = (siteUrl: string): string =>
  [["plugins", entries] as const, ["plugin-api", shared] as const]
    .flatMap(([dir, rows]) =>
      rows.map(([name, slug, sections]) => {
        const symbols = Object.values(sections).flat();
        const link = `- [${name}](${siteUrl}/docs/reference/${dir}/${slug}.md)`;
        return symbols.length ? `${link}: ${symbols.map((s) => `\`${s}\``).join(", ")}` : link;
      }),
    )
    .join("\n");

/** The Markdown a reader gets from the page's source `raw`. */
export const toMarkdown = (raw: string, doc: DocRoute, docs: readonly DocRoute[], siteUrl: string): string => {
  const permalinks = new Map(docs.map((d) => [d.source, d.permalink]));
  const absolute = (url: string): string => {
    if (url.startsWith("/")) return siteUrl + url;
    const [file = "", hash] = url.split("#");
    const permalink = permalinks.get(path.posix.join(path.posix.dirname(doc.source), file));
    return permalink ? `${siteUrl}${markdownPath(permalink)}${hash ? `#${hash}` : ""}` : url;
  };
  const prose = (text: string): string =>
    text
      .replace(/^import .*\n/gm, "")
      .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
      .replace(/\]\(([^)\s]+)/g, (_, url: string) => `](${absolute(url)}`)
      .replace(/href="([^"]+)"/g, (_, url: string) => `href="${absolute(url)}"`)
      .replace(/\n{3,}/g, "\n\n")
      .replace(/^<PluginIndex \/>$/m, () => pluginIndex(siteUrl))
      .replace(
        /^<KitPlayground number=\{\d+\} code=\{(".*")\} \/>$/gm,
        (_, code: string) => `\`\`\`jsx\n${JSON.parse(code)}\n\`\`\``,
      );
  const body = raw
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .split(CODE_BLOCK)
    .map((part, i) => (i % 2 ? part : prose(part)))
    .join("");
  return `${body.trim()}\n`;
};

/** Cloudflare Pages `_headers`: search engines index the HTML page, not its copy. */
export const markdownHeaders = (siteUrl: string): string =>
  `/docs.md\n  Link: <${siteUrl}/docs/>; rel="canonical"\n/docs/*.md\n  Link: <${siteUrl}/docs/:splat/>; rel="canonical"\n`;
