import assert from "node:assert/strict";
import { test } from "node:test";
import { manifest, shotName } from "./capture.ts";

test("adds the theme to a shot's name", () => {
  assert.equal(shotName("home-01-hero-desktop", "dark"), "home-01-hero-desktop-dark");
});

test("keeps a name that already ends in a theme", () => {
  assert.equal(shotName("home-01-hero-light", "dark"), "home-01-hero-light");
});

test("writes the treq manifest shape the gallery reads", () => {
  assert.deepEqual(manifest({ name: "x", expectations: ["The h1 is on two lines."] }, "x-light.png"), {
    file: "x-light.png",
    title: "x-light",
    what_to_check: ["The h1 is on two lines."],
  });
});

test("keeps a known issue on the manifest", () => {
  const m = manifest({ name: "x", expectations: ["a"], issue: "Wraps at 390" }, "x-dark.png");
  assert.equal(m.issue, "Wraps at 390");
});

test("needs one to three expectations", () => {
  assert.throws(() => manifest({ name: "x", expectations: [] }, "x.png"), /one to three/);
  assert.throws(() => manifest({ name: "x", expectations: ["a", "b", "c", "d"] }, "x.png"), /one to three/);
});
