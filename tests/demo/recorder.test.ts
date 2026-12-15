import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { clipsUsed } from "../../web/demo/src/timeline.ts";

const recorder = readFileSync(join(import.meta.dirname, "../../e2e/demo/record.ts"), "utf8");

describe("demo recorder", () => {
  it("records every clip the video plays", () => {
    const recorded = [...recorder.matchAll(/r\.start\("([a-z-]+)"\)/g)].map((m) => m[1]);
    for (const clip of clipsUsed()) expect(recorded).toContain(clip);
  });
});
