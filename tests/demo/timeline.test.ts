import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DURATION,
  FPS,
  SCENES,
  TRANSITION,
  clipsUsed,
} from "../../web/demo/src/timeline.ts";

describe("demo video timeline", () => {
  it("is the scenes minus the transition overlaps", () => {
    const sum = SCENES.reduce((total, scene) => total + scene.frames, 0);
    expect(DURATION).toBe(sum - TRANSITION * (SCENES.length - 1));
  });

  it("runs 25 to 55 seconds", () => {
    expect(DURATION / FPS).toBeGreaterThanOrEqual(25);
    expect(DURATION / FPS).toBeLessThanOrEqual(55);
  });

  it("gives every scene longer than the transitions into and out of it", () => {
    for (const scene of SCENES)
      expect(scene.frames, scene.id).toBeGreaterThan(TRANSITION * 2);
  });

  it("has unique scene ids", () => {
    const ids = SCENES.map((scene) => scene.id);
    expect(ids).toEqual([...new Set(ids)]);
  });

  it("is mostly clips of the app", () => {
    expect(clipsUsed().length).toBeGreaterThanOrEqual(6);
  });
});

describe("demo video end card", () => {
  it("names the site's URL from the Docusaurus config", () => {
    const config = readFileSync(join(import.meta.dirname, "../../web/docusaurus.config.ts"), "utf8");
    const host = new URL(/url: '([^']+)'/.exec(config)?.[1] ?? "").host;
    const end = readFileSync(join(import.meta.dirname, "../../web/demo/src/scenes/End.tsx"), "utf8");
    expect(end).toMatch(new RegExp(`>\\s*${host.replace(".", "\\.")}\\s*<`));
  });
});
