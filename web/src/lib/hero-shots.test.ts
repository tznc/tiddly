import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { HERO_SHOTS } from "./hero-shots.ts";

test("each of the ten hero pictures is there in both themes", () => {
  assert.equal(HERO_SHOTS.length, 10);
  for (const { slug } of HERO_SHOTS)
    for (const theme of ["light", "dark"])
      assert.ok(existsSync(`static/img/hero/${slug}-${theme}.webp`), `${slug}-${theme}`);
});
