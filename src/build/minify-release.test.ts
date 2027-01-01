// @vitest-environment node
import { resolveConfig } from "vite";
import { afterEach, expect, it, vi } from "vitest";
import { tiddlyBuildPlugin } from "./vite-plugin-tiddlywiki";

afterEach(() => vi.unstubAllEnvs());

const minifyIn = async (command: "build" | "serve", preset?: string) => {
  vi.stubEnv("TIDDLY_MINIFY_WIKI", preset);
  await resolveConfig({ configFile: false, plugins: [tiddlyBuildPlugin()] }, command);
  return process.env.TIDDLY_MINIFY_WIKI;
};

it("minifies the wiki in a release build, and keeps it readable in development", async () => {
  expect(await minifyIn("build")).toBe("1");
  expect(await minifyIn("serve")).toBeUndefined();
  expect(await minifyIn("build", "0")).toBe("0");
});
