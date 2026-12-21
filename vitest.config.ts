import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    testTimeout: 30_000,
    fileParallelism: false,
    environment: "jsdom",
    environmentOptions: {
      jsdom: {
        resources: "usable",
        runScripts: "dangerously",
      },
    },
    setupFiles: "./tests/setup.ts",
    // *.test.mjs files use node:test; `npm run test:scripts` runs them.
    // web/ is the website, with its own tests (`npm test` in web/).
    exclude: [...configDefaults.exclude, "**/*.test.mjs", "web/**", "scripts/screenshot/web/**"],
  },
});
