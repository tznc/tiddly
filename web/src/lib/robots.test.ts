import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const robots = () => readFile(new URL("../../static/robots.txt", import.meta.url), "utf8");

test("robots.txt allows crawling and names the sitemap", async () => {
  const text = await robots();
  assert.match(text, /^User-agent: \*$/m);
  assert.doesNotMatch(text, /^Disallow: \/$/m);
  assert.match(text, /^Sitemap: https:\/\/tiddly\.app\/sitemap\.xml$/m);
});
