import assert from "node:assert/strict";
import { test } from "node:test";
import { addFontPreloads, fontPreloadHrefs } from "./preload-fonts.ts";

const FONTS = [
  "dm-mono-latin-400-normal-2df1.woff2",
  "figtree-latin-wght-normal-c134.woff2",
  "gabarito-latin-wght-normal-d9ed.woff2",
  "gabarito-latin-ext-wght-normal-aa11.woff2",
];

test("preloads the Latin display and body fonts only", () => {
  assert.deepEqual(fontPreloadHrefs(FONTS), [
    "/assets/fonts/gabarito-latin-wght-normal-d9ed.woff2",
    "/assets/fonts/figtree-latin-wght-normal-c134.woff2",
  ]);
});

test("adds one preload link per font before </head>", () => {
  const html = addFontPreloads("<html><head><title>x</title></head><body></body></html>", ["/assets/fonts/a.woff2"]);
  assert.equal(
    html,
    '<html><head><title>x</title><link rel="preload" href="/assets/fonts/a.woff2" as="font" type="font/woff2" crossorigin></head><body></body></html>',
  );
});

test("is idempotent", () => {
  const once = addFontPreloads("<head></head>", ["/assets/fonts/a.woff2"]);
  assert.equal(addFontPreloads(once, ["/assets/fonts/a.woff2"]), once);
});
