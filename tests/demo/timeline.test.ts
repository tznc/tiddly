import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DURATION, FPS, SCENES, TRANSITION, clipsUsed } from "../../web/demo/src/timeline.ts";

describe("demo video timeline", () => {
  it("is the scenes minus the transition overlaps", () => {
    const sum = SCENES.reduce((total, scene) => total + scene.frames, 0);
    expect(DURATION).toBe(sum - TRANSITION * (SCENES.length - 1));
  });

  it("runs 45 to 70 seconds", () => {
    expect(DURATION / FPS).toBeGreaterThanOrEqual(45);
    expect(DURATION / FPS).toBeLessThanOrEqual(70);
  });

  it("gives every scene longer than the transitions into and out of it", () => {
    for (const scene of SCENES) expect(scene.frames, scene.id).toBeGreaterThan(TRANSITION * 2);
  });

  it("has unique scene ids", () => {
    const ids = SCENES.map((scene) => scene.id);
    expect(ids).toEqual([...new Set(ids)]);
  });

  it("opens calmly on the title card", () => {
    expect(SCENES[0]?.id).toBe("title");
  });

  it("has one scene for each highlighted section of the home page, in the page's order", () => {
    const page = readFileSync(join(import.meta.dirname, "../../web/src/pages/index.tsx"), "utf8");
    const sections: Record<string, string> = {
      files: "<LocalFiles />",
      hosted: "<Hosted />",
      ai: "<AiNative />",
      workshop: "<Workshop />",
      plugins: "<Plugins />",
    };
    expect(SCENES.slice(1, -1).map((scene) => scene.id)).toEqual(Object.keys(sections));
    const places = Object.values(sections).map((tag) => page.indexOf(tag));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((x, y) => x - y));
    expect(clipsUsed()).toEqual(["files", "ai", "workshop", "plugins"]);
  });

  it("gives AI no more time than any other clip", () => {
    const ai = SCENES.find((scene) => scene.id === "ai");
    for (const scene of SCENES.filter((s) => s.clip)) expect(scene.frames).toBeGreaterThanOrEqual(ai?.frames ?? 0);
  });

  it("holds each clip for at least 8 seconds", () => {
    for (const scene of SCENES.filter((s) => s.clip)) expect(scene.frames / FPS, scene.id).toBeGreaterThanOrEqual(8);
  });

  it("cuts slowly, over at least 18 frames", () => {
    expect(TRANSITION).toBeGreaterThanOrEqual(18);
  });
});

describe("demo video end card", () => {
  it("names the site's URL from the Docusaurus config", () => {
    const config = readFileSync(join(import.meta.dirname, "../../web/docusaurus.config.ts"), "utf8");
    const host = new URL(/url: ["']([^"']+)["']/.exec(config)?.[1] ?? "").host;
    const end = readFileSync(join(import.meta.dirname, "../../web/demo/src/scenes/End.tsx"), "utf8");
    expect(end).toMatch(new RegExp(`>\\s*${host.replace(".", "\\.")}\\s*<`));
  });
});
