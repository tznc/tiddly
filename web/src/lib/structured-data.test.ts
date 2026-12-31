import assert from "node:assert/strict";
import { test } from "node:test";
import { SITE_URL, organization, softwareApplication, website } from "./structured-data.ts";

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
  assert.deepEqual(o.sameAs, ["https://github.com/tznc/tiddly", "https://discord.gg/fnknEx6xmR"]);
});

test("software application lists the platforms people can install today and the free price, with no ratings", () => {
  const app = softwareApplication();
  assert.equal(app["@type"], "SoftwareApplication");
  assert.equal(app.operatingSystem, "macOS, Windows, Linux, Android");
  assert.deepEqual(app.offers, { "@type": "Offer", price: "0", priceCurrency: "USD" });
  assert.equal("aggregateRating" in app, false);
  assert.equal("review" in app, false);
});
