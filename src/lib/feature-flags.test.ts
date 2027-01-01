import { afterEach, describe, expect, it } from "vitest";
import pkg from "../../package.json";
import {
  PREVIEW_FEATURES,
  featureDefault,
  flagEnvFrom,
  isFeatureEnabled,
  previewDisabledPlugins,
  setFeatureEnabled,
} from "./feature-flags";

const release = { dev: false };
const dev = { dev: true };

describe("feature flags", () => {
  afterEach(() => localStorage.clear());

  it("lists ai, kanban, tree, org, collab, cite, canvas, srs, workshop, workflows and browser as previews, each with a package.json flag", () => {
    expect(PREVIEW_FEATURES.map((feature) => feature.id)).toEqual([
      "ai",
      "kanban",
      "tree",
      "org",
      "collab",
      "cite",
      "canvas",
      "srs",
      "workshop",
      "workflows",
      "browser",
    ]);
    for (const feature of PREVIEW_FEATURES) {
      expect(typeof (pkg.featureFlags as Record<string, unknown>)[feature.id]).toBe("boolean");
    }
  });

  it("takes release defaults from package.json featureFlags", () => {
    for (const feature of PREVIEW_FEATURES) {
      expect(featureDefault(feature.id, release)).toBe((pkg.featureFlags as Record<string, boolean>)[feature.id]);
    }
  });

  it("turns every preview on in dev builds", () => {
    for (const feature of PREVIEW_FEATURES) expect(featureDefault(feature.id, dev)).toBe(true);
  });

  it("treats dev builds and VITE_FEATURE_PREVIEWS=on builds as all-previews-on", () => {
    expect(flagEnvFrom({ DEV: true })).toEqual({ dev: true });
    expect(flagEnvFrom({ DEV: false, VITE_FEATURE_PREVIEWS: "on" })).toEqual({
      dev: true,
    });
    expect(flagEnvFrom({ DEV: false })).toEqual({ dev: false });
  });

  it("lets a user override the default either way", () => {
    setFeatureEnabled("tree", true);
    expect(isFeatureEnabled("tree", release)).toBe(true);
    setFeatureEnabled("tree", false);
    expect(isFeatureEnabled("tree", dev)).toBe(false);
  });

  it("keeps the choice a user made for AI Agents under its old name, until they choose again", () => {
    localStorage.setItem("tiddly.featurePreview.boards", "true");
    expect(isFeatureEnabled("ai", release)).toBe(true);
    setFeatureEnabled("ai", false);
    expect(isFeatureEnabled("ai", release)).toBe(false);
  });

  it("keeps the board for people who turned Agent board on before boards had their own switch", () => {
    expect(isFeatureEnabled("kanban", release)).toBe(false);
    localStorage.setItem("tiddly.featurePreview.boards", "true");
    expect(isFeatureEnabled("kanban", release)).toBe(true);
    setFeatureEnabled("kanban", false);
    expect(isFeatureEnabled("kanban", release)).toBe(false);
    expect(isFeatureEnabled("ai", release)).toBe(true);
  });

  it("ignores a stored value that is not true or false", () => {
    localStorage.setItem("tiddly.featurePreview.tree", "maybe");
    expect(isFeatureEnabled("tree", dev)).toBe(true);
  });

  it("passes collab to the iframe as a disabled title, read by the collab widgets", () => {
    setFeatureEnabled("collab", false);
    expect(previewDisabledPlugins(dev)).toEqual(["$:/plugins/tiddly-app-collab"]);
  });

  it("disables the canvas plugin while the canvas preview is off", () => {
    setFeatureEnabled("canvas", false);
    expect(previewDisabledPlugins(dev)).toEqual(["$:/plugins/tiddly-app-canvas"]);
  });

  it("disables the flashcards plugin while the srs preview is off", () => {
    setFeatureEnabled("srs", false);
    expect(previewDisabledPlugins(dev)).toEqual(["$:/plugins/tiddly-app-srs"]);
  });

  it("keeps the workflows plugin off in release builds until the user turns it on", () => {
    expect(previewDisabledPlugins(release)).toContain("$:/plugins/tiddly-app-workflows");
    setFeatureEnabled("workflows", true);
    expect(previewDisabledPlugins(release)).not.toContain("$:/plugins/tiddly-app-workflows");
  });

  it("disables the plugins of previews that are off", () => {
    setFeatureEnabled("ai", false);
    setFeatureEnabled("cite", false);
    expect(previewDisabledPlugins(dev)).toEqual(["$:/plugins/tiddly-app-ai", "$:/plugins/tiddly-app-cite"]);
  });
});
