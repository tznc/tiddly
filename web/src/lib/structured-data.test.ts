import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SITE_URL,
  breadcrumbList,
  organization,
  softwareApplication,
  techArticle,
  website,
} from "./structured-data.ts";

test("website names the site and its search page", () => {
  const w = website();
  assert.equal(w["@type"], "WebSite");
  assert.equal(w.name, "Tiddly");
  assert.equal(w.url, `${SITE_URL}/`);
});

test("organization has a crawlable logo and only the official profiles", () => {
  const o = organization();
  assert.equal(o["@type"], "Organization");
  assert.equal(o.logo, `${SITE_URL}/logo-light.png`);
  assert.deepEqual(o.sameAs, ["https://github.com/tznc/tiddly", "https://discord.gg/cR2FM6GH6H"]);
});

test("software application lists the platforms people can install today and the free price, with no ratings", () => {
  const app = softwareApplication();
  assert.equal(app["@type"], "SoftwareApplication");
  assert.equal(app.operatingSystem, "macOS, Windows, Linux, Android");
  assert.deepEqual(app.offers, { "@type": "Offer", price: "0", priceCurrency: "USD" });
  assert.equal("aggregateRating" in app, false);
  assert.equal("review" in app, false);
});

const trail = (permalink: string, title: string) =>
  breadcrumbList(permalink, title).itemListElement.map((i) => [i.position, i.name, i.item]);

test("a page's breadcrumbs run from the homepage through its section to the page, at final addresses", () => {
  assert.deepEqual(trail("/docs/service/sync", "Sync"), [
    [1, "Tiddly", `${SITE_URL}/`],
    [2, "Docs", `${SITE_URL}/docs/`],
    [3, "Hosted service", `${SITE_URL}/docs/service/`],
    [4, "Sync", `${SITE_URL}/docs/service/sync/`],
  ]);
});

test("a section's own page ends its breadcrumbs, and a page outside the sections sits below Docs", () => {
  assert.deepEqual(
    trail("/docs/compare/", "Compare Tiddly with other note apps").map(([, name]) => name),
    ["Tiddly", "Docs", "Compare Tiddly with other note apps"],
  );
  assert.deepEqual(
    trail("/docs/guides/subwikis/", "Subwikis").map(([, name]) => name),
    ["Tiddly", "Docs", "Subwikis"],
  );
});

test("a docs page is a TechArticle with its last change, when known", () => {
  const page = { title: "Sync", description: "Keep two devices the same.", permalink: "/docs/service/sync" };
  const article = techArticle({ ...page, lastUpdatedAt: Date.UTC(2026, 11, 28) });
  assert.equal(article["@type"], "TechArticle");
  assert.equal(article.headline, "Sync");
  assert.equal(article.description, "Keep two devices the same.");
  assert.equal(article.url, `${SITE_URL}/docs/service/sync/`);
  assert.equal(article.dateModified, "2026-12-28T00:00:00.000Z");
  assert.equal("dateModified" in techArticle(page), false);
  assert.equal("author" in article, false);
});
