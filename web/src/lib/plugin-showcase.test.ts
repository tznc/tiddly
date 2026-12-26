import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { FIRST_PARTY_PLUGINS } from "../../../src/wiki/plugins/registry.ts";
import { SHOWCASE } from "./plugin-showcase.ts";

test("the showcase has every built-in plugin once, under its own name", () => {
  const sorted = (rows: { slug: string; name: string }[]) => rows.map((p) => `${p.slug} ${p.name}`).sort();
  assert.deepEqual(sorted(SHOWCASE), sorted(FIRST_PARTY_PLUGINS));
});

test("each plugin has a lead, three features and a screenshot in both themes", () => {
  for (const { slug, lead, features } of SHOWCASE) {
    assert.ok(lead, slug);
    assert.equal(features.length, 3, slug);
    for (const theme of ["light", "dark"]) {
      assert.ok(existsSync(`static/img/plugins/${slug}-${theme}.webp`), `${slug}-${theme}`);
    }
  }
});

test("a plugin is labelled Preview exactly when it is behind a feature preview", () => {
  const sourceOfViteModule = readFileSync("../src/lib/feature-flags.ts", "utf8");
  const behindFlag = new Set([...sourceOfViteModule.matchAll(/plugins: \["([^"]+)"\]/g)].map((match) => match[1]));
  assert.ok(behindFlag.has("tiddly-workflows"));
  for (const { slug, preview } of SHOWCASE) assert.equal(Boolean(preview), behindFlag.has(slug), slug);
});
