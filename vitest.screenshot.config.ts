import { defineConfig } from "vitest/config";

// Mirrors vitest.config.ts (same jsdom/setup so the real App/TestWiki harness works
// identically), scoped to the screenshot specs and with the shared headless-Chromium
// browser closed once per file via scripts/screenshot/vitest-setup.ts.
export default defineConfig({
  test: {
    testTimeout: 60_000,
    fileParallelism: false,
    environment: "jsdom",
    environmentOptions: {
      jsdom: {
        resources: "usable",
        runScripts: "dangerously",
      },
    },
    globalSetup: "./tests/wiki-page.ts",
    setupFiles: ["./tests/setup.ts", "./scripts/screenshot/vitest-setup.ts"],
    include: ["scripts/screenshot/specs/**/*.spec.tsx"],
  },
});
