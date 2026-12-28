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
