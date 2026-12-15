import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = join(
  import.meta.dirname,
  "../../web/demo/scripts/check-assets.ts",
);
const gitignoredVideoDir = join(import.meta.dirname, "../../web/static/video");
const aside = join(mkdtempSync(join(tmpdir(), "demo-video-")), "video");

describe("demo check-assets", () => {
  beforeEach(() => {
    if (existsSync(gitignoredVideoDir)) renameSync(gitignoredVideoDir, aside);
  });
  afterEach(() => {
    if (existsSync(aside)) {
      rmSync(gitignoredVideoDir, { recursive: true, force: true });
      renameSync(aside, gitignoredVideoDir);
    }
  });

  it("makes web/static/video for the render, clips or not", () => {
    spawnSync(process.execPath, [script]);
    expect(existsSync(gitignoredVideoDir)).toBe(true);
  });
});
