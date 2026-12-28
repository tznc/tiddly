/**
 * JSON-LD for search engines. Only facts the site already states: no ratings,
 * reviews or invented profiles.
 */

import { DISCORD_INVITE_URL } from "../discord.ts";
import { PLANS } from "./pricing.ts";

export const SITE_URL = "https://tiddly.app";
const GITHUB_URL = "https://github.com/tznc/tiddly";

export const website = () => ({
  "@context": "https://schema.org",
  "@type": "WebSite",
  name: "Tiddly",
  alternateName: "tiddly.app",
  url: `${SITE_URL}/`,
});

export const organization = () => ({
  "@context": "https://schema.org",
  "@type": "Organization",
  name: "Tiddly",
  url: `${SITE_URL}/`,
  logo: `${SITE_URL}/logo-light.png`,
  sameAs: [GITHUB_URL, DISCORD_INVITE_URL],
});

export const softwareApplication = () => ({
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "Tiddly",
  url: `${SITE_URL}/download/`,
  applicationCategory: "ProductivityApplication",
  // No iOS until the App Store listing is live: there is nothing to install yet.
  operatingSystem: "macOS, Windows, Linux, Android",
  offers: {
    "@type": "Offer",
    price: String(PLANS.find((p) => p.id === "free")!.price.month),
    priceCurrency: "USD",
  },
});

/** A page's final address: Docusaurus leaves the last slash off its permalinks. */
export const pageUrl = (permalink: string): string => `${SITE_URL}${permalink.replace(/\/?$/, "/")}`;

// The docs pages that head a section, under the sidebar's names for them.
const SECTIONS: [permalink: string, name: string][] = [
  ["/docs/", "Docs"],
  ["/docs/advanced/", "Advanced TiddlyWiki"],
  ["/docs/authoring/", "Plugin authoring"],
  ["/docs/compare/", "Compare Tiddly"],
  ["/docs/reference/plugins/", "Built-in plugins"],
  ["/docs/reference/ui-kit/", "UI kit"],
  ["/docs/service/", "Hosted service"],
];

/** Follows the page's address: most sidebar categories have no page, and each step needs one. */
export const breadcrumbList = (permalink: string, title: string) => {
  const url = pageUrl(permalink);
  const sections = SECTIONS.map(([path, name]) => ({ name, item: pageUrl(path) }));
  const above = sections.filter(({ item }) => url.startsWith(item) && url !== item);
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [{ name: "Tiddly", item: `${SITE_URL}/` }, ...above, { name: title, item: url }].map(
      (step, i) => ({
        "@type": "ListItem",
        position: i + 1,
        ...step,
      }),
    ),
  };
};

export interface DocPage {
  title: string;
  description: string;
  permalink: string;
  /** Milliseconds, from the file's last commit. */
  lastUpdatedAt?: number | null | undefined;
}

export const techArticle = ({ title, description, permalink, lastUpdatedAt }: DocPage) => ({
  "@context": "https://schema.org",
  "@type": "TechArticle",
  headline: title,
  description,
  url: pageUrl(permalink),
  ...(lastUpdatedAt ? { dateModified: new Date(lastUpdatedAt).toISOString() } : {}),
  publisher: { "@type": "Organization", name: "Tiddly", url: `${SITE_URL}/` },
});
