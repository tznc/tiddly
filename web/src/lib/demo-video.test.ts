import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { demoVideo } from "./demo-video.ts";

const staticDir = (...files: string[]) => {
  const dir = mkdtempSync(join(tmpdir(), "demo-video-"));
  mkdirSync(join(dir, "video"));
  for (const file of files) writeFileSync(join(dir, "video", file), "");
  return dir;
};

test("the demo video is served from /video/ with its poster", () => {
  assert.deepEqual(demoVideo(staticDir("demo.mp4", "demo-poster.jpg")), {
    src: "/video/demo.mp4",
    poster: "/video/demo-poster.jpg",
  });
});

test("without a poster the video still plays", () => {
  assert.deepEqual(demoVideo(staticDir("demo.mp4")), { src: "/video/demo.mp4", poster: null });
});

test("no video when the recording did not run", () => {
  assert.equal(demoVideo(staticDir()), null);
  assert.equal(demoVideo(join(tmpdir(), "no-such-static-dir")), null);
});
