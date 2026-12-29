/**
 * /llms.txt (llmstxt.org): an H1, a one-line summary, then sections of links
 * with one-line descriptions. Built from the docs at build time
 * (plugins/llms-txt.ts).
 */

export interface LlmsDoc {
  title: string;
  permalink: string;
  description: string;
}

// Docs sections by the first path segment after /docs/, in output order.
const SECTIONS: [segment: string, heading: string][] = [
  ["", "Get started"],
  ["getting-started", "Get started"],
  ["tutorials", "Tutorials"],
  ["guides", "How-to guides"],
  ["concepts", "Concepts"],
  ["advanced", "Advanced TiddlyWiki"],
  ["reference", "Reference"],
  ["service", "Hosted service"],
  ["authoring", "Plugin authoring"],
  ["compare", "Comparisons"],
];

const PRODUCT = [
  {
    title: "Download",
    path: "/download/",
    description: "Get Tiddly for macOS, Windows and Linux. The iOS and Android apps are in preview.",
  },
  {
    title: "Pricing",
    path: "/pricing/",
    description: "The free app, and the Sync and Pro plans for sync, publishing and hosted AI.",
  },
];

const segment = (permalink: string) => permalink.replace(/^\/docs\/?/, "").split("/")[0] ?? "";

export const llmsTxt = ({ siteUrl, tagline, docs }: { siteUrl: string; tagline: string; docs: LlmsDoc[] }): string => {
  // The site uses trailing slashes (trailingSlash: true); doc permalinks may lack one.
  const link = (title: string, path: string, description: string) =>
    `- [${title}](${siteUrl}${path.endsWith("/") ? path : `${path}/`}): ${description}`;
  const headings = [...new Set(SECTIONS.map(([, h]) => h))];
  const sections = headings.flatMap((heading) => {
    const segments = SECTIONS.filter(([, h]) => h === heading).map(([s]) => s);
    const items = segments.flatMap((s) => docs.filter((d) => segment(d.permalink) === s));
    return items.length
      ? [`## ${heading}\n\n${items.map((d) => link(d.title, d.permalink, d.description)).join("\n")}\n`]
      : [];
  });
  const product = `## Product\n\n${PRODUCT.map((p) => link(p.title, p.path, p.description)).join("\n")}\n`;
  return [`# Tiddly\n\n> ${tagline}\n`, product, ...sections].join("\n");
};
