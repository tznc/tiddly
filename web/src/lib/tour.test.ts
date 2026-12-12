import assert from "node:assert/strict";
import { test } from "node:test";
import { activeChapter } from "./tour.ts";

// The track is 1600px tall and the pinned block 600px, so the pin runs for 1000px.
const at = (top: number) => activeChapter({ top, stick: 120, trackHeight: 1600, pinHeight: 600, count: 3 });

test("shows the first chapter until the track reaches the pin", () => {
  assert.equal(at(400), 0);
  assert.equal(at(120), 0);
});

test("moves to the next chapter each third of the run", () => {
  assert.equal(at(120 - 340), 1);
  assert.equal(at(120 - 700), 2);
});

test("stays on the last chapter after the run", () => {
  assert.equal(at(120 - 1000), 2);
  assert.equal(at(-5000), 2);
});

test("shows the first chapter when the track is no taller than the pin", () => {
  assert.equal(activeChapter({ top: -500, stick: 120, trackHeight: 600, pinHeight: 600, count: 3 }), 0);
});
