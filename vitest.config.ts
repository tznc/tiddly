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
    globalSetup: "./tests/wiki-page.ts",
    setupFiles: "./tests/setup.ts",
    // Unit CI covers the app only: src/ and tests/. Other suites run under their own runners.
    include: ["src/**/*.test.{ts,tsx}", "tests/**/*.test.{ts,tsx}"],
    // *.test.mjs files use node:test; `npm run test:scripts` runs them.
    // web/ is the website, with its own tests (`npm test` in web/).
    // tests/supabase/ needs the local Supabase stack: `npm run test:supabase` runs it.
    exclude: [...configDefaults.exclude, "**/*.test.mjs", "web/**", "scripts/screenshot/web/**", "tests/supabase/**"],
  },
});
